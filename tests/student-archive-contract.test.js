const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const archive = read("student-archive.js");
const staffPage = read("index.html");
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
