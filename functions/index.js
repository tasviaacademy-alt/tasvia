const { onDocumentUpdated, onDocumentDeleted } = require("firebase-functions/v2/firestore");
const { onRequest } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { createHash } = require("node:crypto");

initializeApp();
const db = getFirestore();
const REGION = "asia-south1";
const PARENT_URL = "https://apk.tasviaacademy.com/parent.html";

function validCode(value) {
  return /^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(String(value || "").trim().toUpperCase());
}
function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((out, key) => {
      out[key] = canonical(value[key]);
      return out;
    }, {});
  }
  return value;
}
function stable(value) {
  return JSON.stringify(canonical(value));
}
function changed(before, after, keys) {
  return keys.some((key) => stable(before[key]) !== stable(after[key]));
}
function notificationFor(before, after) {
  // These names match the fields published by the existing staff portal's buildParentView().
  if (changed(before, after, ["att", "attendanceDays", "yr", "abs"])) {
    return { title: "Attendance Updated", body: "Your child's attendance has been updated.", section: "attendance" };
  }
  if (changed(before, after, ["hw", "homework", "homeworkUpdated"])) {
    return { title: "New Homework", body: "New homework or a homework update is available.", section: "homework" };
  }
  if (changed(before, after, ["tests"])) {
    return { title: "Test Results Updated", body: "New test marks or results are available.", section: "tests" };
  }
  if (changed(before, after, ["fee", "fees", "pays", "currentFee"])) {
    return { title: "Fee Information Updated", body: "Your child's fee details have been updated. Please check the Parent Portal.", section: "fees" };
  }
  const oldNotice = before.centre && before.centre.notice || before.notice || "";
  const newNotice = after.centre && after.centre.notice || after.notice || "";
  if (stable(oldNotice) !== stable(newNotice) ||
      changed(before, after, ["announcement", "announcements", "noticeUpdated"])) {
    return { title: "New TASVIA Announcement", body: "Please open the Parent Portal to read the latest announcement.", section: "announcements" };
  }
  return null;
}

exports.registerParentDevice = onRequest({ region: REGION, cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ error: "POST required" });
  try {
    const code = String((req.body || {}).code || "").trim().toUpperCase();
    const token = String((req.body || {}).token || "").trim();
    const platform = String((req.body || {}).platform || "android").slice(0, 30);
    if (!validCode(code)) return res.status(400).json({ error: "Invalid parent link code" });
    if (token.length < 30 || token.length > 4096) return res.status(400).json({ error: "Invalid device token" });

    const parentSnap = await db.collection("parentView").doc(code).get();
    if (!parentSnap.exists || !parentSnap.get("studentId")) {
      return res.status(403).json({ error: "Parent link is not active" });
    }

    const tokenId = hashToken(token);
    await db.collection("parentNotificationTokens").doc(code).set({
      code,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    await db.collection("parentNotificationTokens").doc(code).collection("devices").doc(tokenId).set({
      token,
      code,
      platform,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Parent device registration failed", error);
    return res.status(500).json({ error: "Could not register this device" });
  }
});

exports.notifyParentOnPortalUpdate = onDocumentUpdated({
  document: "parentView/{code}",
  region: REGION,
  maxInstances: 30
}, async (event) => {
  const code = String(event.params.code || "").toUpperCase();
  if (!validCode(code)) return;
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  const notice = notificationFor(before, after);
  if (!notice) return;

  const devices = await db.collection("parentNotificationTokens").doc(code).collection("devices").get();
  if (devices.empty) return;

  const docs = devices.docs;
  const tokens = docs.map((doc) => doc.get("token")).filter((token) => typeof token === "string" && token.length > 30);
  if (!tokens.length) return;

  const link = PARENT_URL + "?code=" + encodeURIComponent(code);
  const result = await getMessaging().sendEachForMulticast({
    tokens,
    notification: { title: notice.title, body: notice.body },
    data: { code, section: notice.section, url: link },
    android: {
      priority: "high",
      notification: { channelId: "tasvia_parent_updates", sound: "default", clickAction: "FLUTTER_NOTIFICATION_CLICK" }
    },
    webpush: {
      fcmOptions: { link },
      notification: { icon: "https://apk.tasviaacademy.com/icon-192.png", tag: "tasvia-" + code + "-" + notice.section }
    }
  });

  const removals = [];
  result.responses.forEach((response, index) => {
    if (!response.success && response.error && [
      "messaging/registration-token-not-registered",
      "messaging/invalid-registration-token"
    ].includes(response.error.code)) {
      removals.push(docs[index].ref.delete());
    }
  });
  if (removals.length) await Promise.all(removals);
  console.info("Parent notification sent", { code, section: notice.section, success: result.successCount, failure: result.failureCount });
});


exports.notifyParentsOnCentreNotice = onDocumentUpdated({
  document: "info/centre",
  region: REGION,
  maxInstances: 10
}, async (event) => {
  const before = event.data.before.data() || {};
  const after = event.data.after.data() || {};
  if (stable(before.notice || "") === stable(after.notice || "")) return;

  const parentCodes = await db.collection("parentNotificationTokens").get();
  for (const parentDoc of parentCodes.docs) {
    const code = String(parentDoc.id || "").toUpperCase();
    if (!validCode(code)) continue;
    const deviceSnap = await parentDoc.ref.collection("devices").get();
    if (deviceSnap.empty) continue;
    const docs = deviceSnap.docs;
    const tokens = docs.map((doc) => doc.get("token")).filter((token) => typeof token === "string" && token.length > 30);
    if (!tokens.length) continue;
    const link = PARENT_URL + "?code=" + encodeURIComponent(code);
    const result = await getMessaging().sendEachForMulticast({
      tokens,
      notification: {
        title: "New TASVIA Academy Announcement",
        body: "The academy has posted a new notice. Open the Parent Portal to read it."
      },
      data: { code, section: "announcements", url: link },
      android: {
        priority: "high",
        notification: { channelId: "tasvia_parent_updates", sound: "default" }
      },
      webpush: {
        fcmOptions: { link },
        notification: { icon: "https://apk.tasviaacademy.com/icon-192.png" }
      }
    });
    const removals = [];
    result.responses.forEach((response, index) => {
      if (!response.success && response.error && [
        "messaging/registration-token-not-registered",
        "messaging/invalid-registration-token"
      ].includes(response.error.code)) removals.push(docs[index].ref.delete());
    });
    if (removals.length) await Promise.all(removals);
  }
});

exports.removeParentDeviceTokens = onDocumentDeleted({
  document: "parentView/{code}",
  region: REGION,
  maxInstances: 10
}, async (event) => {
  const code = String(event.params.code || "").toUpperCase();
  if (!validCode(code)) return;
  const devices = await db.collection("parentNotificationTokens").doc(code).collection("devices").get();
  if (devices.empty) return;
  const batch = db.batch();
  devices.docs.forEach((doc) => batch.delete(doc.ref));
  batch.delete(db.collection("parentNotificationTokens").doc(code));
  await batch.commit();
});
