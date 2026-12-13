package com.roomtiles.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

/**
 * Keeps the app going while a robot vacuum's room queue runs in a Google home
 * (frontend/src/host/google-vacuum.ts): the app sends the next room when the
 * vacuum heads home, so it has to run with the screen off or another app in
 * front. A foreground service (Android's way: a notification says so) only
 * while a queue runs - the page starts and stops it (GoogleHomePlugin
 * queueRunning). Nothing runs here itself: it only keeps the app alive, and
 * its page awake (KeepAwakeWebView).
 */
public class QueueService extends Service {
    private static final String CHANNEL = "vacuum_queue";
    private static final int ID = 7041;
    /** at most this long without the page saying it still runs (a queue left behind) */
    private static final long WAKE_MS = 6L * 60 * 60 * 1000;
    private static final String TEXT = "text";

    private static QueueService running;
    private PowerManager.WakeLock wake;

    /** On (with the notification's text) or off. Already on: only the text changes. */
    public static void set(Context context, boolean on, String text) {
        Context app = context.getApplicationContext();
        if (!on) {
            app.stopService(new Intent(app, QueueService.class));
            return;
        }
        if (running != null) {
            running.show(text);
            return;
        }
        Intent i = new Intent(app, QueueService.class).putExtra(TEXT, text);
        if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(i);
        else app.startService(i);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = this;
        KeepAwakeWebView.keepAwake(true); // (the page has to run to send the next room)
        String text = intent != null ? intent.getStringExtra(TEXT) : null;
        Notification n = notification(text);
        if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(ID, n);
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RoomTiles:vacuumQueue");
            wake.acquire(WAKE_MS);
        }
        // (killed meanwhile: not started again by itself - the page starts it when a queue runs)
        return START_NOT_STICKY;
    }

    private void show(String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(ID, notification(text));
    }

    private Notification notification(String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL, getString(R.string.queue_channel), NotificationManager.IMPORTANCE_LOW));
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_vacuum)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text != null ? text : "")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(tap)
            .build();
    }

    @Override
    public void onDestroy() {
        running = null;
        KeepAwakeWebView.keepAwake(false);
        if (wake != null && wake.isHeld()) wake.release();
        wake = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
