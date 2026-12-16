package com.roomtiles.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {

    /** The WebView's problem when the app's page couldn't start (WebViewCheck), else NONE. */
    private WebViewCheck.Problem webViewProblem = WebViewCheck.Problem.NONE;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TabletModePlugin.class); // (the app's own: before the bridge starts)
        registerPlugin(GoogleDrivePlugin.class);
        registerPlugin(SecretBoxPlugin.class);
        registerPlugin(DeviceCalendarPlugin.class);
        Class<? extends Plugin> google = googleHome();
        if (google != null) registerPlugin(google);
        super.onCreate(savedInstanceState);
        // (Google's permission screen: registered before the activity starts)
        if (google != null) {
            try {
                google.getMethod("register", androidx.activity.ComponentActivity.class).invoke(null, this);
            } catch (ReflectiveOperationException ignored) {
            }
        }
        // (no WebView at all: Capacitor stops before load() - its own English
        // screen; ours instead)
        if (getBridge() == null && webViewProblem == WebViewCheck.Problem.NONE) {
            webViewProblem = WebViewCheck.Problem.MISSING;
            WebViewCheck.show(this, webViewProblem);
        }
    }

    /** The Google Home plugin - only in a build made with Google's SDK (app/build.gradle homeApis). */
    @SuppressWarnings("unchecked")
    private static Class<? extends Plugin> googleHome() {
        try {
            return (Class<? extends Plugin>) Class.forName("com.roomtiles.app.GoogleHomePlugin");
        } catch (ClassNotFoundException e) {
            return null;
        }
    }

    @Override
    protected void load() {
        webViewProblem = WebViewCheck.check(this);
        if (webViewProblem != WebViewCheck.Problem.NONE) {
            WebViewCheck.show(this, webViewProblem);
            return;
        }
        super.load();
    }

    @Override
    public void onResume() {
        super.onResume();
        // back from the Play Store with it fixed: the app starts
        if (webViewProblem != WebViewCheck.Problem.NONE && WebViewCheck.check(this) == WebViewCheck.Problem.NONE) {
            webViewProblem = WebViewCheck.Problem.NONE;
            recreate();
        }
    }
}
