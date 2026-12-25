const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const archive = read("student-archive.js");
const staffPage = read("index.html");
const parentPage = read("parent.html");
const rules = read("firestore.rules");

test("staff/admin portal loads the student archive module", () => {
  assert.match(staffPage, /student-archive\.js/);
});

test("archiving deactivates the student and preserves historical records", () => {
  assert.match(archive, /active:false,studentStatus:"discontinued",isArchived:true/);
  assert.match(archive, /studentStatusHistory/);
  assert.match(archive, /parentView\//);
  assert.match(archive, /parentNotificationTokens\//);
  assert.match(archive, /batch\.commit\(\)/);
  assert.match(archive, /Historical attendance, marks, homework and financial records remain/);
  assert.doesNotMatch(archive, /collection\("(attendance|fees|tests|diary)"\)\.doc\([^)]*\)\.delete/);
});

test("staff requests require admin approval while admins can archive directly", () => {
  assert.match(archive, /if\(isAdminUser\(\)\)\s*\{\s*await archiveStudent/);
  assert.match(archive, /studentDiscontinuationRequests/);
  assert.match(archive, /status:"pending"/);
  assert.match(archive, /if\(!isAdminUser\(\)\)throw new Error\("Admin approval required\."/);
});

test("only admins can reactivate archived students in the portal workflow", () => {
  assert.match(archive, /async function reactivateStudent/);
  assert.match(archive, /active:true,studentStatus:"active",isArchived:false/);
  assert.match(archive, /if\(!isAdminUser\(\)\)throw new Error\("Only Admin can reactivate students\."/);
});

test("Firestore rules revoke parent reads for inactive students", () => {
  const parentRules = rules.slice(rules.indexOf("match /parentView/{code}"), rules.indexOf("match /parentNotificationTokens/{code}"));
  assert.ok(parentRules.includes("students/$(resource.data.studentId)"));
  assert.ok(parentRules.includes(".data.active != false"));
  assert.match(parentRules, /allow list: if false/);
});

test("Firestore rules reserve discontinuation approval and history reads for admins", () => {
  const requestRules = rules.slice(rules.indexOf("match /studentDiscontinuationRequests/{requestId}"), rules.indexOf("match /studentStatusHistory/{eventId}"));
  assert.match(requestRules, /allow create: if staff\(\)/);
  assert.match(requestRules, /allow update, delete: if admin\(\)/);
  const historyRules = rules.slice(rules.indexOf("match /studentStatusHistory/{eventId}"), rules.indexOf("match /parentView/{code}"));
  assert.match(historyRules, /allow get, list: if admin\(\)/);
});


test("archived parent links cannot register new push notification devices", () => {
  const functions = read("functions/index.js");
  const registration = functions.slice(
    functions.indexOf("exports.registerParentDevice"),
    functions.indexOf("exports.notifyParentOnPortalUpdate")
  );
  assert.match(registration, /parentSnap\.get\("accessDisabled"\) === true/);
  assert.match(registration, /collection\("students"\)\.doc\(studentId\)\.get\(\)/);
  assert.match(registration, /studentSnap\.get\("active"\) === false/);
  assert.match(registration, /return res\.status\(403\)\.json\(\{ error: "Parent link is not active" \}\)/);
});

test("fee cycle logic preserves the joining-date anniversary rule", () => {
  const staffPage = read("index.html");
  assert.match(staffPage, /Sep 8 -> Sep 8-Oct 8, then Oct 9-Nov 8/);
  assert.match(staffPage, /function currentFeeCycle\(s\)/);
  assert.match(staffPage, /paymentFeeMonth\(p\)===completedMonth/);
  assert.match(staffPage, /function paymentFeeMonth\(p\)/);
  assert.match(staffPage, /selected fee month is authoritative/i);
});


test("payment forms reuse a stable id across retries", () => {
  const form = staffPage.slice(staffPage.indexOf("function payForm("), staffPage.indexOf("function testForm("));
  const submit = staffPage.slice(staffPage.indexOf('if(f.id==="fPay")'), staffPage.indexOf('if(f.id==="fTest")'));
  assert.match(form, /const paymentId=uid\("p"\)/);
  assert.match(form, /data-payment-id="\$\{paymentId\}"/);
  assert.match(submit, /id:String\(f\.dataset\.paymentId\|\|uid\("p"\)\)/);
});

test("payments are saved atomically to the fee summary and permanent ledger", () => {
  const submit = staffPage.slice(staffPage.indexOf('if(f.id==="fPay")'), staffPage.indexOf('if(f.id==="fTest")'));
  assert.match(submit, /db\.doc\("paymentRecords\/"\+p\.id\)/);
  assert.match(submit, /tx\.get\(feeRef\)/);
  assert.match(submit, /tx\.get\(ledgerRef\)/);
  assert.match(submit, /tx\.set\(feeRef/);
  assert.match(submit, /tx\.set\(ledgerRef/);
  assert.match(submit, /savedLedger\.exists/);
  assert.match(submit, /Payment could not be verified in both records/);
});

test("payment history merges ledger rows without counting matching IDs twice", () => {
  const start = staffPage.indexOf("function payList(");
  const end = staffPage.indexOf("function paymentMonth(", start);
  const payList = staffPage.slice(start, end);
  assert.match(payList, /S\.paymentRecords/);
  assert.match(payList, /out\.set\(id,Object\.assign/);
  assert.match(staffPage, /coll\("paymentRecords","paymentRecords"\)/);
});

test("removing a payment also removes its permanent ledger record", () => {
  const start = staffPage.indexOf('case "delPay"');
  const end = staffPage.indexOf('case "remindAll"', start);
  const removePayment = staffPage.slice(start, end);
  assert.match(removePayment, /remove\("paymentRecords\/"\+pid\)/);
  assert.match(removePayment, /delete S\.paymentRecords\[pid\]/);
});


test("Staff Portal inline JavaScript parses without syntax errors", () => {
  const scripts = [...staffPage.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1].trim())
    .filter(Boolean);
  assert.ok(scripts.length >= 2, "expected the Staff Portal's inline scripts");
  scripts.forEach((source, index) => {
    assert.doesNotThrow(() => new vm.Script(source, { filename: `index.html:inline-script-${index + 1}` }));
  });
});

test("Cloud Functions source parses without syntax errors", () => {
  const functions = read("functions/index.js");
  assert.doesNotThrow(() => new vm.Script(functions, { filename: "functions/index.js" }));
});


test("Parent Portal inline JavaScript parses without syntax errors", () => {
  const scripts = [...parentPage.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(match => match[1].trim())
    .filter(Boolean);
  assert.ok(scripts.length >= 2, "expected the Parent Portal's inline scripts");
  scripts.forEach((source, index) => {
    assert.doesNotThrow(() => new vm.Script(source, { filename: `parent.html:inline-script-${index + 1}` }));
  });
});

test("Parent Portal renders a live durable notification inbox", () => {
  assert.match(parentPage, /id="tasviaPersistentInbox"/);
  assert.match(parentPage, /window\.__tasviaRenderParentInbox/);
  assert.match(parentPage, /data-parent-inbox-read/);
  assert.match(parentPage, /collection\("parentNotifications"\)/);
  assert.match(parentPage, /orderBy\("createdAt","desc"\)\.limit\(20\)/);
});

test("Cloud Functions persist parent-view and centre announcements to the inbox", () => {
  const functions = read("functions/index.js");
  assert.match(functions, /async function persistParentNotification\(/);
  assert.match(functions, /collection\("parentNotifications"\)/);
  assert.match(functions, /previous\.readAt \|\| null/);
  assert.match(functions, /previous\.createdAt \|\| FieldValue\.serverTimestamp\(\)/);
  assert.match(functions, /await persistParentNotification\(code, event\.id, notice, link\)/);
  assert.match(functions, /const linkedStudent = await db\.collection\("students"\)\.doc\(studentId\)\.get\(\)/);
  assert.match(functions, /linkedStudent\.get\("active"\) === false/);
  assert.match(functions, /const parentViews = await db\.collection\("parentView"\)\.get\(\)/);
});

test("parent inbox rules allow only active-link reads and readAt updates", () => {
  const rules = read("firestore.rules");
  const inbox = rules.slice(rules.indexOf("match /parentNotifications/{code}"), rules.indexOf("match /parentNotificationTokens/{code}"));
  assert.match(inbox, /allow get, list: if activeParentNotificationReader\(code\)/);
  assert.match(inbox, /affectedKeys\(\)\.hasOnly\(\['readAt'\]\)/);
  assert.match(inbox, /allow create, delete: if false/);
});
