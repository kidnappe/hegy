package com.hejie.solver;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * 解题期间的前台服务：把进程保持在 foreground 优先级，避免切后台后
 * WebView / CapacitorHttp 被系统冻结或网络被 Doze 掐断。
 * 由 WebView 的 HJSolve.start()/stop() 控制，任务全部结束后立即停止。
 */
public class SolveKeepAliveService extends Service {
    private static final String TAG = "HJSolveSvc";
    private static final String CHANNEL_ID = "hejie_solve";
    private static final int NOTIF_ID = 1205;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("何解正在解题")
                .setContentText("可以切到后台，解题会继续")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        // Android 14+ 必须显式带上前台服务类型，和 Manifest 里的 dataSync 保持一致。
        int fgsType = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
        ServiceCompat.startForeground(this, NOTIF_ID, n, fgsType);
        Log.i(TAG, "foreground started, type=" + fgsType);
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hejie:solve");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(30 * 60 * 1000L);
            Log.i(TAG, "wakelock acquired, held=" + wakeLock.isHeld());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "onStartCommand");
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
            Log.i(TAG, "wakelock released");
        }
        stopForeground(true);
        Log.i(TAG, "destroyed");
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "解题保活", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("解题期间保持后台运行");
                nm.createNotificationChannel(ch);
            }
        }
    }
}
