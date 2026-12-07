// The app's Google home (app.ts HomeSource): Google's own permission screens,
// then the home through the app's native plugin (Android:
// app/android/.../GoogleHomePlugin.kt) as the dashboard's HA-shaped home
// (host/google-home.ts), with the boards made in the app (host/google-doc.ts).

import type { HomeSource } from "./app";
import { googleHass, type GoogleBridge, type GoogleCommand, type GoogleDevice, type GoogleHome } from "../host/google-home";
import { starterFeed } from "../host/google-doc";
import type { FeedMessage } from "../types";

/** The native plugin, as the page sees it (GoogleHomePlugin.kt). */
export interface GooglePlugin {
  /** this device can have a Google home (not Android Go edition: its Play services has no Home APIs) */
  available(): Promise<{ available: boolean }>;
  state(): Promise<{ granted: boolean }>;
  setUp(): Promise<{ granted: boolean; problem?: string }>;
  read(): Promise<GoogleHome>;
  watch(): Promise<void>;
  stop(): Promise<void>;
  command(o: { device: string; cmd: GoogleCommand }): Promise<void>;
  addListener(event: "change", cb: (d: GoogleDevice) => void): Promise<{ remove(): Promise<void> }>;
  /** the home's rooms or devices were added, removed, renamed or moved */
  addListener(event: "home", cb: () => void): Promise<{ remove(): Promise<void> }>;
}

/** The plugin as the bridge google-home.ts takes. */
function bridgeOf(plugin: GooglePlugin): GoogleBridge {
  return {
    async home() {
      const home = await plugin.read();
      await plugin.watch();
      return home;
    },
    onChange(cb) {
      const handle = plugin.addListener("change", cb);
      return () => void handle.then((h) => h.remove()).catch(() => {});
    },
    command: (device, cmd) => plugin.command({ device, cmd }),
  };
}

/** Google's list updates come in bursts: wait this long after the last one. */
const RESHAPE_MS = 2000;

/** Fahrenheit where the phone's region uses it. */
function fahrenheit(): boolean {
  const region = new Intl.Locale(navigator.language).maximize().region ?? "";
  return ["US", "LR", "MM", "BS", "BZ", "KY", "PW", "FM", "MH"].includes(region);
}

export function googleSource(plugin: GooglePlugin, staticBase: string): HomeSource {
  return {
    staticBase,
    holdMs: 20_000, // (a cloud-linked device's first command: ~10 s)
    ready: () => plugin.state().then((s) => s.granted, () => false),
    setUp: () => plugin.setUp().then((s) => s.granted), // (an error: thrown - the app says it)
    async connect(change, reopen) {
      // the home's shape changed: open it again once Google's updates settle (they come in bursts)
      let settle: ReturnType<typeof setTimeout> | undefined;
      const shape = plugin.addListener("home", () => {
        clearTimeout(settle);
        settle = setTimeout(() => reopen?.(), RESHAPE_MS);
      });
      let feed: FeedMessage | undefined;
      const { hass, stop } = await googleHass(bridgeOf(plugin), {
        feed: () => feed!,
        change,
        fahrenheit: fahrenheit(),
        language: navigator.language.split("-")[0],
      });
      feed = starterFeed(hass);
      change(hass);
      return {
        close() {
          clearTimeout(settle);
          void shape.then((h) => h.remove()).catch(() => {});
          stop();
          void plugin.stop().catch(() => {});
        },
      };
    },
    // (the permission stays with Google - the user takes it back in their
    // Google account; here the app only forgets it was set up)
    leave: () => plugin.stop().catch(() => {}),
  };
}
