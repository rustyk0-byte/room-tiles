// The app's Google home (app.ts HomeSource): Google's own permission screens,
// then the home through the app's native plugin (Android:
// app/android/.../GoogleHomePlugin.kt) as the dashboard's HA-shaped home
// (host/google-home.ts), with the house kept in a file on the device
// (data/local-shared.ts) by the integration's rules (host/google-doc.ts).

import type { HomeSource } from "./app";
import { ApplianceMemory, deviceRow, googleHass, type GoogleBridge, type UnitMemory, type GoogleCommand, type GoogleDevice, type GoogleHome } from "../host/google-home";
import { deviceIds, deviceRooms, homeVacuums, homeView, houseHome, keepIds, roomMoves, roomNames, backByRoom, syncHouse } from "../host/google-doc";
import { VacuumRunner, robotStates, runningText, vacuumCleanModes } from "../host/google-vacuum";
import { robotEntity } from "../core/house";
import { LIVE_KEY, LocalHouse, homeTag, type HouseStore } from "../data/local-shared";
import { DriveHouse, type DriveToken } from "../data/drive";
import type { HouseSync, SyncTarget } from "./app";
import type { SharedData } from "../data/shared-data";
import { toggleAreaLights } from "../core/area-lights";
import { FEEDBACK, MAX_PICKED, feedbackPreview, homeSecrets } from "../core/report";
import manifest from "../../../custom_components/room_tiles/manifest.json";
import { language, t } from "../i18n";
import { forgetPins } from "../pin-store";
import { homeKey } from "../host/host";
import { CalendarFeed, type DeviceCalendars } from "../host/device-calendars";
import type { HomeAssistant, RoomTilesDoc } from "../types";

// MIRRORED: custom_components/room_tiles/sensor.py sync_calendar (its want) - a change here must be made there too.
/** The calendars on a house's calendar tiles and the idle page's (When
 *  idle › For the whole home): their events are read. */
export function tileCalendars(doc: Partial<RoomTilesDoc> | undefined): string[] {
  const out = new Set<string>();
  const idle = doc?.settings?.idle_calendars;
  for (const c of Array.isArray(idle) ? idle : []) if (typeof c === "string" && c.startsWith("calendar.")) out.add(c);
  for (const a of Array.isArray(doc?.areas) ? doc!.areas : [])
    for (const grid of Object.values(a?.tiles ?? {}))
      for (const t of Array.isArray(grid) ? grid : [])
        if (t?.kind === "calendar" && Array.isArray(t.calendars)) for (const c of t.calendars) if (typeof c === "string" && c.startsWith("calendar.")) out.add(c);
  return [...out].sort();
}

/** The native plugin, as the page sees it (GoogleHomePlugin.kt). */
export interface GooglePlugin {
  /** this device can have a Google home (not Android Go edition: its Play services has no Home APIs) */
  available(): Promise<{ available: boolean }>;
  /** state: Google's own answer ("not_granted": never given, or taken back);
   *  an error or a timeout rejects instead */
  state(): Promise<{ granted: boolean; state?: "granted" | "not_granted" | "unavailable" }>;
  /** again: Google's screen even when a home is shared already (to share another - one per pass) */
  setUp(o?: { again?: boolean }): Promise<{ granted: boolean; problem?: string }>;
  /** the homes the user shared with the app (grants add up) */
  homes(): Promise<{ homes: { id: string; name: string }[] }>;
  /** home: which one (not given or not shared: the first) - only its rooms and devices */
  read(o?: { home?: string }): Promise<GoogleHome>;
  watch(): Promise<void>;
  stop(): Promise<void>;
  command(o: { device: string; cmd: GoogleCommand }): Promise<void>;
  /** puts devices (their ids) in one of the home's rooms (its id) */
  moveToRoom(o: { home?: string; room: string; devices: string[] }): Promise<{ moved: number }>;
  /** a robot vacuum's room queue runs (`on`): the app keeps going in the
   *  background meanwhile, a notification says so (`text`) - Android's
   *  foreground service; off: it stops */
  queueRunning?(o: { on: boolean; text?: string }): Promise<void>;
  addListener(event: "change", cb: (d: GoogleDevice) => void): Promise<{ remove(): Promise<void> }>;
  /** the home's rooms or devices were added, removed, renamed or moved */
  addListener(event: "home", cb: () => void): Promise<{ remove(): Promise<void> }>;
}

