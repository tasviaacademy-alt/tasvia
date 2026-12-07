const fs = require("fs");
const path = require("path");

const root = path.resolve("android-twa");
const appDir = path.join(root, "app");
const javaDir = path.join(appDir, "src/main/java/com/tasviaacademy/app");
const manifestPath = path.join(appDir, "src/main/AndroidManifest.xml");
const appGradlePath = path.join(appDir, "build.gradle");
const rootGradlePath = path.join(root, "build.gradle");

function mustReplace(source, from, to, label) {
  if (!source.includes(from)) throw new Error("Expected Bubblewrap template text not found: " + label);
  return source.replace(from, to);
}

fs.mkdirSync(javaDir, { recursive: true });
fs.copyFileSync("android-native/MainActivity.java", path.join(javaDir, "MainActivity.java"));
fs.copyFileSync("android-native/ParentMessagingService.java", path.join(javaDir, "ParentMessagingService.java"));
fs.copyFileSync("android-native/google-services.json", path.join(appDir, "google-services.json"));

let appGradle = fs.readFileSync(appGradlePath, "utf8");
appGradle = mustReplace(appGradle, "plugins {\n    id 'com.android.application'\n}",
  "plugins {\n    id 'com.android.application'\n    id 'com.google.gms.google-services'\n}", "app Gradle plugins");
appGradle = mustReplace(appGradle, "dependencies {",
  "dependencies {\n    implementation platform('com.google.firebase:firebase-bom:33.7.0')\n    implementation 'com.google.firebase:firebase-messaging'\n    implementation 'androidx.core:core:1.15.0'",
  "app Gradle dependencies");
fs.writeFileSync(appGradlePath, appGradle);

let rootGradle = fs.readFileSync(rootGradlePath, "utf8");
rootGradle = mustReplace(rootGradle, "dependencies {",
  "dependencies {\n        classpath 'com.google.gms:google-services:4.4.2'",
  "root Gradle Google Services classpath");
fs.writeFileSync(rootGradlePath, rootGradle);

let manifest = fs.readFileSync(manifestPath, "utf8");
manifest = mustReplace(manifest, '<manifest xmlns:android="http://schemas.android.com/apk/res/android"',
  '<manifest xmlns:android="http://schemas.android.com/apk/res/android"', "manifest root");
if (!manifest.includes('android:name="LauncherActivity"')) throw new Error("Bubblewrap LauncherActivity entry not found");
manifest = manifest.replace('android:name="LauncherActivity"', 'android:name=".MainActivity"\\n            android:theme="@android:style/Theme.Material.Light.NoActionBar"');
manifest = manifest.replace('<application\n', '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n\n    <application\n');
manifest = manifest.replace('        <activity android:name="com.google.androidbrowserhelper.trusted.FocusActivity" />',
  '        <service android:name=".ParentMessagingService" android:exported="false">\n            <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>\n        </service>\n\n        <activity android:name="com.google.androidbrowserhelper.trusted.FocusActivity" />');
fs.writeFileSync(manifestPath, manifest);

console.log("Applied TASVIA native WebView + Firebase Messaging integration.");
