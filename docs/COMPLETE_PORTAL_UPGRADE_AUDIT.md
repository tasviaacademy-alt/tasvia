# TASVIA Academy — Complete Portal Upgrade Audit

**Repository:** `tasviaacademy-alt/tasvia`  
**Base branch:** `main`  
**Working branch:** `feature/complete-portal-upgrade`  
**Audit date:** 2026-12-25  
**Scope:** Parent Portal, Staff Portal, Admin permissions, Firestore, notifications, progress reporting, fee reliability, student archive, backup and security.

## 1. Existing application components verified

The current repository already contains substantial production functionality. This upgrade must extend it, not replace it.

- `index.html` — Staff portal shell and staff dashboard.
- `parent.html` — Parent portal, including private parent-link handling.
- `firebase.json` — Firestore rules and Cloud Functions deployment configuration.
- `firestore.rules` — Existing role checks and collection access rules.
- `functions/index.js` — Firebase Cloud Functions, parent login and push notification logic.
- `functions/package.json` — Node.js 20 Cloud Functions package.
- `sw.js` — PWA service worker and cache strategy.
- `vercel.json` — Parent route rewrites and cache headers.

The Firebase project is identified in the project context as `tasvia-academy`; this audit has not accessed or modified live Firestore data.

## 2. Existing functionality found

### Authentication and access
- Staff access is checked against the `Staff` collection and admin role.
- Parent login is handled by the `parentLogin` HTTPS function using Student ID and a four-digit PIN.
- Parent dashboard access uses a private parent code.
- Parent login attempts have a server-side rate limit.

### Notifications
- `registerParentDevice` registers parent device tokens.
- `notifyParentOnPortalUpdate` sends FCM notifications after parent-view changes.
- `notifyParentsOnCentreNotice` sends academy notice notifications.
- Invalid FCM device tokens are removed.

### Student archive workflow — source-verified
- `student-archive.js` is already loaded by `index.html` and extends the existing Staff/Admin dashboard.
- Staff can submit a discontinuation request; Admin can archive directly or approve pending staff requests.
- Archival sets `students/{id}.active=false`, `studentStatus=discontinued` and `isArchived=true`, writes a `studentStatusHistory` event, marks the linked `parentView` document disabled, and deletes the parent notification-token root document.
- Normal student lists use the existing `active(s)` filter, which excludes records with `active=false`.
- Admin-only reactivation sets the student active again, updates the parent-view status and writes a history event.
- The `parentView` read rule checks the linked student's `active` field, so an archived student loses bearer-link reads.
- No attendance, test, homework, fee or payment history deletion was found in the archive module.
- This is an existing implemented workflow, not merely groundwork. The remaining gap is automated end-to-end verification against the Firebase Emulator and real parent/staff/admin test accounts.

### Existing collections referenced in rules
- `students`, `fees`, `paymentRecords`, `tests`, `attendance`, `diary`
- `Staff`, `teachers`, `staffattendance`, `salaries`, `expenses`
- `parentView`, `parentNotificationTokens`, `homeworkCompletions`, `gkBackup`
- `studentDiscontinuationRequests`, `studentStatusHistory`

The live data schema and document samples have not yet been inspected. Collection names alone are not sufficient to safely write migrations.

## 3. Findings requiring attention before implementation

### P0 — Parent portal authorization model
The parent portal uses bearer-style private links and has unauthenticated Firestore access for selected parent-facing documents. Existing rules also permit unauthenticated writes to homework completion and GK backup documents when a parent code maps to an active student.

Before adding new parent-readable notification or progress collections:
- Verify the parent code cannot be guessed, enumerated or reused after revocation.
- Validate every parent write against the exact linked student and allowed fields.
- Confirm deactivated/archived students lose access immediately.
- Do not expose staff-only or financial administration fields through `parentView`.
- Add emulator tests for valid, invalid, expired and deactivated parent links.

### P0 — Existing Firestore rules are broad for staff
The current rules allow authenticated staff to read/write several operational collections broadly, including student, fee, payment, attendance and test documents. Tightening these rules without first auditing all portal queries and writes could break working screens.

Required approach:
- Map every collection operation performed by each portal.
- Introduce narrowly scoped server-side operations for sensitive actions.
- Restrict staff by role/assignment where the data model supports it.
- Protect payment status and immutable payment ledger fields from client-side edits.
- Test all rules in the Firebase Emulator before deployment.

### P0 — Admin authorization consistency
The current rules identify the root admin email and staff documents with role `admin`. Confirm all Admin Portal operations and Cloud Functions use the same trusted role source. Do not trust role values supplied by browser code.

### P1 — Notifications need an in-app durable inbox
The current Cloud Functions send push notifications, but this source inspection did not establish a durable in-app notification inbox with read/unread state and delivery history. Add this only after confirming parent portal rendering and link authorization.

### P1 — Progress reports
The existing `tests` and `parentView` data structures need to be inspected before implementing a PDF report. Report totals must be calculated from actual published marks; unpublished or missing marks must not be treated as zero.

### P1 — Fee calculation and payment integrity
Existing fee and payment collection schemas must be sampled before modifying fee-cycle logic. Preserve the established joining-date rule and ensure payment success is verified by a trusted server/payment-provider callback. Use idempotency keys to prevent duplicate ledger entries.

