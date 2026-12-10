package com.roomtiles.app;

import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * A wall or desk tablet (the app's settings: Keep the screen on, Full screen):
 * the screen stays on while the app is in front, and the status and
 * navigation bars hide (a swipe from the edge shows them for a moment).
 * The page calls set() at the start, on every change and when the app comes
 * back to the front (src/main.ts).
 */
@CapacitorPlugin(name = "TabletMode")
public class TabletModePlugin extends Plugin {

    @PluginMethod
    public void set(PluginCall call) {
        boolean awake = Boolean.TRUE.equals(call.getBoolean("awake", false));
        boolean full = Boolean.TRUE.equals(call.getBoolean("full", false));
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            if (awake) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
            if (full) {
                bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                bars.hide(WindowInsetsCompat.Type.systemBars());
            } else {
                bars.show(WindowInsetsCompat.Type.systemBars());
            }
            call.resolve();
        });
    }

    /**
     * The screen's brightness while the app is in front (the idle settings:
     * Screen brightness, idle Brightness, the black "Screen off"): {level}
     * 0.0-1.0, or below 0 for the device's own setting again. No permission
     * needed - it's this window's, not the system's.
     */
    @PluginMethod
    public void brightness(PluginCall call) {
        double level = call.getDouble("level", -1.0);
        getActivity().runOnUiThread(() -> {
            Window window = getActivity().getWindow();
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.screenBrightness = level < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : (float) Math.max(0.0, Math.min(1.0, level));
            window.setAttributes(lp);
            call.resolve();
        });
    }
}
