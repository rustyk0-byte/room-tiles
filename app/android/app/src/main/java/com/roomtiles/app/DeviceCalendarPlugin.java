package com.roomtiles.app;

import android.Manifest;
import android.content.ContentUris;
import android.content.Intent;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.CalendarContract;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The device's own calendars for calendar tiles in Google homes
 * (frontend/src/host/device-calendars.ts): every account the device syncs
 * (Google, Samsung, Outlook...) keeps its calendars in Android's calendar
 * store - read here, with the user's permission, asked for only from the
 * Tile editor. Read only: nothing is written, nothing leaves the device.
 */
@CapacitorPlugin(
    name = "DeviceCalendar",
    permissions = { @Permission(alias = "calendar", strings = { Manifest.permission.READ_CALENDAR }) }
)
public class DeviceCalendarPlugin extends Plugin {

    private static final int MAX_EVENTS = 2000; // (a few busy calendars' 10 days)
    private final ExecutorService reader = Executors.newSingleThreadExecutor();
    private ContentObserver observer;

    private boolean allowed() {
        return getPermissionState("calendar") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void granted(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", allowed());
        call.resolve(r);
    }

    /** The system's question (already allowed: answered at once). */
    @PluginMethod
    public void ask(PluginCall call) {
        if (allowed()) granted(call);
        else requestPermissionForAlias("calendar", call, "asked");
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        granted(call);
    }

    /** The app's page in the device's settings (the user said no twice: Android doesn't ask again). */
    @PluginMethod
    public void settings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** {calendars: [{id, name, internal, account, accountType, visible}]} (no calendar store on the device: none) */
    @PluginMethod
    public void calendars(PluginCall call) {
        if (!allowed()) {
            call.reject("not allowed");
            return;
        }
        reader.execute(() -> {
            JSArray list = new JSArray();
            String[] cols = {
                CalendarContract.Calendars._ID,
                CalendarContract.Calendars.CALENDAR_DISPLAY_NAME,
                CalendarContract.Calendars.ACCOUNT_NAME,
                CalendarContract.Calendars.ACCOUNT_TYPE,
                CalendarContract.Calendars.VISIBLE,
                CalendarContract.Calendars.NAME,
            };
            try (Cursor c = getContext().getContentResolver().query(CalendarContract.Calendars.CONTENT_URI, cols, null, null, null)) {
                while (c != null && c.moveToNext()) {
                    JSObject o = new JSObject();
                    o.put("id", String.valueOf(c.getLong(0)));
                    o.put("name", c.isNull(1) ? "" : c.getString(1));
                    o.put("account", c.isNull(2) ? "" : c.getString(2));
                    o.put("accountType", c.isNull(3) ? "" : c.getString(3));
                    o.put("visible", c.isNull(4) || c.getInt(4) != 0);
                    o.put("internal", c.isNull(5) ? "" : c.getString(5));
                    list.put(o);
                }
            } catch (RuntimeException e) {
                call.reject("the calendars couldn't be read", e);
                return;
            }
            JSObject r = new JSObject();
            r.put("calendars", list);
            call.resolve(r);
        });
    }

    /** {ids: [calendar id], from, to (ms)} -> {events: [{calendar, begin, end, allDay, title}]}:
     *  each time an event happens (repeating ones one by one), cancelled ones left out. */
    @PluginMethod
    public void events(PluginCall call) {
        if (!allowed()) {
            call.reject("not allowed");
            return;
        }
        JSArray idsIn = call.getArray("ids", new JSArray());
        long from = call.getLong("from", 0L);
        long to = call.getLong("to", 0L);
        reader.execute(() -> {
            List<String> ids = new ArrayList<>();
            try {
                for (int i = 0; i < idsIn.length(); i++) ids.add(String.valueOf(Long.parseLong(idsIn.getString(i))));
            } catch (Exception e) {
                call.reject("bad calendar ids");
                return;
            }
            JSArray list = new JSArray();
            if (!ids.isEmpty() && to > from) {
                Uri.Builder uri = CalendarContract.Instances.CONTENT_URI.buildUpon();
                ContentUris.appendId(uri, from);
                ContentUris.appendId(uri, to);
                String[] cols = {
                    CalendarContract.Instances.CALENDAR_ID,
                    CalendarContract.Instances.BEGIN,
                    CalendarContract.Instances.END,
                    CalendarContract.Instances.ALL_DAY,
                    CalendarContract.Instances.TITLE,
                };
                StringBuilder where = new StringBuilder(CalendarContract.Instances.CALENDAR_ID + " IN (");
                for (int i = 0; i < ids.size(); i++) where.append(i == 0 ? "?" : ",?");
                where.append(") AND (" + CalendarContract.Instances.STATUS + " IS NULL OR " + CalendarContract.Instances.STATUS + " != " + CalendarContract.Events.STATUS_CANCELED + ")");
                try (Cursor c = getContext().getContentResolver().query(uri.build(), cols, where.toString(), ids.toArray(new String[0]), CalendarContract.Instances.BEGIN + " ASC")) {
                    while (c != null && c.moveToNext() && list.length() < MAX_EVENTS) {
                        JSObject o = new JSObject();
                        o.put("calendar", String.valueOf(c.getLong(0)));
                        if (c.isNull(1)) continue;
                        o.put("begin", c.getLong(1));
                        o.put("end", c.isNull(2) ? c.getLong(1) : c.getLong(2));
                        o.put("allDay", c.getInt(3) != 0);
                        o.put("title", c.isNull(4) ? "" : c.getString(4));
                        list.put(o);
                    }
                } catch (RuntimeException e) {
                    call.reject("the events couldn't be read", e);
                    return;
                }
            }
            JSObject r = new JSObject();
            r.put("events", list);
            call.resolve(r);
        });
    }

    /** From now on a "change" event whenever the device's calendars change (an event added, a sync). */
    @PluginMethod
    public void watch(PluginCall call) {
        if (!allowed()) {
            call.reject("not allowed");
            return;
        }
        if (observer == null) {
            observer = new ContentObserver(new Handler(Looper.getMainLooper())) {
                @Override
                public void onChange(boolean selfChange) {
                    notifyListeners("change", new JSObject());
                }
            };
            try {
                getContext().getContentResolver().registerContentObserver(CalendarContract.CONTENT_URI, true, observer);
            } catch (RuntimeException e) {
                // (no calendar store on this device: no change signal - the page reads now and then)
                observer = null;
            }
        }
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (observer != null) getContext().getContentResolver().unregisterContentObserver(observer);
        observer = null;
        reader.shutdown();
    }
}
