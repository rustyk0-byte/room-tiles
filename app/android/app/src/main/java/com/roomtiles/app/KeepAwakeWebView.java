package com.roomtiles.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;
import java.lang.ref.WeakReference;

/**
 * The app's WebView (res/layout/capacitor_bridge_layout_main.xml puts it in
 * Capacitor's place). While a robot vacuum's room queue runs (QueueService),
 * it tells the browser engine its window is still shown: a page hidden for
 * about 5 minutes is frozen (its timers and the devices' changes wait until
 * the app is opened again), so the queue could never send the next room in
 * the background. Otherwise it behaves exactly as Capacitor's.
 */
public class KeepAwakeWebView extends CapacitorWebView {

    private static WeakReference<KeepAwakeWebView> current = new WeakReference<>(null);
    private static boolean awake;

    /** The window's real visibility, as Android last said. */
    private int window = View.VISIBLE;

    public KeepAwakeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
        current = new WeakReference<>(this);
    }

    /** On while a queue runs (QueueService): the page keeps going when the app isn't shown. */
    public static void keepAwake(boolean on) {
        new Handler(Looper.getMainLooper()).post(() -> {
            awake = on;
            KeepAwakeWebView v = current.get();
            if (v != null) v.tell();
        });
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        window = visibility;
        tell();
    }

    private void tell() {
        super.onWindowVisibilityChanged(awake ? View.VISIBLE : window);
    }
}
