// The Room Tiles app (iPhone, iPad, Android): the app's page
// (frontend/src/app/app.ts) with the phone's platform -
// - the sign-in kept in the phone's secure storage (iOS Keychain / Android Keystore),
// - HA's login page in a secure browser tab (Custom Tabs / Safari), which
//   hands the sign-in back through the app's own link (APP_LINK below; HA
//   checks it against the client page CLIENT_ID - tools/site/app/index.html),
// - HA's own pages opening in that browser tab too,
// - a wall or desk tablet: the screen kept on, the bars hidden (the app's own
//   plugin: android/.../TabletModePlugin.java).
// Home Assistant's other addresses (its API, pictures) are fetched natively
// (capacitor.config.json CapacitorHttp): an app page isn't HA's web address.

import { SecureStorage } from "@aparajita/capacitor-secure-storage";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { haKey, startApp, type ScreenMode } from "../../frontend/src/app/app";
import { googleSource, type GooglePlugin } from "../../frontend/src/app/google-source";
import type { DeviceCalendar as DeviceCalendarRow, DeviceCalendars, DeviceEvent } from "../../frontend/src/host/device-calendars";
import { exchangeCode, type TokenStore } from "../../frontend/src/host/ha-direct";
import { fileStore, type MiniFs } from "../../frontend/src/data/local-shared";
import type { PhotoFiles } from "../../frontend/src/data/local-photos";
import { APP_LINK, CLIENT_ID } from "./ids";

declare const APP_ICONS: Record<string, string>; // "mdi:close" -> its SVG path
declare const APP_DEMO: string; // the demo beside the page ("": none - build-app.mjs --demo)

const TabletMode = registerPlugin<{ set(mode: ScreenMode): Promise<void>; brightness(o: { level: number }): Promise<void> }>("TabletMode");
// a Google home (Android: the Google Home APIs - android/.../GoogleHomePlugin.kt)
const GoogleHome = registerPlugin<GooglePlugin>("GoogleHome");
let screen: ScreenMode | undefined;
// (back in front - after HA's login tab, another app: Android may have shown the bars again)
void App.addListener("resume", () => void (screen && TabletMode.set(screen).catch(() => {})));

/** One Home Assistant's sign-in, in the phone's keychain (the first one's: the plain key). */
const tokens = (server: string): TokenStore => {
  const key = haKey("ha-auth", server);
  return {
    load: async () => ((await SecureStorage.get(key).catch(() => null)) as never) ?? null,
    save: (data) => void (data ? SecureStorage.set(key, data as never) : SecureStorage.remove(key)).catch(() => {}),
  };
};

/** HA's login page in the browser tab; back through the app's link with a code. */
function login(hassUrl: string, tokens: TokenStore): Promise<Awaited<ReturnType<typeof exchangeCode>> | null> {
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return new Promise((resolve) => {
    let done = false;
    let back = false; // (the link came: the tab closing next isn't the user leaving)
    const handles: { remove(): Promise<void> }[] = [];
    const finish = (auth: Awaited<ReturnType<typeof exchangeCode>> | null) => {
      if (done) return;
      done = true;
      handles.forEach((h) => void h.remove());
      resolve(auth);
    };
    void (async () => {
      handles.push(
        await App.addListener("appUrlOpen", ({ url }) => {
          if (!url.startsWith(APP_LINK)) return;
          back = true;
          void Browser.close().catch(() => {});
          const q = new URL(url).searchParams;
          const code = q.get("code");
          if (q.get("state") !== state || !code) return finish(null);
          exchangeCode(hassUrl, CLIENT_ID, code, tokens).then(finish, () => finish(null));
        }),
        // the tab closed by the user (a moment's wait: the link may be on its way)
        await Browser.addListener("browserFinished", () => window.setTimeout(() => back || finish(null), 1500)),
      );
      const q = new URLSearchParams({ response_type: "code", client_id: CLIENT_ID, redirect_uri: APP_LINK, state });
      await Browser.open({ url: `${hassUrl}/auth/authorize?${q}` }).catch(() => finish(null));
    })();
  });
}

