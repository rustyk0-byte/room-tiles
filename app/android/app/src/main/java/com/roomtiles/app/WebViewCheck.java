package com.roomtiles.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.webkit.WebViewCompat;
import java.util.Arrays;
import java.util.List;

/**
 * The WebView the app draws in (Android System WebView - or Chrome, on some
 * phones): before the app's page loads, is there one, and is it new enough?
 * Else a plain Android screen (no WebView needed) that says so, with a button
 * to its Play Store page - an app can't update another itself. Back from
 * there with it updated: the app starts.
 */
final class WebViewCheck {

    /**
     * The oldest WebView the app's page runs on (Chrome's version number,
     * early 2021) - kept low on purpose: a device that never updates keeps the
     * WebView it came with. frontend/build-app.mjs builds the page's code for
     * it; newer CSS there has a fallback (solid for see-through, vh for dvh).
     */
    static final int MIN_WEBVIEW = 88;

    /** WebViews numbered like Chrome (others - Huawei's - count their own way: never stopped). */
    private static final List<String> CHROMIUM = Arrays.asList(
        "com.google.android.webview",
        "com.android.webview",
        "com.android.chrome",
        "com.chrome.beta",
        "com.chrome.dev",
        "com.chrome.canary",
        "com.amazon.webview.chromium"
    );
    private static final String DEFAULT_PACKAGE = "com.google.android.webview";

    enum Problem {
        NONE,
        MISSING,
        OLD
    }

    private WebViewCheck() {}

    /** The WebView in use, or null when there's none (missing, or turned off). */
    static PackageInfo current(Context context) {
        try {
            return WebViewCompat.getCurrentWebViewPackage(context);
        } catch (Throwable e) {
            return null;
        }
    }

    /** Its major version (the number before the first dot), or -1. */
    static int major(PackageInfo info) {
        if (info == null || info.versionName == null) return -1;
        String v = info.versionName.trim();
        int end = 0;
        while (end < v.length() && Character.isDigit(v.charAt(end))) end++;
        try {
            return end == 0 ? -1 : Integer.parseInt(v.substring(0, end));
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    static Problem check(Context context) {
        PackageInfo info = current(context);
        if (info == null) return Problem.MISSING;
        if (!CHROMIUM.contains(info.packageName)) return Problem.NONE;
        int v = major(info);
        return v >= 0 && v < MIN_WEBVIEW ? Problem.OLD : Problem.NONE;
    }

    /** Shows what's wrong and the button to fix it, in place of the app's page. */
    static void show(Activity activity, Problem problem) {
        PackageInfo info = current(activity);
        String pkg = info != null ? info.packageName : DEFAULT_PACKAGE;
        String name = label(activity, pkg);

        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.BLACK);
        int pad = dp(activity, 32);
        box.setPadding(pad, pad, pad, pad);

        TextView text = new TextView(activity);
        text.setText(activity.getString(problem == Problem.OLD ? R.string.webview_old : R.string.webview_missing, name));
        text.setTextColor(Color.WHITE);
        text.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        text.setGravity(Gravity.CENTER);
        box.addView(text);

        Button button = new Button(activity);
        button.setText(problem == Problem.OLD ? R.string.webview_update : R.string.webview_install);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        button.setMinHeight(dp(activity, 56));
        LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        at.topMargin = dp(activity, 28);
        button.setOnClickListener(v -> openStore(activity, pkg));
        box.addView(button, at);

        activity.setContentView(box);
    }

    /** Its Play Store page: the Play Store app, else the page in a browser. */
    private static void openStore(Activity activity, String pkg) {
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg)));
        } catch (ActivityNotFoundException e) {
            try {
                activity.startActivity(
                    new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg))
                );
            } catch (ActivityNotFoundException ignored) {
                // (neither: the words say what's needed)
            }
        }
    }

    /** Its name as the device shows it (in the device's language). */
    private static String label(Context context, String pkg) {
        try {
            PackageManager pm = context.getPackageManager();
            return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (Exception e) {
            return "Android System WebView";
        }
    }

    private static int dp(Context context, int v) {
        return Math.round(v * context.getResources().getDisplayMetrics().density);
    }
}