/** The plugin as the bridge google-home.ts takes (`read`: the home as read). */
function bridgeOf(plugin: GooglePlugin, read: (home: GoogleHome) => Promise<void>): GoogleBridge {
  return {
    async home() {
      const home = await plugin.read({ home: chosenHome() });
      await plugin.watch();
      await read(home);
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

/** The phone's country (its language setting's region: "en-US" -> "US"),
 *  read here and never sent. */
function region(): string {
  try {
    return new Intl.Locale(navigator.language).maximize().region ?? "";
  } catch {
    return "";
  }
}

/** Fahrenheit where the phone's region uses it. */
function fahrenheit(): boolean {
  return ["US", "LR", "MM", "BS", "BZ", "KY", "PW", "FM", "MH"].includes(region());
}

/** How often a shared house is looked at for changes made elsewhere (and on coming back to the screen). */
const SYNC_MS = 60_000;

/** The Google home open on this device (its structure id; the account may share several). */
const HOME_KEY = "room-tiles:google-home";
function chosenHome(): string | undefined {
  try {
    return localStorage.getItem(HOME_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}
function chooseHome(id: string | null): void {
  try {
    if (id) localStorage.setItem(HOME_KEY, id);
    else localStorage.removeItem(HOME_KEY);
  } catch {
    /* private mode: the first home */
  }
}

/** Where this device keeps a home's house (its own setting - each device chooses). */
const targetKey = (structure: string) => `room-tiles:sync:google:${structure}`;
function savedTarget(structure: string): SyncTarget {
  try {
    return localStorage.getItem(targetKey(structure)) === "drive" ? "drive" : "device";
  } catch {
    return "device";
  }
}
/** Every Google home's sync choice on this device forgotten. */
function forgetTargets(): void {
  try {
    const prefix = targetKey("");
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
  } catch {
    /* private mode: nothing kept */
  }
}
/** Chosen on this device (not yet: the home's first open asks). */
function targetChosen(structure: string): boolean {
  try {
    return localStorage.getItem(targetKey(structure)) !== null;
  } catch {
    return true; // (private mode: nothing kept - never asked every time)
  }
}
function saveTarget(structure: string, target: SyncTarget): void {
  try {
    localStorage.setItem(targetKey(structure), target);
  } catch {
    /* private mode: this time only */
  }
}

/** `store`: where a home's house is kept (by the home's id); `drive`: the
 *  platform's Google Drive sign-in, where it has one (the house can be kept
 *  in the user's Drive - data/drive.ts); `forget`: the Google homes' houses
 *  kept on this device deleted (files and photos) - every one, or the one
 *  with this id - true: there was one. */
export function googleSource(
  plugin: GooglePlugin,
  staticBase: string,
  store: (home: string) => HouseStore,
  drive?: DriveToken,
  forget?: (home?: string) => Promise<boolean>,
  deviceCalendars?: DeviceCalendars,
): HomeSource {
  let feed: CalendarFeed | undefined; // (the open home's: the device's calendars)
  let restored: string | undefined; // (a copy was just restored into this home: its rooms are asked about)
  return {
    staticBase,
    holdMs: 20_000, // (a cloud-linked device's first command: ~10 s)
    entityIds: false, // (made up from the names: google-home.ts entityIds)
    // (appliances: what they report now; pools, vacuums' profiles and reports need Home Assistant)
    // (robots "live": set up, rooms matched and the room queue run by the app; no NFC tags, recordings or reports)
    features: { appliances: "live", pool: "none", robots: "live", reports: "none", theme_links: "none" },
    // (Google's Home APIs policies: an app that can show Google-made devices links these)
    policies: () => [
      { label: t("menu.google_terms"), url: "https://policies.google.com/terms" },
      { label: t("menu.google_privacy"), url: "https://policies.google.com/privacy" },
    ],
    async ready() {
      const s = await plugin.state().catch(() => null); // (an error: not ready - nothing deleted)
      if (s?.state === "not_granted") {
        // Google says the user took the app's access back (or never gave it):
        // what the app kept of their Google homes goes (Google's Home APIs
        // policy) - a copy kept in their own Google Drive stays theirs
        const had = await forget?.().catch(() => true);
        forgetTargets();
        chooseHome(null);
        if (had) forgetPins("google:"); // (every Google home's locks)
      }
      return !!s?.granted;
    },
    // (an error: thrown - the app says it; again: Google's screen to share one more home)
    setUp: (again) => plugin.setUp(again ? { again } : undefined).then((s) => s.granted),
    async forgetHome(id) {
      // (its copy in the user's own Google Drive stays theirs)
      await forget?.(id).catch(() => false);
      try {
        localStorage.removeItem(targetKey(id));
        const mine = `@google:${id}`; // (its per-home settings: host.ts homeKey - the room open, maps, PINs...)
        for (const key of Object.keys(localStorage)) if (key.endsWith(mine)) localStorage.removeItem(key);
      } catch {
        /* private mode: nothing kept */
      }
      if (chosenHome() === id) chooseHome(null);
    },
    homes: () => plugin.homes().then((r) => r.homes),
    // (the device's own calendars for calendar tiles: asked for in the Tile editor)
    calendarAccess: deviceCalendars
      ? {
          granted: () => deviceCalendars.granted().catch(() => false),
          ask: () => (feed ? feed.ask() : deviceCalendars.ask().catch(() => false)),
          settings: deviceCalendars.settings && (() => deviceCalendars.settings!()),
        }
      : undefined,
    homeKey: () => `google:${chosenHome() ?? ""}`,
    chosenHome,
    chooseHome,
    async connect(change, reopen, moved) {
      // the home's shape changed: open it again once Google's updates settle (they come in bursts)
      let settle: ReturnType<typeof setTimeout> | undefined;
      let asking = false; // (the question about moved devices is up: answered first)
      const shape = plugin.addListener("home", () => {
        if (asking) return;
        clearTimeout(settle);
        settle = setTimeout(() => reopen?.(), RESHAPE_MS);
      });
      let house: LocalHouse | undefined;
      let homeId = ""; // (which home: homeTag - a copy from another one is told)
      let structure: GoogleHome["structure"] | undefined;
      let read: GoogleHome | undefined; // (the home as last read: its names for reports)
      let ticker: ReturnType<typeof setInterval> | undefined;
      // this connection's device calendars (a home opened again: a new one - this one's close never stops it)
      let mine: CalendarFeed | undefined;
      const onShow = () => document.visibilityState === "visible" && (void house?.sync(), void mine?.update());
      const driveHouse = () => new DriveHouse({ token: drive!, home: homeId, folderName: `Room Tiles - ${structure!.name}` });
      let added: string[] = [];
      let now: HomeAssistant | undefined; // (the latest states: the lights button reads them)
      let view: Partial<RoomTilesDoc> = {};
      const views = new Set<(data: Partial<RoomTilesDoc>, full: boolean) => void>();
      let ids = new Map<string, string>();
      let hass: HomeAssistant | undefined;
      let stopHass: (() => void) | undefined;
      const close = () => {
        clearTimeout(settle);
        clearInterval(ticker);
        document.removeEventListener("visibilitychange", onShow);
        void shape.then((x) => x.remove()).catch(() => {});
        unlisten?.();
        views.clear();
        stopHass?.();
        mine?.stop();
        if (feed === mine) feed = undefined;
        void plugin.stop().catch(() => {});
        // (the home closed: nothing here moves its queue on now)
        void plugin.queueRunning?.({ on: false }).catch(() => {});
      };
      let unlisten: (() => void) | undefined;
      // the appliances' memory (finished cycles), this device's, per home
      const memoryKey = () => homeKey("room-tiles:appliance-memory");
      let refresh = () => {}; // (the appliances' tiles again: googleHass's)
      let rawOf: (entity: string) => GoogleDevice | undefined = () => undefined; // (each device as Google reports it now)
      // the robot vacuums' room queues (google-vacuum.ts), kept with the house's bookkeeping
      const queues = () => ((house?.home[LIVE_KEY] ?? {}) as Record<string, unknown>);
      const robotsNow = () => (house && !house.newer ? (house.data.robots ?? []) : []);
      let runningRooms = -1;
      // (the vacuums' rooms as last seen: a change shows at once)
      const vacuumRoomsSig = () =>
        JSON.stringify(Object.keys((now ?? hass)?.states ?? {}).filter((e) => e.startsWith("vacuum.")).map((e) => [e, rawOf(e)?.traits.vacuum?.areas ?? null]));
      let roomsSig = "";
      const runner = new VacuumRunner({
        robots: robotsNow,
        vacuums: () => homeVacuums(house!.data, now ?? hass!, rawOf),
        device: (vac) => rawOf(vac),
        state: (vac) => (now ?? hass)?.states[vac],
        queues,
        update: (fn) =>
          house!.update((_doc, bag) => {
            const q = { ...((bag[LIVE_KEY] ?? {}) as Record<string, unknown>) };
            if (!fn(q)) return false;
            bag[LIVE_KEY] = q;
            return true;
          }),
        command: (device, cmd) => plugin.command({ device, cmd }),
        running: (on, rooms) => {
          if ((on ? rooms : 0) === runningRooms) return;
          runningRooms = on ? rooms : 0;
          void plugin.queueRunning?.({ on, text: on ? runningText(rooms) : undefined }).catch(() => {});
        },
      });
      const memory = new ApplianceMemory({
        load: () => {
          try {
            return JSON.parse(localStorage.getItem(memoryKey()) ?? "{}") as UnitMemory;
          } catch {
            return {};
          }
        },
        save: (m: UnitMemory) => {
          try {
            localStorage.setItem(memoryKey(), JSON.stringify(m));
          } catch {
            /* private mode: this time only */
          }
        },
      });
      try {
        const g = await googleHass(
          // (the house opens with the home: its devices' ids are kept in it)
          bridgeOf(plugin, async (home) => {
            read = home;
            structure = home.structure;
            homeId = await homeTag(home.structure.id);
            house = await LocalHouse.open(store(home.structure.id), { homeId, imported: () => ((restored = home.structure.id), reopen?.()), home: (data) => houseHome(now ?? hass!, language(), data) });
            // kept in Google Drive on this device: Drive's house first (can't be
            // reached: this device's last copy, looked at only, until it can)
            if (drive && savedTarget(home.structure.id) === "drive") await house.attach(driveHouse(), "pull", true).catch(() => {});
          }),
          {
            ids: (devices: GoogleDevice[]) => {
              const got = deviceIds(devices, house!.home);
              added = got.added;
              return (ids = got.ids);
            },
            change: (x) => {
              change((now = x));
              // a vacuum reported other rooms: its matching again (the Appliances dot, its settings)
              const sig = vacuumRoomsSig();
              if (sig !== roomsSig && house && !house.newer) {
                roomsSig = sig;
                view = homeView(house.data, x, homeId, language(), rawOf);
                for (const v of views) v(view, true);
              }
            },
            fahrenheit: fahrenheit(),
            language: navigator.language,
            // (the calendar tile's holidays)
            country: region(),
            // (the device's calendars: their tiles' events)
            calendars: () => mine?.states() ?? {},
            // (the appliances set up on the Appliances page: their tiles)
            appliances: () => (house && !house.newer ? (house.data.appliances ?? []) : []),
            memory,
            // (the robot vacuums set up: their sensors, as the integration's)
            robots: (states) => {
              const list = robotsNow();
              const made = robotStates(list, states, queues(), homeVacuums(house!.data, { ...(now ?? hass ?? ({} as HomeAssistant)), states } as HomeAssistant, rawOf), house!.data, language(), (vac) => vacuumCleanModes(rawOf(vac)?.traits.vacuum));
              return { states: made, vacuums: Object.fromEntries(list.map((r) => [robotEntity(r.id), r.vacuum])) };
            },
            onDevice: (d) => runner.onDevice(d),
            // Room Tiles' own actions on the home
            async roomTiles(type, data) {
              if (type === "area_lights") return toggleAreaLights(now ?? hass!, view.area_lights?.[String(data.area)] ?? []);
              if (type === "report_preview") return report(String(data.kind), (data.draft ?? {}) as Record<string, unknown>);
              if (type === "vacuum_queue") return runner.action(data);
              return undefined;
            },
          },
        );
        // Send feedback: built here, as HA builds it (core/report.ts) - the
        // other reports need HA (Host.features reports "none")
        const report = (kind: string, draft: Record<string, unknown>) => {
          if (!FEEDBACK.has(kind)) throw new Error(`${kind}: not in a Google home`);
          const states = (now ?? hass)?.states ?? {};
          // devices picked for a bug or a question: what Google reports of each (HA's own: report.py picked_devices)
          const picked = Array.isArray(draft.devices_picked) ? [...new Set(draft.devices_picked.map(String))].slice(0, MAX_PICKED) : [];
          if ((kind === "bug" || kind === "question") && picked.length)
            draft = { ...draft, devices: picked.map((e) => deviceRow(e, states[e], rawOf(e))).filter((r) => r) };
          const doc = house && !house.newer ? house.data : undefined;
          const secrets = homeSecrets({
            names: [
              read?.structure.name,
              ...(read?.rooms ?? []).map((r) => r.name),
              ...(read?.devices ?? []).map((d) => d.name),
              ...Object.values(states).map((s) => s.attributes.friendly_name as string | undefined),
              ...(doc?.areas ?? []).flatMap((a) => [a.name, a.short_name]),
              ...(doc?.catalog?.entries ?? []).map((e) => e.short_name),
              ...(doc?.appliances ?? []).map((a) => a.name),
            ],
            ids: [read?.structure.id ?? "", ...(read?.rooms ?? []).map((r) => r.id), ...(read?.devices ?? []).map((d) => d.id)].filter((x) => x),
            entities: Object.keys(states),
          });
          return feedbackPreview(kind, draft, secrets, { room_tiles: manifest.version, smart_home: "google_home" });
        };
        hass = g.hass;
        rawOf = g.raw;
        stopHass = g.stop;
        refresh = g.refresh;
        now ??= hass;
        const home = hass;
        // the home's view follows the house (before the dashboard hears of a change)
        unlisten = house!.listen({
          data: (doc) => {
            view = homeView(doc, now ?? home, homeId, language(), rawOf);
            for (const v of views) v(view, true);
            g.refresh(); // (an appliance set up, changed or gone: its tile)
            mine?.tilesChanged(); // (a calendar tile's calendars)
          },
        });
        // many devices in other rooms at once (a service linked again in
        // Google Home brings its devices back as new, all in one room), or
        // any after a copy was restored: asked before anything follows - the
        // ones picked go back to their rooms in Google Home, the rest stay
        const afterRestore = restored === structure!.id;
        restored = undefined;
        const moves = roomMoves(house!.home, home, ids, { any: afterRestore });
        let picked: string[] = [];
        if (moves.ask && moved) {
          asking = true;
          const roomName = (id: string) => home.areas?.[id]?.name ?? id;
          picked = await moved
            .ask(moves.moves.map((m) => ({ device: m.device, name: m.name, now: m.now && roomName(m.now), back: roomName(m.back) })), afterRestore)
            .finally(() => (asking = false));
          try {
            for (const [room, devices] of backByRoom(moves.moves, picked)) await plugin.moveToRoom({ home: structure!.id, room, devices });
          } catch (e) {
            console.warn("Room Tiles: the devices weren't put back", (e as Error)?.message ?? e);
            picked = [];
            await moved.failed();
          }
        }
        // the house in step with the home (rooms, boards, new devices) - some
        // put back: Google tells of the moves and the home opens again, the
        // house then (the ones left: their new rooms are kept now - not asked again)
        const goingBack = new Map(moves.moves.filter((m) => picked.includes(m.device)).map((m) => [m.entity, m.back]));
        await house!.update((doc, bag) => {
          const kept = keepIds(bag, ids);
          const rooms = { ...deviceRooms(home, ids), ...Object.fromEntries(goingBack) };
          const names = { ...(goingBack.size && bag.roomNames && typeof bag.roomNames === "object" ? bag.roomNames : {}), ...roomNames(home) };
          const roomsChanged = JSON.stringify(bag.rooms) !== JSON.stringify(rooms) || JSON.stringify(bag.roomNames) !== JSON.stringify(names);
          if (roomsChanged) (bag.rooms = rooms), (bag.roomNames = names);
          if (goingBack.size) return kept || roomsChanged;
          return syncHouse(doc, home, added, language(), bag) || kept || roomsChanged;
        });
        if (!house!.newer) view = homeView(house!.data, home, homeId, language(), rawOf);
        runner.start();
      } catch (e) {
        close();
        throw e;
      }
      const h = house!;
      change(hass);
      // the device's calendars: once the home is open (read sooner, they'd be
      // published before the home's first states above - and lost under them)
      if (deviceCalendars) {
        feed = mine = new CalendarFeed(deviceCalendars, () => tileCalendars(h.newer ? undefined : h.data), () => refresh());
        mine.start();
      }
      ticker = setInterval(() => void h.sync(), SYNC_MS);
      document.addEventListener("visibilitychange", onShow);
      const sync: HouseSync | undefined = drive
        ? {
            target: () => savedTarget(structure!.id),
            chosen: () => targetChosen(structure!.id),
            status: () => h.status(),
            async useDrive(choice) {
              const remote = driveHouse();
              await remote.signIn(); // (Google's screens, the first time)
              // (on already - signed in again: Drive's house, as when the home opens)
              if (!choice && savedTarget(structure!.id) === "drive") choice = "pull";
              else if (!choice && (await remote.exists())) return "ask";
              await h.attach(remote, choice ?? "pull");
              saveTarget(structure!.id, "drive");
              return "done";
            },
            useDevice() {
              h.detach();
              saveTarget(structure!.id, "device");
            },
          }
        : undefined;
      return {
        close,
        sync,
        sharedData(v): SharedData {
          views.add(v);
          if (!h.newer) v(view, true);
          const sd = h.shared();
          return {
            ...sd,
            // a tap on a finished unit: the memory's (this device's), not the house's
            edit: (name, data) =>
              name === "clear_appliance"
                ? (memory.clear(String(data.appliance), data.unit ? String(data.unit) : undefined), refresh(), Promise.resolve(undefined))
                : sd.edit(name, data),
            close: () => (views.delete(v), sd.close()),
          };
        },
      };
    },
    // (the permission stays with Google - the user takes it back in their
    // Google account; here the app only forgets it was set up)
    leave: () => (chooseHome(null), plugin.stop().catch(() => {})),
  };
}
