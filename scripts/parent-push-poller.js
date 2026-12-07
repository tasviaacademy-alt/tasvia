"use strict";

const admin = require("firebase-admin");

const credential = admin.credential.applicationDefault();
admin.initializeApp({ credential, projectId: "tasvia-academy" });
const db = admin.firestore();
const messaging = admin.messaging();
const webpush = require("web-push");
const VAPID_PUBLIC_KEY = String(process.env.VAPID_PUBLIC_KEY || "").trim();
const VAPID_PRIVATE_KEY = String(process.env.VAPID_PRIVATE_KEY || "").trim();
const webPushEnabled = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (webPushEnabled) webpush.setVapidDetails("https://tasviaacademy.com", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
else console.warn("TASVIA iPhone Web Push is disabled: VAPID GitHub Actions secrets are not configured.");
const PARENT_URL = "https://apk.tasviaacademy.com/parent.html";
const STATE = "_parentPushState";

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
function stable(value) { return JSON.stringify(canonical(value)); }
function changed(before, after, keys) {
  return keys.some((key) => stable(before[key]) !== stable(after[key]));
}
function notificationFor(before, after) {
  if (changed(before, after, ["att", "attendanceDays", "yr", "abs"]))
    return { title: "Attendance Updated", body: "Your child's attendance has been updated.", section: "attendance" };
  if (changed(before, after, ["hw", "homework", "homeworkUpdated"]))
    return { title: "New Homework", body: "New homework or a homework update is available.", section: "homework" };
  if (changed(before, after, ["tests"]))
    return { title: "Test Results Updated", body: "New test marks or results are available.", section: "tests" };
  if (changed(before, after, ["fee", "fees", "pays", "currentFee"]))
    return { title: "Fee Information Updated", body: "Your child's fee details have been updated. Please check the Parent Portal.", section: "fees" };
  const oldNotice = before.centre && before.centre.notice || before.notice || "";
  const newNotice = after.centre && after.centre.notice || after.notice || "";
  if (stable(oldNotice) !== stable(newNotice) ||
      changed(before, after, ["announcement", "announcements", "noticeUpdated"]))
    return { title: "New TASVIA Announcement", body: "Please open the Parent Portal to read the latest announcement.", section: "announcements" };
  return null;
}
function validCode(value) {
  return /^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(String(value || "").trim().toUpperCase());
}
async function sendWebPushToCode(code, notice) {
  if (!webPushEnabled) return { sent: 0, failed: 0, disabled: true };
  const snapshot = await db.collection("parentNotificationTokens").doc(code).collection("webpush").get();
  let sent = 0, failed = 0;
  const payload = JSON.stringify({
    title: "TASVIA ACADEMY",
    body: "You have a new message from TASVIA Academy.",
    url: PARENT_URL + "?code=" + encodeURIComponent(code),
    section: notice.section || "updates"
  });
  for (const doc of snapshot.docs) {
    const endpoint = doc.get("endpoint");
    const keys = doc.get("keys");
    if (typeof endpoint !== "string" || !keys || typeof keys.p256dh !== "string" || typeof keys.auth !== "string") {
      failed++;
      continue;
    }
    try {
      await webpush.sendNotification({ endpoint, keys }, payload, { TTL: 60, urgency: "high" });
      sent++;
    } catch (error) {
      failed++;
      const status = Number(error.statusCode || 0);
      if (status === 404 || status === 410) {
        await doc.ref.delete();
      } else {
        console.warn("TASVIA Web Push delivery failed", { code, status, message: error.message });
      }
    }
  }
  return { sent, failed, disabled: false };
}

async function sendToCode(code, notice) {
  const devices = await db.collection("parentNotificationTokens").doc(code).collection("devices").get();
  let sent = 0, failed = 0;
  if (!devices.empty) {
    const docs = devices.docs;
    const valid = docs.filter((doc) => {
      const token = doc.get("token");
      return typeof token === "string" && token.length > 30;
    });
    for (let offset = 0; offset < valid.length; offset += 500) {
      const batch = valid.slice(offset, offset + 500);
      const tokens = batch.map((doc) => doc.get("token"));
      const link = PARENT_URL + "?code=" + encodeURIComponent(code);
      const result = await messaging.sendEachForMulticast({
        tokens,
        // Data-only high-priority FCM is required so Android invokes
        // ParentMessagingService while the app is backgrounded or swiped away.
        // The native service then creates the visible notification and speaks it.
        data: { code, section: notice.section, url: link },
        android: { priority: "high" }
      });
      sent += result.successCount;
      failed += result.failureCount;
      const removals = [];
      result.responses.forEach((response, index) => {
        if (!response.success && response.error && [
          "messaging/registration-token-not-registered",
          "messaging/invalid-registration-token"
        ].includes(response.error.code)) removals.push(batch[index].ref.delete());
      });
      if (removals.length) await Promise.all(removals);
    }
  }
  const web = await sendWebPushToCode(code, notice);
  return { sent, failed, webSent: web.sent, webFailed: web.failed, webDisabled: web.disabled };
}

function trackedSnapshot(data) {
  const keys = ["att", "attendanceDays", "yr", "abs", "hw", "homework", "homeworkUpdated", "tests", "fee", "fees", "pays", "currentFee", "centre", "notice", "announcement", "announcements", "noticeUpdated"];
  const snapshot = {};
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(data, key)) snapshot[key] = data[key];
  return snapshot;
}
async function saveSnapshot(id, data) {
  await db.collection(STATE).doc(id).set({
    snapshot: data,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  }, { merge: true });
}
async function main() {
  let examined = 0, notifications = 0;
  const parents = await db.collection("parentView").get();
  for (const doc of parents.docs) {
    const code = String(doc.id || "").toUpperCase();
    if (!validCode(code)) continue;
    const current = doc.data() || {};
    const stateRef = db.collection(STATE).doc("parent-" + code);
    const stateSnap = await stateRef.get();
    if (!stateSnap.exists) {
      await saveSnapshot("parent-" + code, trackedSnapshot(current));
      examined++;
      continue;
    }
    const previous = stateSnap.get("snapshot") || {};
    const notice = notificationFor(previous, current);
    if (notice) {
      const result = await sendToCode(code, notice);
      if (result.sent > 0 || result.webSent > 0) notifications++;
      console.info("Parent update notification", { code, section: notice.section, ...result });
    }
    await saveSnapshot("parent-" + code, trackedSnapshot(current));
    examined++;
  }

  const centreSnap = await db.doc("info/centre").get();
  if (centreSnap.exists) {
    const currentNotice = (centreSnap.data() || {}).notice || "";
    const centreState = await db.collection(STATE).doc("centre-notice").get();
    if (!centreState.exists) {
      await saveSnapshot("centre-notice", { notice: currentNotice });
    } else {
      const previousNotice = (centreState.get("snapshot") || {}).notice || "";
      if (stable(previousNotice) !== stable(currentNotice)) {
        const tokenRoots = await db.collection("parentNotificationTokens").get();
        for (const root of tokenRoots.docs) {
          const code = String(root.id || "").toUpperCase();
          if (validCode(code)) {
            const result = await sendToCode(code, {
              title: "New TASVIA Academy Announcement",
              body: "The academy has posted a new notice. Open the Parent Portal to read it.",
              section: "announcements"
            });
            if (result.sent > 0 || result.webSent > 0) notifications++;
          }
        }
        await saveSnapshot("centre-notice", { notice: currentNotice });
      }
    }
  }
  console.info("TASVIA Spark notification poll completed", { parentsExamined: examined, notificationEvents: notifications });
}
main().then(() => process.exit(0)).catch((error) => {
  console.error("TASVIA parent push poller failed", error);
  process.exit(1);
});
