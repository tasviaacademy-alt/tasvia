# TASVIA Parent Push Notifications

This backend sends targeted Firebase Cloud Messaging (FCM) notifications when a student's existing `parentView/{code}` document receives a meaningful staff-side update.

## Event mapping

- Attendance fields → Attendance Updated
- Homework fields → New Homework
- Test/result fields → Test Results Updated
- Fee fields → Fee Information Updated
- Per-student announcement fields → New TASVIA Announcement
- Centre notice changes in `info/centre` → announcement to all registered parent devices

The notification token is stored only in the Admin-SDK-managed `parentNotificationTokens` collection. Parents register a device by presenting their existing private parent-link code; the HTTPS function verifies that the corresponding `parentView` document is still active. Deleting a parentView document also removes its registered device tokens.

## Deployment prerequisites

1. Enable Firebase Cloud Messaging for the existing `tasvia-academy` project.
2. Upgrade the Firebase project to the Blaze plan if required for Cloud Functions deployment.
3. Install Firebase CLI and authenticate with an account that has permission to deploy Cloud Functions.
4. From the repository root run:
   `firebase deploy --only functions:registerParentDevice,functions:notifyParentOnPortalUpdate,functions:notifyParentsOnCentreNotice,functions:removeParentDeviceTokens`

The function region is `asia-south1`. The endpoint used by the parent app is:
`https://asia-south1-tasvia-academy.cloudfunctions.net/registerParentDevice`

## Android APK integration still required

The Android APK must be registered as an Android app in Firebase project `tasvia-academy`, and its matching `google-services.json` must be added to the Android app module. The APK must include Firebase Messaging, request notification permission on Android 13+, receive the FCM token, and call `window.tasviaRegisterDeviceToken(token)` in the parent WebView after the parent has successfully opened their private link.

Do not put service-account credentials or FCM server keys in the APK or browser code. The Admin SDK uses the Cloud Functions service identity.
