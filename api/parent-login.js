const { initializeApp, cert, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { createHash, randomBytes } = require("node:crypto");

const ALLOWED_ORIGINS = new Set(["https://apk.tasviaacademy.com"]);
const normalizePin = (v) => String(v == null ? "" : v).replace(/\D/g, "").slice(-4);
const validCode = (v) => /^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(String(v || "").trim().toUpperCase());
const hash = (v) => createHash("sha256").update(v).digest("hex");
const makeParentCode = () => {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(16);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
};

function getDb() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not configured in Vercel.");
    const account = JSON.parse(raw);
    if (account.project_id !== "tasvia-academy") throw new Error("Firebase service account belongs to the wrong project.");
    initializeApp({ credential: cert(account), projectId: account.project_id });
  }
  return getFirestore();
}

module.exports = async function handler(req, res) {
  res.setHeader("X-TASVIA-Parent-API", "parent-login-v1");
  if (req.method === "GET") return res.status(200).json({ ok: true, service: "TASVIA Parent Login API", version: 1 });
  const origin = String(req.headers.origin || "");
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  res.setHeader("Cache-Control", "no-store, max-age=0");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST required" });
  if (origin && !ALLOWED_ORIGINS.has(origin)) return res.status(403).json({ error: "Origin not allowed." });

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const studentId = String(body.studentId || "").trim().toUpperCase();
  const enteredPin = normalizePin(body.pin);
  if (!/^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(studentId) || !/^\d{4}$/.test(enteredPin)) {
    return res.status(400).json({ error: "Enter a valid Student ID and 4-digit Parent PIN." });
  }

  try {
    const db = getDb();
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const ip = forwarded || "unknown";
    const attemptRef = db.collection("_parentLoginAttempts").doc(hash(ip + "|" + studentId));
    const now = Date.now();
    const allowed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(attemptRef);
      const row = snap.exists ? snap.data() : {};
      const active = Number(row.expiresAt || 0) > now;
      const attempts = active ? Number(row.attempts || 0) : 0;
      if (attempts >= 8) return false;
      tx.set(attemptRef, { attempts: attempts + 1, expiresAt: now + 15 * 60 * 1000 });
      return true;
    });
    if (!allowed) return res.status(429).json({ error: "Too many attempts. Please wait 15 minutes and try again." });

    const studentRef = db.collection("students").doc(studentId);
    const studentSnap = await studentRef.get();
    if (!studentSnap.exists) return res.status(401).json({ error: "Student ID or Parent PIN is incorrect." });
    const student = studentSnap.data() || {};
    if (student.active === false || student.studentStatus === "discontinued" || student.isArchived === true) {
      return res.status(403).json({ error: "Parent access is disabled for this student. Please contact TASVIA Academy." });
    }

    const storedPin = normalizePin(student.pin != null ? student.pin : student.parentPin);
    if (!/^\d{4}$/.test(storedPin) || storedPin !== enteredPin) {
      return res.status(401).json({ error: "Student ID or Parent PIN is incorrect." });
    }

    let parentCode = String(student.pcode || "").trim().toUpperCase();
    let parentSnap = validCode(parentCode) ? await db.collection("parentView").doc(parentCode).get() : null;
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
    console.error("TASVIA parent login failed:", error && error.message);
    const message = error && error.message || "";
    if (message.includes("FIREBASE_SERVICE_ACCOUNT_JSON")) {
      return res.status(503).json({ error: "Parent login backend is awaiting its secure Firebase connection setup." });
    }
    return res.status(500).json({ error: "Parent login service is temporarily unavailable. Please try again." });
  }
};