// The houses of the smart homes the app keeps itself (a Google home): a file
// each in the app's private folder
const FILES: MiniFs = {
  async read(path) {
    try {
      return String((await Filesystem.readFile({ path, directory: Directory.Data, encoding: Encoding.UTF8 })).data);
    } catch {
      // (none yet - or unreadable: the house starts empty, the file kept)
      const there = await Filesystem.stat({ path, directory: Directory.Data }).then(() => true, () => false);
      if (there) throw new Error(`can't read ${path}`);
      return null;
    }
  },
  write: (path, data) => Filesystem.writeFile({ path, data, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true }).then(() => {}),
  rename: (from, to) => Filesystem.rename({ from, to, directory: Directory.Data, toDirectory: Directory.Data }),
  remove: (path) => Filesystem.deleteFile({ path, directory: Directory.Data }),
};
/** A home's file name from its id (any characters: only safe ones kept, the rest as hex). */
const houseFile = (kind: string, id: string) =>
  `houses/${kind}-${[...id].map((c) => (/[A-Za-z0-9_-]/.test(c) ? c : `.${c.codePointAt(0)!.toString(16)}.`)).join("")}.json`;

/** Google Drive's sign-in (GoogleDrivePlugin.java: the narrow drive.file permission). */
const GoogleDrive = registerPlugin<{ token(o: { interactive: boolean }): Promise<{ token: string }> }>("GoogleDrive");
const driveToken = (interactive: boolean) => GoogleDrive.token({ interactive }).then((r) => r.token);

/** Secrets sealed by the phone's secure hardware (SecretBoxPlugin.java: Android Keystore). */
const SecretBox = registerPlugin<{
  seal(o: { text: string }): Promise<{ sealed: string }>;
  open(o: { sealed: string }): Promise<{ text: string }>;
}>("SecretBox");
const sealer = {
  seal: (text: string) => SecretBox.seal({ text }).then((r) => r.sealed),
  open: (sealed: string) => SecretBox.open({ sealed }).then((r) => r.text),
};

/** The device's own calendars (DeviceCalendarPlugin.java), for calendar tiles in Google homes. */
const DeviceCalendar = registerPlugin<{
  granted(): Promise<{ granted: boolean }>;
  ask(): Promise<{ granted: boolean }>;
  settings(): Promise<void>;
  calendars(): Promise<{ calendars: DeviceCalendarRow[] }>;
  events(o: { ids: string[]; from: number; to: number }): Promise<{ events: DeviceEvent[] }>;
  watch(): Promise<void>;
  addListener(event: "change", cb: () => void): Promise<PluginListenerHandle>;
}>("DeviceCalendar");
const deviceCalendars: DeviceCalendars = {
  granted: () => DeviceCalendar.granted().then((r) => r.granted),
  ask: () => DeviceCalendar.ask().then((r) => r.granted),
  settings: () => DeviceCalendar.settings(),
  calendars: () => DeviceCalendar.calendars().then((r) => r.calendars),
  events: (ids, from, to) => DeviceCalendar.events({ ids, from, to }).then((r) => r.events),
  onChange(cb) {
    const handle = DeviceCalendar.addListener("change", cb);
    void DeviceCalendar.watch().catch(() => {});
    return () => void handle.then((h) => h.remove()).catch(() => {});
  },
};

/** A file's bytes as Filesystem.writeFile takes them. */
const base64 = (data: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(data);
  });

/** A file for the user to keep (Back up and restore's copy): the phone's
 *  Share sheet - Save to Files / Drive, or send it. Made in the app's cache;
 *  the one before goes then (the app it went to may still be reading it). */
