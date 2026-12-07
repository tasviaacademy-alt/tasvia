/* TASVIA Parent Portal — iPhone/Home Screen Web Push */
(function () {
  "use strict";
  var VAPID_PUBLIC_KEY = "BI7WbYq1U9adSN-80TNZc483PnuR-HkLXD5Q0H02Z_hlkhA_y76FymiLiKtmPQxL2Uw2lYNZq7VOWXCezys2m70";
  var BUTTON_ID = "tasvia-parent-webpush-enable";
  var dbPromise = null;
  var lastCode = "";

  function activeCode() {
    try {
      var raw = sessionStorage.getItem("tasvia-parent-session");
      var session = raw ? JSON.parse(raw) : null;
      var code = String(session && session.code || "").trim().toUpperCase();
      return /^[A-Z0-9][A-Z0-9._-]{2,63}$/.test(code) ? code : "";
    } catch (_) { return ""; }
  }
  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function permissionBlockedMessage() {
    if (isIOS()) return "Enable notifications in iPhone Settings";
    if (/android/i.test(navigator.userAgent))
      return "Enable notifications: Android Settings > Apps > TASVIA Academy > Notifications";
    return "Enable notifications in your browser settings";
  }
  function isHomeScreenApp() {
    return window.navigator.standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: minimal-ui)").matches;
  }
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = resolve;
      s.onerror = function () { reject(new Error("Could not load " + src)); };
      document.head.appendChild(s);
    });
  }
  async function firestore() {
    if (dbPromise) return dbPromise;
    dbPromise = (async function () {
      if (!window.FIREBASE_CONFIG) await loadScript("./firebase-config.js");
      if (!window.firebase || !window.firebase.initializeApp)
        await loadScript("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
      if (!window.firebase.firestore)
        await loadScript("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js");
      if (!window.firebase.apps.length) window.firebase.initializeApp(window.FIREBASE_CONFIG);
      return window.firebase.firestore();
    })().catch(function (e) { dbPromise = null; throw e; });
    return dbPromise;
  }
  function decodeKey(value) {
    var padding = "=".repeat((4 - value.length % 4) % 4);
    var raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
    var output = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
    return output;
  }
  async function hashEndpoint(endpoint) {
    var digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
    return Array.from(new Uint8Array(digest)).map(function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
  }
  async function saveSubscription(code, subscription) {
    var json = subscription.toJSON();
    if (!json.endpoint || !json.keys || !json.keys.p256dh || !json.keys.auth)
      throw new Error("The browser returned an incomplete push subscription.");
    var db = await firestore();
    var parent = await db.collection("parentView").doc(code).get();
    if (!parent.exists || !parent.data().studentId)
      throw new Error("This parent access is no longer active.");
    var id = await hashEndpoint(json.endpoint);
    var previousCode = "";
    var previousId = "";
    try {
      previousCode = localStorage.getItem("tasvia-parent-webpush-code") || "";
      previousId = localStorage.getItem("tasvia-parent-webpush-id") || "";
    } catch (_) {}
    if (previousCode && previousId && (previousCode !== code || previousId !== id)) {
      try {
        await db.collection("parentNotificationTokens").doc(previousCode)
          .collection("webpush").doc(previousId).delete();
      } catch (_) {}
    }
    var stamp = window.firebase.firestore.FieldValue.serverTimestamp();
    await db.collection("parentNotificationTokens").doc(code).set({
      code: code, updatedAt: stamp
    }, { merge: true });
    await db.collection("parentNotificationTokens").doc(code).collection("webpush").doc(id).set({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      code: code,
      platform: "ios-web",
      updatedAt: stamp
    }, { merge: true });
    try {
      localStorage.setItem("tasvia-parent-webpush-code", code);
      localStorage.setItem("tasvia-parent-webpush-id", id);
    } catch (_) {}
  }
  window.tasviaUnregisterParentWebPush = async function () {
    var code = "", id = "";
    try {
      code = localStorage.getItem("tasvia-parent-webpush-code") || "";
      id = localStorage.getItem("tasvia-parent-webpush-id") || "";
    } catch (_) {}
    if (code && id) {
      try {
        var db = await firestore();
        await db.collection("parentNotificationTokens").doc(code)
          .collection("webpush").doc(id).delete();
      } catch (e) { console.warn("TASVIA Web Push logout cleanup:", e); }
    }
    try {
      localStorage.removeItem("tasvia-parent-webpush-code");
      localStorage.removeItem("tasvia-parent-webpush-id");
    } catch (_) {}
    try {
      var registration = await navigator.serviceWorker.getRegistration("./");
      if (registration) {
        var subscription = await registration.pushManager.getSubscription();
        if (subscription) await subscription.unsubscribe();
      }
    } catch (_) {}
  };
  function makeButton() {
    var button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.textContent = "🔔 Enable Notifications";
    button.setAttribute("aria-live", "polite");
    button.style.cssText = "position:fixed;left:16px;right:16px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:9999;max-width:440px;margin:0 auto;padding:13px 18px;border:1px solid #D5A12A;border-radius:14px;background:#0B2455;color:#fff;font:700 15px/1.25 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.22);";
    button.addEventListener("click", enableNotifications);
    document.body.appendChild(button);
    return button;
  }
  function setStatus(message, disabled) {
    var button = document.getElementById(BUTTON_ID);
    if (!button) return;
    button.textContent = message;
    button.disabled = !!disabled;
    button.style.opacity = disabled ? ".9" : "1";
    if (String(message).indexOf("✓ TASVIA Notifications Enabled") === 0) {
      // Show a brief confirmation, then remove the fixed overlay from the dashboard.
      window.setTimeout(function () {
        var current = document.getElementById(BUTTON_ID);
        if (current === button) {
          button.style.transition = "opacity .25s ease, transform .25s ease";
          button.style.opacity = "0";
          button.style.transform = "translateY(12px)";
          window.setTimeout(function () {
            if (button.parentNode) button.parentNode.removeChild(button);
          }, 280);
        }
      }, 1800);
    }
  }
  async function enableNotifications() {
    var code = activeCode();
    if (!code) { setStatus("Please log in to the Parent Portal", false); return; }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setStatus("Notifications are not supported by this browser", true);
      return;
    }
    if (isIOS() && !isHomeScreenApp()) {
      alert("Please open TASVIA Parent Portal from its Home Screen icon. iPhone notifications work only in the installed Home Screen app.");
      return;
    }
    if (!window.isSecureContext) {
      alert("Secure HTTPS access is required to enable notifications.");
      return;
    }
    try {
      setStatus("Setting up notifications…", true);
      var permission = Notification.permission;
      if (permission === "default") permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus(permission === "denied" ? permissionBlockedMessage() : "Tap to enable notifications", false);
        return;
      }
      var registration = await navigator.serviceWorker.getRegistration("./");
      if (!registration) registration = await navigator.serviceWorker.register("./sw.js?v=130", {
        scope: "./", updateViaCache: "none"
      });
      await navigator.serviceWorker.ready;
      var subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeKey(VAPID_PUBLIC_KEY)
        });
      }
      await saveSubscription(code, subscription);
      lastCode = code;
      setStatus("✓ TASVIA Notifications Enabled", true);
    } catch (error) {
      console.error("TASVIA Web Push setup failed:", error);
      setStatus("Tap to retry notifications", false);
      alert("Could not enable TASVIA notifications. Please check your internet connection and try again. " +
        (error && error.message ? error.message : ""));
    }
  }
  function syncButton() {
    var code = activeCode();
    var button = document.getElementById(BUTTON_ID);
    if (!code) {
      if (button) button.remove();
      lastCode = "";
      return;
    }
    // Once enabled for this logged-in parent, keep the dashboard clear.
    if (code === lastCode && "Notification" in window && Notification.permission === "granted") {
      if (button) button.remove();
      return;
    }
    if (!button) button = makeButton();
    if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) {
      setStatus("Notifications are not supported by this browser", true);
      return;
    }
    if (code !== lastCode) {
      lastCode = code;
      if (Notification.permission === "granted") {
        setStatus("🔔 Check Notifications", false);
        // Re-save the current subscription against the currently signed-in parent code.
        navigator.serviceWorker.ready.then(function (registration) {
          return registration.pushManager.getSubscription();
        }).then(function (subscription) {
          if (!subscription) {
            setStatus("🔔 Enable TASVIA Notifications", false);
            return null;
          }
          return saveSubscription(code, subscription).then(function () { return true; });
        }).then(function (saved) {
          if (saved) setStatus("✓ TASVIA Notifications Enabled", true);
        }).catch(function (e) { console.warn("TASVIA notification sync:", e); });
      } else if (Notification.permission === "denied") {
        setStatus(permissionBlockedMessage(), true);
      } else {
        setStatus("🔔 Enable TASVIA Notifications", false);
      }
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      syncButton(); setInterval(syncButton, 1200);
    }, { once: true });
  } else {
    syncButton(); setInterval(syncButton, 1200);
  }
})();
