package com.tasviaacademy.app;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.net.http.SslError;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.google.firebase.messaging.FirebaseMessaging;

public class MainActivity extends Activity {
    private static final int NOTIFICATION_PERMISSION_REQUEST = 8041;
    private static final String HOST = "apk.tasviaacademy.com";
    private static final String HOME = "https://apk.tasviaacademy.com/";
    private WebView webView;
    private String pendingUrl = HOME;
    private String fcmToken = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(android.graphics.Color.rgb(11, 36, 85));
        getWindow().setNavigationBarColor(android.graphics.Color.rgb(11, 36, 85));

        webView = new WebView(this);
        setContentView(webView);
        CookieManager.getInstance().setAcceptCookie(true);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setSupportZoom(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) settings.setSafeBrowsingEnabled(true);

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeUrl(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return routeUrl(Uri.parse(url));
            }

            private boolean routeUrl(Uri uri) {
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if ("https".equals(scheme) && HOST.equalsIgnoreCase(uri.getHost())) return false;
                if ("http".equals(scheme) || "https".equals(scheme) || "tel".equals(scheme)
                        || "mailto".equals(scheme) || "upi".equals(scheme) || "intent".equals(scheme)) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        if ("intent".equals(scheme)) intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                        startActivity(intent);
                    } catch (Exception ignored) { }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pushTokenToPage();
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
            }
        });

        handleLaunchIntent(getIntent());
        webView.loadUrl(pendingUrl);
        requestNotificationPermission();
        FirebaseMessaging.getInstance().getToken().addOnSuccessListener(token -> {
            fcmToken = token == null ? "" : token;
            pushTokenToPage();
        });
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
                ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION_REQUEST);
        }
    }

    private void handleLaunchIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && "https".equalsIgnoreCase(data.getScheme()) && HOST.equalsIgnoreCase(data.getHost())) {
            pendingUrl = data.toString();
            return;
        }
        String url = intent.getStringExtra("parent_url");
        if (url != null && url.startsWith("https://" + HOST + "/parent.html")) pendingUrl = url;
    }

    private void pushTokenToPage() {
        if (webView == null || fcmToken == null || fcmToken.isEmpty()) return;
        String safeToken = fcmToken.replace("\\", "").replace("'", "");
        String js = "if(window.tasviaRegisterDeviceToken){window.tasviaRegisterDeviceToken('" + safeToken + "');}";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLaunchIntent(intent);
        if (webView != null && pendingUrl != null) webView.loadUrl(pendingUrl);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) pushTokenToPage();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) { webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