### P1 — Archive workflow
Existing discontinuation requests and status history should be retained. The final workflow must deactivate the parent link and mark the student inactive/archive without deleting attendance, marks, homework or payment history. Restoration must be admin-only and audited.

### P1 — Backup
No verified scheduled Firestore backup configuration or recovery test was found in the inspected files. Configure Cloud Firestore scheduled exports/managed backups with explicit retention, IAM permissions, failure alerts and a documented restore procedure. Do not store service-account credentials in Git.

## 4. Safe implementation sequence

1. Inspect the complete portal code and all Firestore collection reads/writes.
2. Inspect live schema through an authorized, read-only Firebase account or a sanitized Firestore export.
3. Establish baseline record counts and a verified backup.
4. Add emulator-based rules tests and regression tests.
5. Implement the archive workflow by extending existing discontinuation logic.
6. Implement durable in-app notifications while preserving existing FCM triggers.
7. Implement progress report generation from published test data.
8. Harden fee/payment writes and idempotency without rewriting historical records.
9. Configure and test scheduled backups and recovery.
10. Deploy to a staging environment, complete acceptance tests, then request approval for production rollout.

## 5. Acceptance gates

- No existing collection is renamed or deleted.
- No existing student IDs or parent links are changed by a migration without an explicit mapping and approval.
- No payment record is overwritten or duplicated.
- Parent access is limited to the linked active student.
- Archived students retain historical records and lose parent access.
- Admin restoration is audited.
- Notifications are idempotent and visible in the portal.
- Progress reports use only published academic data.
- Backup export and restore are demonstrated.
- Firebase Emulator security tests pass.
- Existing PWA, APK, Staff Portal and Parent Portal regression tests pass.

## 6. Verification added on the working branch

- `tests/student-archive-contract.test.js` adds Node's built-in test-runner checks for portal loading, archive/reactivation flags, history writes, parent-link deactivation, role gates and relevant Firestore rule clauses.
- `.github/workflows/portal-contract-tests.yml` runs those checks on matching pull requests and pushes.
- GitHub Actions run #47 passed all 18 source-contract, payment-ledger, archive, parent-inbox, and JavaScript syntax tests.
- The same run passed all 9 Firestore Security Rules tests against the isolated Firestore Emulator.
- The iPhone Parent Web Push validation workflow also passed (run #49).
- Vercel generated a READY preview deployment for the branch. This is a preview build only, not a production deployment.

## 7. Payment reliability work added on the working branch

- The Staff Portal now creates a stable payment ID when the payment form opens and reuses it on retries.
- One Firestore transaction writes the same payment row to both the existing per-student `fees/{studentId}` summary and the `paymentRecords/{paymentId}` permanent ledger.
- A retry with the same payment ID checks the existing ledger row and repairs/keeps the fee summary without creating a second payment.
- The Staff Portal loads the permanent ledger and merges it with legacy fee-document payment rows by payment ID, avoiding double counting.
- Payment success is shown only after both Firestore records are read back and verified.
- Removing a payment removes its corresponding ledger row as well as its fee-summary entry.
- Existing joining-date fee-cycle logic remains unchanged.
- Firestore rules already grant authenticated staff access to `paymentRecords`; this work does not change live rules or migrate existing payment history.

The code and contract tests are on the development branch. CI and Emulator checks now pass; staging data-flow, real parent/staff/admin acceptance, and backup/restore verification remain outstanding before production release.

## 8. Durable parent notification inbox

- Cloud Functions now persist attendance, homework, test, fee and centre-announcement updates under `parentNotifications/{privateParentCode}/items/{eventIdHash}`.
- The inbox is written even when a parent has not registered a push device; push notifications remain an optional companion.
- Event IDs are hashed into stable document IDs, and Cloud Function retries preserve the original created timestamp and the parent's read state.
- Parent Portal displays the latest 20 messages with unread counts and a Mark Read action.
- Firestore rules allow only an active private parent link to list/read its own inbox and update only `readAt`. Parents cannot create, delete or edit notification content. Archived students lose access through the linked-student active check.
- Emulator tests cover active/inactive access, list queries, read receipts, and attempts to forge or edit messages.

## 9. Firebase Emulator test harness

- Added `tests/firestore.rules.test.js` using Firebase Rules Unit Testing.
- Added an isolated Firestore Emulator port configuration to `firebase.json`.
- Updated GitHub Actions to run the source contract tests and then install test-only Firebase SDK/CLI dependencies before running the rules tests against a `demo-` project ID.
- Emulator fixtures are synthetic; the test command does not authenticate to or connect to the production `tasvia-academy` project.
- The Emulator job passed in GitHub Actions run #22 (5/5 tests). The tests use only synthetic records and a `demo-` project ID.

## 10. Deployment safety

This branch is isolated from `main`. No production Firestore data, production security rules or production deployment has been changed. It adds a parent-device archive guard, a durable payment-ledger write path, and regression tests while preserving existing fee-cycle and archive behavior. The PR remains a draft until staging data-flow, real parent/staff/admin acceptance, and backup/restore checks are complete.
