package com.hejie.solver;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(false);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        applySystemBars(dark);
        if (getBridge() != null && getBridge().getWebView() != null) {
            // 只允许画布自己处理双指缩放：WebView 原生页面缩放会在面板、解析区等
            // 非画布区域被双指触发，把整个界面放大，和画布手势打架。
            WebSettings ws = getBridge().getWebView().getSettings();
            ws.setSupportZoom(false);
            ws.setBuiltInZoomControls(false);
            ws.setDisplayZoomControls(false);
            // 切后台时别把渲染进程降级：否则模型算完了，JS 回调和计时器也要等回前台才跑，
            // 表现就是「后台解题时间被拉长」。
            if (Build.VERSION.SDK_INT >= 26) {
                getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
            }
            getBridge().getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void setDark(final boolean dark) {
                    runOnUiThread(new Runnable() {
                        @Override public void run() { applySystemBars(dark); }
                    });
                }
            }, "HJSystemBars");
            getBridge().getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void start() {
                    runOnUiThread(new Runnable() {
                        @Override public void run() {
                            Log.i("HJSolve", "foreground service start");
                            if (Build.VERSION.SDK_INT >= 33
                                    && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1205);
                            }
                            Intent i = new Intent(MainActivity.this, SolveKeepAliveService.class);
                            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
                        }
                    });
                }
                @JavascriptInterface
                public void stop() {
                    runOnUiThread(new Runnable() {
                        @Override public void run() {
                            Log.i("HJSolve", "foreground service stop");
                            stopService(new Intent(MainActivity.this, SolveKeepAliveService.class));
                        }
                    });
                }
            }, "HJSolve");
        }
    }

    // 解题期间切到后台：WebView 默认会暂停 JS 定时器，resumeTimers 让进度心跳和
    // CapacitorHttp 回调继续跑；真正的进程保活由 SolveKeepAliveService 负责。
    @Override
    public void onPause() {
        super.onPause();
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().resumeTimers();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().resumeTimers();
    }

    private void applySystemBars(boolean dark) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(!dark);
        controller.setAppearanceLightNavigationBars(!dark);
    }
}
