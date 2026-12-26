// TASVIA Academy Firebase environment routing.
// Production custom domains continue to use the live project.
// Vercel Preview deployments and local development use the isolated staging project.
(function () {
  "use strict";

  const host = String(window.location.hostname || "").toLowerCase();
  const isPreview = host === "localhost" || host === "127.0.0.1" ||
    host.endsWith(".vercel.app");

  const productionConfig = {
    apiKey: "AIzaSyCzx7PInKPGfWjjCOIv_yLy9deHjb11RIc",
    authDomain: "tasvia-academy.firebaseapp.com",
    projectId: "tasvia-academy",
    storageBucket: "tasvia-academy.firebasestorage.app",
    messagingSenderId: "689935479467",
    appId: "1:689935479467:web:ed4575e6ff9714ea177dee",
    measurementId: "G-MDGS02VGS9"
  };

  const stagingConfig = {
    apiKey: "AIzaSyBqN9y71qzP_47e1rLnmWNvIrVMMv4sW2E",
    authDomain: "tasvia-academy-staging.firebaseapp.com",
    projectId: "tasvia-academy-staging",
    storageBucket: "tasvia-academy-staging.firebasestorage.app",
    messagingSenderId: "364425601138",
    appId: "1:364425601138:web:1517189b7ba60deee6e2eb",
    measurementId: "G-WRCJJ97BHB"
  };

  window.TASVIA_FIREBASE_ENV = isPreview ? "staging" : "production";
  window.FIREBASE_CONFIG = isPreview ? stagingConfig : productionConfig;

  console.info("TASVIA Firebase environment:", window.TASVIA_FIREBASE_ENV);
})();
