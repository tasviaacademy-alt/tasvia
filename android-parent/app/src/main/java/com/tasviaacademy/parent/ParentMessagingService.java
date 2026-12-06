package com.tasviaacademy.parent;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

public class ParentMessagingService extends FirebaseMessagingService {
    private static final String CHANNEL_ID = "tasvia_parent_updates";
    private static final AtomicInteger NEXT_ID = new AtomicInteger(1000);

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        getSharedPreferences("tasvia_parent", MODE_PRIVATE).edit().putString("fcm_token", token).apply();
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        super.onMessageReceived(message);
        Map<String, String> data = message.getData();
        String title = message.getNotification() != null ? message.getNotification().getTitle() : data.get("title");
        String body = message.getNotification() != null ? message.getNotification().getBody() : data.get("body");
        if (title == null || title.isEmpty()) title = "TASVIA Academy";
        if (body == null || body.isEmpty()) body = "There is a new update in your Parent Portal.";

        String url = data.get("url");
        if (url == null || !url.startsWith("https://apk.tasviaacademy.com/parent.html")) {
            String code = data.get("code");
            url = "https://apk.tasviaacademy.com/parent.html" +
                    (code == null || code.isEmpty() ? "" : "?code=" + UriEncode.encode(code));
        }
        showNotification(title, body, url);
    }

    private void showNotification(String title, String body, String url) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Parent Portal Updates", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Attendance, homework, test marks, fees and academy announcements");
            manager.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.putExtra("parent_url", url);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(this, NEXT_ID.get(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title).setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(pending);
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            NotificationManagerCompat.from(this).notify(NEXT_ID.getAndIncrement(), builder.build());
        }
    }

    private static class UriEncode {
        static String encode(String value) {
            try { return java.net.URLEncoder.encode(value, "UTF-8"); }
            catch (Exception ignored) { return value; }
        }
    }
}
