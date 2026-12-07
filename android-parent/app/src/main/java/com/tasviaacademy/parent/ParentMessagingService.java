package com.tasviaacademy.parent;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Locale;
import java.util.Map;
import java.util.Set;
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
        String url = data.get("url");
        if (url == null || !url.startsWith("https://apk.tasviaacademy.com/parent.html")) {
            String code = data.get("code");
            url = "https://apk.tasviaacademy.com/parent.html" +
                    (code == null || code.isEmpty() ? "" : "?code=" + UriEncode.encode(code));
        }

        // Keep the notification text brand-correct; use a separate phonetic string for speech.
        showNotification("TASVIA ACADEMY", "A new message from TASVIA ACADEMY.", url);
        speakNewMessage();
    }

    private void speakNewMessage() {
        final TextToSpeech[] engine = new TextToSpeech[1];
        engine[0] = new TextToSpeech(getApplicationContext(), status -> {
            TextToSpeech tts = engine[0];
            if (tts == null) return;
            if (status != TextToSpeech.SUCCESS) {
                tts.shutdown();
                return;
            }

            Locale indiaEnglish = new Locale("en", "IN");
            int languageResult = tts.setLanguage(indiaEnglish);
            if (languageResult < TextToSpeech.LANG_AVAILABLE) {
                tts.setLanguage(Locale.ENGLISH);
            }

            // Prefer an installed English-India voice whose name indicates a female voice.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                Set<Voice> voices = tts.getVoices();
                if (voices != null) {
                    Voice preferred = null;
                    Voice englishIndiaFallback = null;
                    for (Voice voice : voices) {
                        Locale locale = voice.getLocale();
                        if (locale == null || !"en".equalsIgnoreCase(locale.getLanguage())) continue;
                        if ("IN".equalsIgnoreCase(locale.getCountry())) {
                            if (englishIndiaFallback == null) englishIndiaFallback = voice;
                            String voiceName = voice.getName().toLowerCase(Locale.ROOT);
                            if (voiceName.contains("female") || voiceName.contains("woman") || voiceName.contains("fem")) {
                                preferred = voice;
                                break;
                            }
                        }
                    }
                    Voice selected = preferred != null ? preferred : englishIndiaFallback;
                    if (selected != null) tts.setVoice(selected);
                }
            }

            tts.setSpeechRate(0.88f);
            tts.setPitch(1.08f);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String utteranceId) { }
                @Override public void onDone(String utteranceId) { tts.shutdown(); }
                @Override public void onError(String utteranceId) { tts.shutdown(); }
            });
            // Phonetic wording is spoken only; the visible notification retains TASVIA.
            int speechResult = tts.speak("A new message from Taz vee ah Academy.", TextToSpeech.QUEUE_FLUSH, null, "tasvia-new-message");
            if (speechResult == TextToSpeech.ERROR) tts.shutdown();
        });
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
