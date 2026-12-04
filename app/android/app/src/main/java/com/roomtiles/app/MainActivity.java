package com.roomtiles.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(TabletModePlugin.class); // (the app's own: before the bridge starts)
        super.onCreate(savedInstanceState);
    }
}