async function saveFile(name: string, file: Blob): Promise<void> {
  const dir = { path: "share", directory: Directory.Cache };
  await Filesystem.rmdir({ ...dir, recursive: true }).catch(() => {});
  const { uri } = await Filesystem.writeFile({ path: `share/${name}`, directory: Directory.Cache, data: await base64(file), recursive: true });
  try {
    await Share.share({ title: name, files: [uri] });
  } catch (e) {
    if (!/cancel/i.test(String((e as Error)?.message ?? e))) throw e; // (the user closed the sheet)
  }
}

/** A house's photos' pictures: a folder beside its file. Shown (and read
 *  back) from the file itself - the WebView serves the app's files. */
function photoFolder(dir: string): PhotoFiles {
  const at = (name: string) => ({ path: `${dir}/${name}`, directory: Directory.Data });
  const url = async (name: string) => Capacitor.convertFileSrc((await Filesystem.getUri(at(name))).uri);
  return {
    url,
    async read(name) {
      try {
        const res = await fetch(await url(name));
        return res.ok ? await res.blob() : null;
      } catch {
        return null;
      }
    },
    async write(name, data) {
      await Filesystem.writeFile({ ...at(name), data: await base64(data), recursive: true });
    },
    remove: (name) => Filesystem.deleteFile(at(name)).catch(() => {}),
    list: () => Filesystem.readdir({ path: dir, directory: Directory.Data }).then((r) => r.files.filter((f) => f.type === "file").map((f) => f.name), () => []),
  };
}
/** Every house of this kind deleted, its photos too (Google took the app's
 *  access back) - or only one home's (Remove on the Homes screen). true: there was one. */
async function forgetHouses(kind: string, id?: string): Promise<boolean> {
  const { files } = await Filesystem.readdir({ path: "houses", directory: Directory.Data }).catch(() => ({ files: [] }));
  const one = id === undefined ? undefined : houseFile(kind, id).replace(/^houses\//, "").replace(/\.json$/, "");
  const ours = files.filter((f) => (one ? f.name.startsWith(`${one}.json`) || f.name === `${one}.photos` : f.name.startsWith(`${kind}-`)));
  for (const f of ours) {
    const at = { path: `houses/${f.name}`, directory: Directory.Data };
    await (f.type === "directory" ? Filesystem.rmdir({ ...at, recursive: true }) : Filesystem.deleteFile(at)).catch(() => {});
  }
  return ours.length > 0;
}
const houseStore = (kind: string, id: string) => {
  const file = houseFile(kind, id);
  return fileStore(FILES, file, photoFolder(file.replace(/\.json$/, ".photos")));
};

// Google Home only where it works: a build made with Google's SDK (it has
// the plugin - app/android/app/build.gradle), on a device whose Google Play
// services has the Home APIs (not Android Go edition)
const google = async () =>
  Capacitor.isPluginAvailable("GoogleHome") && (await GoogleHome.available().catch(() => ({ available: false }))).available;

void google().then((hasGoogle) => startApp(
  {
    tokens,
    login,
    openExternal: (url) => void Browser.open({ url }),
    onBack: (handler) => void App.addListener("backButton", handler),
    leave: () => void App.minimizeApp(),
    demo: APP_DEMO || undefined,
    saveFile,
    sealer: Capacitor.isPluginAvailable("SecretBox") ? sealer : undefined, // (iOS: not yet - the browser's)
    homes: hasGoogle ? { google: googleSource(
            GoogleHome,
            "static",
            (id) => houseStore("google", id),
            driveToken,
            (id) => forgetHouses("google", id),
            Capacitor.isPluginAvailable("DeviceCalendar") ? deviceCalendars : undefined, // (iOS: not yet)
          ) } : undefined,
    screen(mode) {
      screen = { ...mode };
      void TabletMode.set(screen).catch(() => {}); // (iOS: not yet)
    },
    brightness: (level) => void TabletMode.brightness({ level: level ?? -1 }).catch(() => {}),
  },
  APP_ICONS,
));
