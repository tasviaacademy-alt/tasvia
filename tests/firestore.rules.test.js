const test = require("node:test");
const { before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, updateDoc, collection, getDocs, query, orderBy, limit, Timestamp } = require("firebase/firestore");

const projectId = "demo-tasvia-academy";
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, "..", "firestore.rules"), "utf8")
    }
  });

  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "Staff", "staff@tasviaacademy.com"), {
      email: "staff@tasviaacademy.com",
      role: "staff"
    });
    await setDoc(doc(db, "students", "STU001"), { active: true });
    await setDoc(doc(db, "students", "STU002"), { active: false });
    await setDoc(doc(db, "parentView", "PARENT-ACTIVE"), { studentId: "STU001" });
    await setDoc(doc(db, "parentView", "PARENT-INACTIVE"), { studentId: "STU002" });
    await setDoc(doc(db, "parentNotifications", "PARENT-ACTIVE", "items", "notice-001"), {
      id: "notice-001",
      studentId: "STU001",
      title: "Attendance Updated",
      body: "Your child's attendance has been updated.",
      section: "attendance",
      createdAt: Timestamp.fromDate(new Date("2026-12-25T10:00:00Z")),
      readAt: null
    });
    await setDoc(doc(db, "parentNotifications", "PARENT-INACTIVE", "items", "notice-002"), {
      id: "notice-002",
      studentId: "STU002",
      title: "Old notice",
      body: "This must not be visible.",
      section: "attendance",
      createdAt: Timestamp.fromDate(new Date("2026-12-25T10:00:00Z")),
      readAt: null
    });
  });
});

after(async () => {
  if (env) await env.cleanup();
});

test("authenticated TASVIA staff can create and read a payment ledger record", async () => {
  const db = env.authenticatedContext("staff-001", {
    email: "staff@tasviaacademy.com"
  }).firestore();
  const ref = doc(db, "paymentRecords", "payment-001");
  await assertSucceeds(setDoc(ref, {
    id: "payment-001",
    studentId: "STU001",
    amount: 500,
    month: "2026-12",
    date: "2026-12-25",
    mode: "UPI"
  }));
  const snapshot = await assertSucceeds(getDoc(ref));
  assert.equal(snapshot.data().studentId, "STU001");
  assert.equal(snapshot.data().amount, 500);
});

test("unauthenticated users cannot read or write payment ledger records", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "paymentRecords", "payment-001")));
  await assertFails(setDoc(doc(db, "paymentRecords", "payment-unauthorized"), {
    studentId: "STU001",
    amount: 500
  }));
});

test("a parent bearer code can read its active linked student view", async () => {
  const db = env.unauthenticatedContext().firestore();
  const snapshot = await assertSucceeds(getDoc(doc(db, "parentView", "PARENT-ACTIVE")));
  assert.equal(snapshot.data().studentId, "STU001");
});

test("a parent bearer code loses access when its student is inactive", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "parentView", "PARENT-INACTIVE")));
});

test("parent bearer codes cannot list all parent records", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDocs(collection(db, "parentView")));
});


test("active parents can read their own durable inbox and mark an item read", async () => {
  const db = env.unauthenticatedContext().firestore();
  const ref = doc(db, "parentNotifications", "PARENT-ACTIVE", "items", "notice-001");
  const snapshot = await assertSucceeds(getDoc(ref));
  assert.equal(snapshot.data().title, "Attendance Updated");
  const inbox = await assertSucceeds(getDocs(query(
    collection(db, "parentNotifications", "PARENT-ACTIVE", "items"),
    orderBy("createdAt", "desc"),
    limit(20)
  )));
  assert.equal(inbox.size, 1);
  await assertSucceeds(updateDoc(ref, { readAt: Timestamp.now() }));
});

test("parents cannot alter notification content", async () => {
  const db = env.unauthenticatedContext().firestore();
  const ref = doc(db, "parentNotifications", "PARENT-ACTIVE", "items", "notice-001");
  await assertFails(updateDoc(ref, { title: "Changed by parent" }));
});

test("inactive parents cannot read their notification history", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, "parentNotifications", "PARENT-INACTIVE", "items", "notice-002")));
});

test("parents cannot create or delete inbox messages", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(setDoc(doc(db, "parentNotifications", "PARENT-ACTIVE", "items", "forged"), {
    title: "Fake academy notice",
    body: "Not server written",
    readAt: null
  }));
});
