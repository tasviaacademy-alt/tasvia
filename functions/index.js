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

function notificationDocumentId(eventId) {
  return createHash("sha256").update(String(eventId || "unknown-event")).digest("hex").slice(0, 48);
}

async function persistParentNotification(code, eventId, notice, link) {
  const id = notificationDocumentId(eventId);
  const ref = db.collection("parentNotifications").doc(code).collection("items").doc(id);
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    const previous = existing.exists ? (existing.data() || {}) : {};
    tx.set(ref, {
      id,
      eventId: String(eventId || "").slice(0, 160),
      title: String(notice.title || "TASVIA Academy update").slice(0, 120),
      body: String(notice.body || "Please open the Parent Portal for details.").slice(0, 300),
      section: String(notice.section || "announcements").slice(0, 40),
      url: String(link || PARENT_URL).slice(0, 500),
      // Keep the original timestamp and read state if Cloud Functions retries this event.
      createdAt: previous.createdAt || FieldValue.serverTimestamp(),
      readAt: previous.readAt || null
    }, { merge: true });
  });
}

function normalizePin(value) {
  return String(value == null ? "" : value).replace(/\D/g, "").slice(-4);
}
function makeParentCode() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = require("node:crypto").randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

// Student-ID + PIN login is verified on the server with a short-lived attempt limit. Never expose the PIN or
// the full parentView record before the PIN has been validated.
exports.parentLogin = onRequest({ region: REGION, cors: true, maxInstances: 20 }, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") return res.status(405).json({ error: "POST required" });
  const studentId = String((req.body || {}).studentId || "").trim().toUpperCase();
  const enteredPin = normalizePin((req.body || {}).pin);
  if (!/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(studentId) || !/^\d{4}$/.test(enteredPin)) {
    return res.status(400).json({ error: "Enter a valid Student ID and 4-digit Parent PIN." });
  }

  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = forwarded || String(req.ip || "unknown");
  const attemptRef = db.collection("_parentLoginAttempts").doc(hashToken(ip + "|" + studentId));
  try {
    const now = Date.now();
    const gate = await db.runTransaction(async (tx) => {
      const snap = await tx.get(attemptRef);
      const row = snap.exists ? snap.data() : {};
      const active = Number(row.expiresAt || 0) > now;
      const attempts = active ? Number(row.attempts || 0) : 0;
      if (attempts >= 8) return false;
      tx.set(attemptRef, { attempts: attempts + 1, expiresAt: now + 15 * 60 * 1000 });
      return true;
    });
    if (!gate) return res.status(429).json({ error: "Too many attempts. Please wait 15 minutes and try again." });

    const studentRef = db.collection("students").doc(studentId);
    const studentSnap = await studentRef.get();
    if (!studentSnap.exists) return res.status(401).json({ error: "Student ID or Parent PIN is incorrect." });
    const student = studentSnap.data() || {};
    if (student.active === false) return res.status(403).json({ error: "Parent access is currently inactive. Please contact TASVIA Academy." });

    const storedPin = normalizePin(student.pin != null ? student.pin : student.parentPin);
    if (!/^\d{4}$/.test(storedPin) || storedPin !== enteredPin) {
      return res.status(401).json({ error: "Student ID or Parent PIN is incorrect." });
    }

    let parentCode = String(student.pcode || "").trim().toUpperCase();
    let parentSnap = null;
    if (validCode(parentCode)) {
      parentSnap = await db.collection("parentView").doc(parentCode).get();
    }
    // Repair a missing private parent-view document from the staff-maintained
    // Student-ID mirror, then attach a secure random parent code to the student.
    if (!parentSnap || !parentSnap.exists) {
      const mirrorSnap = await db.collection("parentView").doc(studentId).get();
      if (!mirrorSnap.exists) {
        return res.status(503).json({ error: "Your parent dashboard is not yet synchronized. Please ask TASVIA staff to refresh this student's Parent Portal record." });
      }
      if (!validCode(parentCode)) parentCode = makeParentCode();
      const mirror = mirrorSnap.data() || {};
      const repaired = Object.assign({}, mirror, { studentId, loginId: studentId, updated: Date.now() });
      delete repaired.pin;
      delete repaired.parentPin;
      await db.collection("parentView").doc(parentCode).set(repaired, { merge: true });
      await studentRef.set({ pcode: parentCode }, { merge: true });
      parentSnap = await db.collection("parentView").doc(parentCode).get();
    }

    const data = parentSnap.data() || {};
    if (String(data.studentId || "") !== studentId) {
      return res.status(503).json({ error: "Parent record does not match this student. Please contact TASVIA Academy." });
    }
    delete data.pin;
    delete data.parentPin;
    await attemptRef.delete().catch(() => {});
    return res.status(200).json({ ok: true, parentCode, data });
  } catch (error) {
    console.error("Parent login failed", { studentId, message: error && error.message });
    return res.status(500).json({ error: "Parent login service is temporarily unavailable. Please try again." });
  }
});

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
    if (!parentSnap.exists || !parentSnap.get("studentId") || parentSnap.get("accessDisabled") === true) {
      return res.status(403).json({ error: "Parent link is not active" });
    }

    // Admin SDK writes bypass Firestore rules. Re-check the linked student here
    // so an archived/discontinued student cannot register a fresh device token.
    const studentId = String(parentSnap.get("studentId") || "").trim().toUpperCase();
    const studentSnap = await db.collection("students").doc(studentId).get();
    if (!studentSnap.exists || studentSnap.get("active") === false) {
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
  // Ignore the Student-ID mirror document and revoke notifications for archived links.
  const studentId = String(after.studentId || "").trim().toUpperCase();
  if (!studentId || code === studentId || after.accessDisabled === true) return;
  const linkedStudent = await db.collection("students").doc(studentId).get();
  if (!linkedStudent.exists || linkedStudent.get("active") === false) return;
  const notice = notificationFor(before, after);
  if (!notice) return;

  const link = PARENT_URL + "?code=" + encodeURIComponent(code);
  // Persist first so parents still see the update even when push is disabled or no device is registered.
  await persistParentNotification(code, event.id, notice, link);
  const devices = await db.collection("parentNotificationTokens").doc(code).collection("devices").get();
  if (devices.empty) return;

  const docs = devices.docs;
  const tokens = docs.map((doc) => doc.get("token")).filter((token) => typeof token === "string" && token.length > 30);
  if (!tokens.length) return;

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

  // Read private parent views, not just registered push devices, so the in-app inbox
  // also receives announcements for parents who have not enabled push notifications.
  const parentViews = await db.collection("parentView").get();
  for (const parentDoc of parentViews.docs) {
    const code = String(parentDoc.id || "").toUpperCase();
    const parent = parentDoc.data() || {};
    const studentId = String(parent.studentId || "").trim().toUpperCase();
    if (!validCode(code) || !studentId || code === studentId || parent.accessDisabled === true) continue;
    const student = await db.collection("students").doc(studentId).get();
    if (!student.exists || student.get("active") === false) continue;
    const link = PARENT_URL + "?code=" + encodeURIComponent(code);
    const notice = {
      title: "New TASVIA Academy Announcement",
      body: "The academy has posted a new notice. Open the Parent Portal to read it.",
      section: "announcements"
    };
    await persistParentNotification(code, event.id, notice, link);

    const deviceSnap = await db.collection("parentNotificationTokens").doc(code).collection("devices").get();
    if (deviceSnap.empty) continue;
    const docs = deviceSnap.docs;
    const tokens = docs.map((doc) => doc.get("token")).filter((token) => typeof token === "string" && token.length > 30);
    if (!tokens.length) continue;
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
