// The Room Tiles app's page: the dashboard with a Home Assistant connection
// of its own (host/ha-direct.ts), on a page with no HA around it. One page
// for the browser (browser.ts) and the phone apps (app/src/main.ts); each
// brings its platform: where the sign-in is kept, how HA's login page is
// shown, how a page of HA opens beside the app, the screen kept on / full
// screen. The page's own screens (which smart home, HA's address, signing
// in, the demo) are in the device's language - the dashboard then follows
// HA's, as everywhere.
// The first question: which smart home. HA is always a choice; another
// (Google Home on Android and iPhone, Apple Home on iPhone) is one once the
// platform brings its source (AppPlatform.homes).
// HA is found at whichever of its addresses answers - the home network's
// first (ha-direct.ts socketAtAny); away, the app keeps checking for the way
// back home.

import "../room-tiles-panel";
import { ERR_INVALID_AUTH, type Auth } from "home-assistant-js-websocket";
import { demoHass, loadDemoHome, moveTimes } from "../host/demo-hass";
import {
  addressOrder,
  connectHass,
  findHa,
  haAddresses,
  isLocal,
  savedAuth,
  signOut,
  socketAtAny,
  takesSignIn,
  type Addresses,
  type Connected,
  type TokenStore,
} from "../host/ha-direct";
import { homeKey, host, setHost, type Host, type HostMenuRow, type Sealer } from "../host/host";
import { defineIcons } from "../host/icons";
import { dropTips, offerTips } from "../tips";
import { themeCss } from "../theme";
import { LANG_NAMES, deviceLanguage, loadLanguage, setLanguage, t } from "../i18n";
import type { HomeAssistant } from "../types";
import type { SharedDataError, SharedStatus } from "../data/shared-data";

export interface AppPlatform {
  /** where one Home Assistant's sign-in is kept (`server`: its id on this
   *  device - HA_ID, the first one: where it was kept before there were several) */
  tokens(server: string): TokenStore;
  /** HA's login page for the HA at hassUrl, and back: the sign-in, kept in
   *  `tokens` (null: the user left it). A browser page goes to HA and comes
   *  back as a new page instead (returning). */
  login(hassUrl: string, tokens: TokenStore): Promise<Auth | null>;
  /** the page was opened by HA's login page coming back: that sign-in, kept in `tokens` */
  returning?(tokens: TokenStore): Promise<Auth | null>;
  /** a web address outside the app (HA's own pages) */
  openExternal(url: string): void;
  /** the demo home beside the page (its data/ and static/), if the app has one */
  demo?: string;
  /** a wall or desk tablet: the screen kept on, the phone's bars hidden (an
   *  app; a browser can't keep either) */
  screen?(mode: ScreenMode): void;
  /** the screen's brightness, 0-1 (null: the device's own again) - the idle settings */
  brightness?(level: number | null): void;
  /** a phone's Back (Android): `handler` decides; `leave` - nothing left to
   *  go back to: the app goes to the background, as any app's would */
  onBack?(handler: () => void): void;
  leave?(): void;
  /** the smart homes besides HA this platform has a source for */
  homes?: Partial<Record<OtherHome, HomeSource>>;
  /** a file for the user to keep (Host.saveFile; unset: the browser's download) */
  saveFile?(name: string, file: Blob): Promise<void>;
  /** the device's secure hardware for secrets (Host.sealer) */
  sealer?: Sealer;
}

/** The smart homes the app can work with (the first screen's choices, in this order). */
export const HOMES = {
  ha: { name: "Home Assistant", icon: "mdi:home-assistant" },
  google: { name: "Google Home", icon: "mdi:google" },
  apple: { name: "Apple Home", icon: "mdi:apple" },
} as const;
export type HomeKind = keyof typeof HOMES;
type OtherHome = Exclude<HomeKind, "ha">;

/** A smart home other than HA: the platform's plugin (Google Home APIs,
 *  HomeKit), handing the dashboard the same HA-shaped object HA does
 *  (types.ts HomeAssistant). */
export interface HomeSource {
  /** set up on this device already (the app starts straight in) */
  ready(): Promise<boolean>;
  /** its own sign-in / permission steps; false: the user left them; thrown:
   *  they failed. again: set up already - its screens again, to add a home */
  setUp(again?: boolean): Promise<boolean>;
  /** the home, kept current through change; reopen: the home changed shape
   *  (rooms or devices added, removed or moved) - open it again */
  connect(
    change: (hass: HomeAssistant) => void,
    reopen?: () => void,
    moved?: MovedQuestion,
  ): Promise<{ close(): void; sharedData?: Host["sharedData"]; sync?: HouseSync }>;
  /** the setup forgotten on this device */
  leave(): Promise<void>;
  /** the homes it lets Room Tiles open (the user's account may have several) */
  homes?(): Promise<{ id: string; name: string }[]>;
  /** the one open on this device (a homes() id; undefined: none picked here yet) */
  chosenHome?(): string | undefined;
  chooseHome?(id: string): void;
  /** one home's setup on this device deleted (its house, photos and settings
   *  here) - the Homes screen's Remove */
  forgetHome?(id: string): Promise<void>;
  /** the open home's key for this device's per-home settings (Host.homeKey) */
  homeKey?(): string;
  /** the dashboard's pictures (in the app: no HA serves them) */
  staticBase: string;
  /** its devices can take this long to answer a tap (Host.holdMs) */
  holdMs?: number;
  /** false: its entity ids are made up by the app - names only (Host.entityIds) */
  entityIds?: boolean;
  /** what it supports of Room Tiles' features (Host.features) */
  features?: Host["features"];
  /** its own terms to link (Host.policies) */
  policies?: Host["policies"];
  /** the device's own calendars for calendar tiles (Host.calendarAccess) */
  calendarAccess?: Host["calendarAccess"];
}

/** A device in another room than before (rooms by name; null: no room). */
export interface MovedRow {
  device: string;
  name: string;
  now: string | null;
  back: string;
}

/** Many devices in other rooms at once, or any after a copy was restored
 *  (HomeSource.connect): the user picks the ones to put back (none: all keep
 *  their new rooms); failed: they couldn't be put back. */
export interface MovedQuestion {
  ask(rows: MovedRow[], restored: boolean): Promise<string[]>;
  failed(): Promise<void>;
}

/** Where a home's house is kept on this device: here only, or in the user's Google Drive. */
export type SyncTarget = "device" | "drive";

/** A home's Sync setting (the app's Sync screen). */
export interface HouseSync {
  target(): SyncTarget;
  /** chosen on this device (not yet: the home's first open asks) */
  chosen(): boolean;
  status(): SharedStatus;
  /** keep the house in Drive: "ask" - Drive has this home's house already,
   *  ask which one stays ("pull": Drive's - the Sync screen always takes it;
   *  "push": this device's) and call again with the answer. Refused: SharedDataError (nothing changes). */
  useDrive(choice?: "pull" | "push"): Promise<"done" | "ask">;
  /** keep it on this device only (Drive's copy stays where it is) */
  useDevice(): void;
}

/** A home on this device (the Homes screen, the room picker's Other homes).
 *  id: Google's structure id; Home Assistant: the server's id on this device
 *  (HA_ID: the first one; others made up when they're added - haServerId). */
export interface SavedHome {
  kind: HomeKind;
  id: string;
  /** the smart home's own name for it (HA's location name, Google's home name) */
  name: string;
  /** the name the user gave it on this device (the Homes screen's Rename) */
  label?: string;
}
/** A home's name as the app shows it: the user's, else its own. */
export const shownName = (h: SavedHome): string => h.label || h.name;
/** The line under it: the home's own name when the user gave it another
 *  (both show), and where it is (a Home Assistant's address). */
export function homeLine(h: SavedHome, where?: string): string | undefined {
  return [h.label && h.label !== h.name ? h.name : "", where ?? ""].filter(Boolean).join(" · ") || undefined;
}
export const HA_ID = "ha";
/** A Home Assistant server's own copy of a key (its sign-in, its addresses):
 *  the first one's is the plain key, as before there were several. */
export const haKey = (key: string, server: string): string => (server === HA_ID ? key : `${key}@${server}`);
/** The per-home key (Host.homeKey) of a Home Assistant: none for the first
 *  (its rooms, maps... where they were before there were several). */
export const haHomeKey = (server: string): string | undefined => (server === HA_ID ? undefined : `ha:${server}`);
/** An id for a Home Assistant server joining this device: HA_ID while no
 *  home has it, else a new one. */
export function haServerId(list: SavedHome[], random = () => Math.random().toString(36).slice(2, 10)): string {
  if (!list.some((h) => h.kind === "ha" && h.id === HA_ID)) return HA_ID;
  let id: string;
  do id = random();
  while (id === HA_ID || list.some((h) => h.kind === "ha" && h.id === id));
  return id;
}
/** A Home Assistant's address as the Homes list shows it under its name (two
 *  of them can have the same name): "homeassistant.local:8123". */
export function addressLabel(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host || undefined;
  } catch {
    return url;
  }
}
/** The Home Assistant on this device that `url` is one of the addresses of. */
export function haAt(list: SavedHome[], url: string, book: (server: string) => Addresses | null): SavedHome | undefined {
  const plain = (u: string | undefined) => (u ? u.trim().replace(/\/+$/, "").toLowerCase() : "");
  const want = plain(url);
  return list.find((h) => {
    const b = h.kind === "ha" ? book(h.id) : null;
    return !!b && [b.home, b.away, b.ha?.internal, b.ha?.external, b.ha?.cloud].some((u) => plain(u) === want);
  });
}
const same = (a: { kind: string; id: string }, b: { kind: string; id: string }) => a.kind === b.kind && a.id === b.id;
/** The list with this home in it (its name brought up to date - the user's
 *  own name for it kept, unless `home` brings one; a new one last). */
export function withHome(list: SavedHome[], home: SavedHome): SavedHome[] {
  return list.some((h) => same(h, home)) ? list.map((h) => (same(h, home) ? { ...h, ...home } : h)) : [...list, home];
}
export function withoutHome(list: SavedHome[], home: { kind: string; id: string }): SavedHome[] {
  return list.filter((h) => !same(h, home));
}
/** The homes a smart home lets Room Tiles open that aren't on this device yet. */
export function newHomes(kind: HomeKind, shared: { id: string; name: string }[], list: SavedHome[]): SavedHome[] {
  return shared.filter((s) => !list.some((h) => same(h, { kind, id: s.id }))).map((s) => ({ kind, ...s }));
}

/** The first screen's choices on this platform: HA, then the ones it brings. */
export function homesOffered(platform: Pick<AppPlatform, "homes">): HomeKind[] {
  return (Object.keys(HOMES) as HomeKind[]).filter((k) => k === "ha" || platform.homes?.[k]);
}

export interface ScreenMode {
  awake: boolean;
  full: boolean;
}

const ADDRESSES = "room-tiles:ha-addresses";
const SCREEN = "room-tiles:app-screen";
/** The oldest Room Tiles in HA the app works with (older: "Update Room Tiles
 *  in Home Assistant"). Raise it when the app starts asking HA for something
 *  new. 0.1.14: photos at the sizes the screen needs (?fit=, size=tile). */
const NEEDS_ROOM_TILES = "0.1.14";
const HOME = "room-tiles:app-home"; // (the smart home chosen - another than HA: its source)
const HA_OPEN = "room-tiles:app-ha"; // (the Home Assistant open last: its server id)
const HA_SIGNING = "room-tiles:app-ha-signing"; // (the one HA's login page was opened for - a browser page comes back as a new page)
const SAVED = "room-tiles:app-homes"; // (the homes on this device: SavedHome[])
// the language: the dashboard's setting (room-tiles-panel.ts STORE_LANGUAGE, "" =
// the home's), else the one picked on the app's first screen, else the device's
const DASHBOARD_LANGUAGE = "room-tiles:language";
const PICKED_LANGUAGE = "room-tiles:app-language";
function loadText(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

/** The page's language: set, the device's, or - when Room Tiles has none of the
 *  device's languages - asked (once). */
async function chooseLanguage(languageScreen: HTMLElement, show: () => void): Promise<string> {
  const known = (code: string) => (code in LANG_NAMES ? code : "");
  const set = known(loadText(DASHBOARD_LANGUAGE)) || known(loadText(PICKED_LANGUAGE));
  if (set) return set;
  const device = deviceLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]);
  if (device) return device;
  const list = languageScreen.querySelector<HTMLElement>(".languages")!;
  const codes = ["en", ...Object.keys(LANG_NAMES).filter((c) => c !== "en")];
  const picked = await new Promise<string>((done) => {
    list.replaceChildren(
      ...codes.map((code) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "secondary";
        b.lang = code;
        b.textContent = LANG_NAMES[code];
        b.onclick = () => done(code);
        return b;
      }),
    );
    show();
  });
  try {
    localStorage.setItem(PICKED_LANGUAGE, picked);
    localStorage.setItem(DASHBOARD_LANGUAGE, picked); // (the dashboard in it too)
  } catch {
    /* private mode: for this visit only */
  }
  return picked;
}

function load<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function keep(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode: for this visit only */
  }
}

type Panel = HTMLElement & { hass?: HomeAssistant; narrow?: boolean; back?(): boolean };

/** The addresses a new HA has on its home network: HA's own port first,
 *  then the web's usual one (HA set up there) - the first that answers fills
 *  in HA's address (none: left for typing). */
export const HA_DEFAULTS = ["http://homeassistant.local:8123", "http://homeassistant.local"];

/** HA's address as typed: a scheme added when there's none, no trailing slash. */
export function cleanAddress(typed: string): string {
  const s = typed.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(s) ? s : `http://${s}`;
}

export async function startApp(platform: AppPlatform, icons: Record<string, string>): Promise<void> {
  defineIcons(icons);
  const language = await chooseLanguage(document.getElementById("app-language")!, () => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-screen]")) el.hidden = el.id !== "app-language";
  });
  await loadLanguage(language);
  setLanguage(language);
  for (const el of document.querySelectorAll<HTMLElement>("[data-t]")) el.textContent = t(el.dataset.t!);
  // (the page's own tip balloon: the theme's colors, as the dashboard's)
  document.querySelector("rt-tips")?.setAttribute("style", themeCss());

  const status = document.getElementById("app-status")!;
  const statusText = status.querySelector<HTMLElement>(".text")!;
  const retry = status.querySelector<HTMLButtonElement>(".again")!;
  const giveUp = status.querySelector<HTMLButtonElement>(".back")!;
  const form = document.getElementById("app-connect") as HTMLFormElement;
  const input = form.querySelector("input")!;
  const problem = form.querySelector<HTMLElement>(".problem")!;
  const looking = form.querySelector<HTMLElement>(".looking")!;
  const connectButton = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const choose = document.getElementById("app-choose")!;
  const demoButton = choose.querySelector<HTMLButtonElement>(".demo")!;
  const root = document.getElementById("app-root")!;
  const where = document.getElementById("app-addresses") as HTMLFormElement;
  const [homeInput, awayInput] = where.querySelectorAll("input");
  where.querySelector<HTMLButtonElement>(".cancel")!.onclick = () => show("app-root");

  // the screen kept on / full screen: this device's, from the start
  const screen: ScreenMode = { awake: false, full: false, ...load<ScreenMode>(SCREEN) };
  platform.screen?.(screen);
  const screenRows = (): HostMenuRow[] =>
    platform.screen
      ? (["awake", "full"] as const).map((k) => ({
          label: t(k === "awake" ? "app.keep_awake" : "app.full_screen"),
          on: screen[k],
          idleAfter: k === "awake",
          set(on: boolean) {
            screen[k] = on;
            keep(SCREEN, screen);
            platform.screen!(screen);
          },
        }))
      : [];
  // the idle settings on a tablet: its real brightness, and only while Keep the screen on is on
  const screenHost: Host["screen"] = platform.brightness
    ? { brightness: (level) => platform.brightness!(level), idleOk: () => screen.awake }
    : undefined;
  let panel: Panel | undefined;
  let connected: Connected | undefined;
  // the Home Assistant being signed in to / open (its server id on this device)
  let server = load<string>(HA_OPEN) ?? HA_ID;
  const book = (id: string) => load<Addresses>(haKey(ADDRESSES, id));
  let other: Awaited<ReturnType<HomeSource["connect"]>> | undefined; // (connected to another smart home)
  let stopWatching = () => {};

  // the homes on this device: each joins the list when it opens, under its own name
  const savedHomes = (): SavedHome[] => load<SavedHome[]>(SAVED) ?? [];
  let opened: SavedHome | undefined; // (the home open now)
  /** A home opening: its changes keep its name on the list up to date
   *  (HA's location name, Google's home name). id undefined: can't tell which
   *  home (the plugin's first) - not listed. */
  const opening = (kind: HomeKind, id: string | undefined) => {
    opened = id ? { kind, id, name: HOMES[kind].name } : undefined;
    let seen: string | undefined;
    return (hass: HomeAssistant) => {
      const name = hass.config?.location_name || HOMES[kind].name;
      if (!id || name === seen) return;
      seen = name;
      opened = { kind, id, name };
      keep(SAVED, withHome(savedHomes(), opened));
    };
  };
  /** the line under a home's name: its own name when the user gave it
   *  another, and a Home Assistant's address */
  const whereOf = (h: SavedHome) => homeLine(h, h.kind === "ha" ? addressLabel(book(h.id)?.home) : undefined);
  const homesRow = (): HostMenuRow => ({ icon: "mdi:home-group", label: t("app.homes"), run: () => editHomes() });

  type ScreenId = "app-status" | "app-choose" | "app-which" | "app-connect" | "app-addresses" | "app-sync" | "app-homes" | "app-moved" | "app-root";
  let current: ScreenId = "app-status";
  const show = (id: ScreenId) => {
    current = id;
    if (id !== "app-homes") dropTips("app:homes");
    for (const el of document.querySelectorAll<HTMLElement>("[data-screen]")) el.hidden = el.id !== id;
  };
  /** A word while waiting; a problem: Try again, and Back (away from it). */
  const say = (text: string, again?: () => void, back?: () => void, labels: { again?: string; back?: string } = {}) => {
    statusText.textContent = text;
    retry.hidden = !again;
    retry.onclick = again ?? null;
    retry.textContent = labels.again ?? t("app.try_again");
    giveUp.hidden = !back;
    giveUp.onclick = back ?? null;
    giveUp.textContent = labels.back ?? t("common.back");
    show("app-status");
  };
  const unmount = () => {
    stopWatching();
    connected?.close();
    connected = undefined;
    other?.close();
    other = undefined;
    panel?.remove();
    panel = undefined;
  };
  const mount = (): Panel => {
    unmount();
    panel = document.createElement("room-tiles-panel") as Panel;
    panel.narrow = window.matchMedia("(max-width: 870px)").matches;
    return panel;
  };

  /** Which smart home (the first time, after signing out, leaving the demo).
   *  adding: another home (the Homes screen's Add a home) - Cancel goes back
   *  to the one open. */
  const chooseCancel = choose.querySelector<HTMLButtonElement>(".cancel")!;
  chooseCancel.onclick = () => backToHome();
  const chooseHome = (adding = false) => {
    if (!adding) {
      unmount();
      keep(HOME, null);
    }
    choose.querySelector(".homes")!.replaceChildren(
      ...homesOffered(platform).map((kind) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "home";
        const icon = document.createElement("ha-icon");
        icon.setAttribute("icon", HOMES[kind].icon);
        const name = document.createElement("span");
        name.textContent = HOMES[kind].name; // (a name: the same in every language)
        b.append(icon, name);
        b.onclick = () => (adding ? void addHome(kind) : kind === "ha" ? newServer() : void setUpHome(kind));
        return b;
      }),
    );
    demoButton.hidden = !platform.demo || adding;
    chooseCancel.hidden = !adding;
    show("app-choose");
  };

  /** A Home Assistant new to this device: its address asked. */
  const newServer = () => {
    server = haServerId(savedHomes());
    input.value = "";
    ask();
  };
  /** HA's address (Home Assistant chosen, or its sign-in lost - `id`: which one). */
  let searches = 0;
  const ask = (why = "", id = server) => {
    unmount();
    server = id;
    problem.textContent = why;
    // (signed out: the same HA, most likely; the first time: a new HA's address on a home network)
    input.value ||= book(id)?.home ?? "";
    show("app-connect");
    const ready = () => {
      input.focus();
      input.select(); // (one tap on Connect takes it; typing replaces it)
    };
    if (input.value) return ready();
    // the first time: nothing to take or type over until the search is done
    const fields = [input, connectButton];
    fields.forEach((f) => (f.disabled = true));
    looking.hidden = false;
    const mine = ++searches; // (Back and here again meanwhile: the newer search decides)
    void findHa(HA_DEFAULTS).then((url) => {
      if (mine !== searches) return;
      fields.forEach((f) => (f.disabled = false));
      looking.hidden = true;
      input.value ||= url ?? "";
      if (!form.hidden) ready();
    });
  };
  // (other homes on this device: the choice with Cancel - back to one of them)
  form.querySelector<HTMLButtonElement>(".back")!.onclick = () => chooseHome(savedHomes().length > 0);
  form.onsubmit = (e) => {
    e.preventDefault();
    const url = cleanAddress(input.value);
    // (one of the homes here already: that one opens)
    const known = haAt(withoutHome(savedHomes(), { kind: "ha", id: server }), url, book);
    if (known) return void openSaved(known);
    const id = server;
    keep(haKey(ADDRESSES, id), { home: url }); // (a new sign-in: this HA's addresses start over)
    keep(HA_SIGNING, id);
    say(t("app.signing_in"));
    void platform
      .login(url, platform.tokens(id))
      .then((auth) => (auth ? open(auth, id) : ask("", id)))
      .catch(() => ask(t("app.not_reached"), id))
      .finally(() => keep(HA_SIGNING, null));
  };
  demoButton.onclick = () => void openDemo();

  /** The dashboard on the HA signed in to (`id`: which one), at whichever address answers. */
  const open = async (auth: Auth, id: string): Promise<void> => {
    unmount(); // (another home's page first - before the host changes under it)
    say(t("panel.connecting"));
    server = id;
    keep(HA_OPEN, id);
    keep(HOME, null); // (none: Home Assistant)
    const addresses: Addresses = book(id) ?? { home: auth.data.hassUrl };
    const ha = () => auth.data.hassUrl; // (the address answering now)
    setHost({
      ownScreen: true,
      screen: screenHost,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      needsRoomTiles: NEEDS_ROOM_TILES,
      get staticBase() {
        return `${ha()}/room_tiles_frontend`; // (the integration's pictures, as HA serves them)
      },
      openHaPage: (path) => platform.openExternal(new URL(path, ha()).href),
      homeKey: haHomeKey(id),
      menu: () => [
        ...screenRows(),
        homesRow(),
        { icon: "mdi:home-switch-outline", label: t("app.addresses"), run: () => editAddresses(addresses, id) },
        { icon: "mdi:logout", label: t("app.sign_out", { home: HOMES.ha.name }), run: () => void leave(auth, id) },
      ],
    });
    const el = mount();
    const named = opening("ha", id);
    try {
      connected = await connectHass(auth, (hass) => ((el.hass = hass), named(hass)), socketAtAny(() => addressOrder(addresses)));
      // HA's own addresses for itself (its settings may name one for away)
      haAddresses(connected.conn).then(
        (got) => ((addresses.ha = got), keep(haKey(ADDRESSES, id), addresses)),
        () => {},
      );
    } catch (e) {
      if (e === ERR_INVALID_AUTH) {
        platform.tokens(id).save(null); // (signed out in HA meanwhile)
        return ask(t("app.signed_out"), id);
      }
      return say(
        t("app.not_connected", { home: HOMES.ha.name }),
        () => void open(auth, id),
        () => void leave(auth, id),
      );
    }
    root.append(el);
    show("app-root");
    watchForHome(auth, addresses, connected);
  };

  /** Connected at an away address: back on the home network (every minute,
   *  and whenever the app comes to the front), connect there instead - the
   *  reconnect tries the home network's addresses first. */
  const watchForHome = (auth: Auth, book: Addresses, c: Connected) => {
    let checking = false;
    const check = async () => {
      if (checking || document.hidden || !c.conn.connected || isLocal(auth.data.hassUrl)) return;
      checking = true;
      try {
        for (const a of addressOrder(book))
          if (a.local && (await takesSignIn(auth, a.url))) {
            if (c === connected) c.conn.reconnect(true);
            return;
          }
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void check(), 60_000);
    const onShow = () => void check();
    document.addEventListener("visibilitychange", onShow);
    stopWatching = () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  };

  const leave = async (auth: Auth, id: string): Promise<void> => {
    unmount();
    await signOut(auth, platform.tokens(id));
    input.value = book(id)?.home ?? "";
    forgetServer(id);
    keep(SAVED, withoutHome(savedHomes(), { kind: "ha", id }));
    afterLeaving();
  };
  /** A Home Assistant's own keys off this device: its addresses, and (not the
   *  first one's - those are the plain keys) its rooms, maps... (homeKey). */
  const forgetServer = (id: string): void => {
    keep(haKey(ADDRESSES, id), null);
    if (load<string>(HA_OPEN) === id) keep(HA_OPEN, null);
    const own = haHomeKey(id);
    if (!own) return;
    try {
      for (const k of Object.keys(localStorage)) if (k.endsWith(`@${own}`)) localStorage.removeItem(k);
    } catch {
      /* private mode: nothing kept */
    }
  };

  /** Signed out of a smart home: every one of its homes off this device. */
  const signOutOf = (kind: OtherHome): void => {
    unmount();
    void platform.homes![kind]!.leave()
      .catch(() => {})
      .then(() => {
        keep(SAVED, savedHomes().filter((h) => h.kind !== kind));
        afterLeaving();
      });
  };
  /** A home gone from this device: another one opens (none: which smart home). */
  const afterLeaving = (): void => {
    opened = undefined;
    const next = savedHomes()[0];
    if (next) void openSaved(next);
    else chooseHome();
  };

  /** Another smart home: its own setup steps, then the dashboard on it.
   *  `left`: where the user goes when they leave those steps. */
  const setUpHome = async (kind: OtherHome, left: () => void = () => chooseHome()): Promise<void> => {
    let done: boolean;
    try {
      done = await platform.homes![kind]!.setUp();
    } catch {
      // (it failed - not the user leaving it: say so, with a way back)
      return say(t("app.not_connected", { home: HOMES[kind].name }), () => void setUpHome(kind), () => chooseHome());
    }
    if (!done) return left(); // (the user left the setup)
    keep(HOME, kind);
    await openHome(kind);
  };
  /** Set up here before, but its access is gone (signed out on the device, a
   *  new password): sign in again - or choose another smart home. */
  const signInAgain = (kind: OtherHome): void =>
    say(
      t("app.sign_in_again", { home: HOMES[kind].name }),
      () => void setUpHome(kind, () => signInAgain(kind)),
      () => chooseHome(),
      { again: t("app.sign_in"), back: t("app.choose_another") },
    );
  /** Which of the account's homes opens here: the one picked before, the
   *  only one, else the user picks (false: they went back instead). */
  let whichBack: (() => void) | undefined;
  const pickHome = async (source: HomeSource): Promise<boolean> => {
    const list = await source.homes!().catch(() => null);
    const chosen = source.chosenHome?.();
    if (!list?.length || list.some((h) => h.id === chosen)) return true; // (can't tell: the plugin's first)
    if (list.length === 1) return (source.chooseHome?.(list[0].id), true);
    const id = await whichOf(list);
    if (id) source.chooseHome?.(id);
    return !!id;
  };
  /** The user picks one of these homes (undefined: they went back). */
  const whichOf = (list: { id: string; name: string }[]): Promise<string | undefined> =>
    new Promise((done) => {
      which.querySelector(".homes")!.replaceChildren(
        ...list.map((h) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "home";
          const icon = document.createElement("ha-icon");
          icon.setAttribute("icon", "mdi:home-outline");
          const name = document.createElement("span");
          name.textContent = h.name;
          b.append(icon, name);
          b.onclick = () => ((whichBack = undefined), done(h.id));
          return b;
        }),
      );
      whichBack = () => ((whichBack = undefined), done(undefined));
      show("app-which");
    });
  const which = document.getElementById("app-which")!;

  /** Devices in other rooms than before (or than in a restored copy): a row
   *  each - ticked, its name, the room it's in now and the one it goes back
   *  to; Select all / Deselect all; Put back (the ticked ones) or Keep the new
   *  rooms. The ones to put back (none: keep). */
  const moved = document.getElementById("app-moved")!;
  const movedList = moved.querySelector<HTMLElement>(".rows")!;
  const movedBack = moved.querySelector<HTMLButtonElement>(".put-back")!;
  const pickMoved = (rows: MovedRow[], restored: boolean): Promise<string[]> =>
    new Promise((done) => {
      moved.querySelector(".title")!.textContent = t(restored ? "app.moved_restore" : "app.moved_question", { n: rows.length });
      const boxes = rows.map((r) => {
        const row = document.createElement("label");
        row.className = "row";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = true;
        box.value = r.device;
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = r.name;
        const where = document.createElement("small");
        where.textContent = `${r.now ?? t("common.no_area")} → ${r.back}`;
        name.append(where);
        row.append(box, name);
        return box;
      });
      movedList.replaceChildren(...boxes.map((b) => b.parentElement!));
      const count = () => (movedBack.disabled = !boxes.some((b) => b.checked));
      movedList.onchange = count;
      const all = (on: boolean) => () => (boxes.forEach((b) => (b.checked = on)), count());
      moved.querySelector<HTMLButtonElement>(".all")!.onclick = all(true);
      moved.querySelector<HTMLButtonElement>(".none")!.onclick = all(false);
      count();
      movedBack.onclick = () => done(boxes.filter((b) => b.checked).map((b) => b.value));
      moved.querySelector<HTMLButtonElement>(".keep")!.onclick = () => done([]);
      show("app-moved");
    });

  const openHome = async (kind: OtherHome): Promise<void> => {
    unmount(); // (another home's page first - before the host changes under it)
    const source = platform.homes![kind]!;
    const home = HOMES[kind].name;
    say(t("app.connecting", { home }));
    if (source.homes && !(await pickHome(source))) return chooseHome();
    if (current === "app-which") say(t("app.connecting", { home }));
    setHost({
      ownScreen: true,
      screen: screenHost,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      staticBase: source.staticBase,
      holdMs: source.holdMs,
      entityIds: source.entityIds,
      features: source.features,
      policies: source.policies,
      calendarAccess: source.calendarAccess,
      homeName: home,
      homeKey: source.homeKey?.() ?? kind,
      menu: () => [
        ...screenRows(),
        homesRow(),
        ...(other?.sync ? [{ icon: "mdi:cloud-sync-outline", label: t("app.sync"), run: () => editSync(other!.sync!) }] : []),
        {
          icon: "mdi:logout",
          label: t("app.sign_out", { home }),
          run: () => signOutOf(kind),
        },
      ],
    });
    const el = mount();
    const named = opening(kind, source.chosenHome?.());
    try {
      other = await source.connect(
        (hass) => ((el.hass = hass), named(hass)),
        () => void (unmount(), openHome(kind)),
        {
          ask: (rows, restored) =>
            pickMoved(rows, restored).then((picked) => (say(t(picked.length ? "app.moving" : "app.connecting", { home })), picked)),
          failed: () => new Promise((done) => say(t("app.moved_failed"), () => (say(t("app.connecting", { home })), done()), undefined, { again: t("common.continue") })),
        },
      );
    } catch {
      return say(
        t("app.not_connected", { home }),
        () => void openHome(kind),
        () => signOutOf(kind),
      );
    }
    // the house is where the home keeps it (before the dashboard opens it)
    if (other.sharedData) setHost({ ...host(), sharedData: other.sharedData });
    root.append(el);
    // first time here on this device: where the house is kept, before the tiles
    if (other.sync && !other.sync.chosen()) return editSync(other.sync, true);
    show("app-root");
  };

  /** A home's Sync setting: this device only, or the user's Google Drive
   *  (the dashboard stays open behind). `setup`: the home's first open on this
   *  device - nothing chosen yet: Google Drive is picked, Continue turns the
   *  pick on (This device only: tap it first). Icons
   *  (index.html's - collected from here): mdi:tablet mdi:google-drive mdi:check */
  const sync = document.getElementById("app-sync")!;
  const syncTitle = sync.querySelector<HTMLElement>(".title")!;
  const syncDone = sync.querySelector<HTMLButtonElement>(".done")!;
  let syncSetup = false;
  let syncChosen = () => true;
  const syncDevice = sync.querySelector<HTMLButtonElement>(".device")!;
  const syncDrive = sync.querySelector<HTMLButtonElement>(".drive")!;
  const syncState = sync.querySelector<HTMLElement>(".state")!;
  const syncAsk = sync.querySelector<HTMLElement>(".ask")!;
  const syncProblem = sync.querySelector<HTMLElement>(".problem")!;
  const editSync = (house: HouseSync, setup = false) => {
    syncSetup = setup;
    syncChosen = () => house.chosen();
    let pick: SyncTarget = "drive"; // (the first setup: what Continue turns on)
    syncTitle.textContent = t(setup ? "app.sync_setup_title" : "app.sync_title");
    syncDone.textContent = t(setup ? "common.continue" : "common.done");
    let found = false; // (Drive had this home's house: it was loaded)
    const busy = (on: boolean) =>
      [syncDevice, syncDrive, syncDone, ...syncAsk.querySelectorAll("button")].forEach((b) => (b.disabled = on));
    const draw = () => {
      const chosen = house.chosen();
      const target = house.target();
      const on = chosen ? target : setup ? pick : undefined;
      syncDevice.setAttribute("aria-pressed", String(on === "device"));
      syncDrive.setAttribute("aria-pressed", String(on === "drive"));
      syncDone.disabled = !chosen && !setup;
      const st = house.status();
      syncState.textContent =
        target !== "drive"
          ? ""
          : found
            ? t("app.sync_found")
          : st.why === "signed_out"
            ? t("app.sync_signed_out")
            : st.sync !== "ok"
              ? t("app.sync_offline")
              : st.lastSync
                ? t("app.sync_ok", { time: new Date(st.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })
                : "";
    };
    /** A Yes / No question over the screen; Yes runs `yes`. */
    const ask = (key: string, yes: () => void) => {
      syncAsk.querySelector(".text")!.textContent = t(key);
      syncAsk.querySelector<HTMLButtonElement>(".yes")!.onclick = () => ((syncAsk.hidden = true), yes());
      syncAsk.hidden = false;
      syncAsk.querySelector<HTMLButtonElement>(".no")!.focus();
    };
    // (Google Drive has this home's setup already: that one is loaded - never this device's over it)
    const drive = async (choice: "pull" | "push" = "pull") => {
      syncProblem.textContent = "";
      busy(true);
      try {
        // (a first setup: Drive's house, said so - this device has only the starter one)
        if (setup && (await house.useDrive()) === "ask") {
          await house.useDrive("pull");
          found = true;
        } else if (!setup) await house.useDrive(choice);
      } catch (e) {
        console.warn("Room Tiles: Google Drive wasn't turned on", (e as SharedDataError)?.code, (e as Error)?.message ?? e);
        const code = (e as SharedDataError)?.code;
        syncProblem.textContent = code === "offline" ? t("app.sync_offline") : code === "not_allowed" ? t("app.sync_not_allowed") : t("app.sync_failed");
      } finally {
        busy(false);
        draw();
      }
    };
    // (the first setup: a pick, Continue turns it on)
    const choose = (target: SyncTarget) => void ((pick = target), (syncProblem.textContent = ""), draw());
    syncDone.onclick = () => {
      if (!setup || house.chosen()) return show("app-root");
      if (pick === "device") return void (house.useDevice(), show("app-root"));
      void drive().then(() => house.chosen() && show("app-root"));
    };
    // (on already: only to sign in again)
    syncDrive.onclick = () => {
      if (setup && !house.chosen()) return choose("drive");
      if (house.target() !== "drive" || house.status().why === "signed_out") void drive();
    };
    syncDevice.onclick = () => {
      if (setup && !house.chosen()) return choose("device");
      if (!house.chosen()) return void (house.useDevice(), draw());
      if (house.target() !== "drive") return;
      ask("app.sync_leave", () => {
        house.useDevice();
        syncProblem.textContent = "";
        draw();
      });
    };
    syncAsk.querySelector<HTMLButtonElement>(".no")!.onclick = () => void (syncAsk.hidden = true);
    syncAsk.hidden = true;
    syncProblem.textContent = "";
    busy(false);
    draw();
    show("app-sync");
  };

  /** HA's addresses at home and away (the dashboard stays open behind). */
  const editAddresses = (addresses: Addresses, id: string) => {
    homeInput.value = addresses.home;
    awayInput.value = addresses.away ?? "";
    where.onsubmit = (e) => {
      e.preventDefault();
      addresses.home = cleanAddress(homeInput.value);
      addresses.away = awayInput.value.trim() ? cleanAddress(awayInput.value) : undefined;
      keep(haKey(ADDRESSES, id), addresses);
      show("app-root");
      if (connected && !connected.conn.connected) connected.conn.reconnect(true);
    };
    show("app-addresses");
  };

  /** A home on this device opened (the Homes screen). */
  const openSaved = async (h: SavedHome): Promise<void> => {
    unmount();
    if (h.kind === "ha") {
      say(t("app.connecting", { home: HOMES.ha.name }));
      const auth = await savedAuth(platform.tokens(h.id));
      input.value = "";
      return auth ? open(auth, h.id) : ask(t("app.signed_out"), h.id);
    }
    const source = platform.homes?.[h.kind];
    if (!source) return chooseHome(); // (this device can't open it)
    source.chooseHome?.(h.id);
    keep(HOME, h.kind);
    say(t("app.connecting", { home: HOMES[h.kind].name }));
    if (!(await source.ready().catch(() => false))) return signInAgain(h.kind);
    await openHome(h.kind);
  };

  /** Add a home: another Home Assistant (its address, then its sign-in), or
   *  one more of a smart home's homes - its own screens again, then the home
   *  that came with them opens. */
  const addHome = async (kind: HomeKind): Promise<void> => {
    if (kind === "ha") return newServer();
    const source = platform.homes![kind]!;
    if (!(await source.ready().catch(() => false))) return setUpHome(kind, () => chooseHome(true)); // (its first)
    let done: boolean;
    try {
      done = await source.setUp(true);
    } catch {
      return say(t("app.not_connected", { home: HOMES[kind].name }), () => void addHome(kind), () => chooseHome(true));
    }
    if (!done) return chooseHome(true);
    const fresh = newHomes(kind, (await source.homes?.().catch(() => null)) ?? [], savedHomes());
    if (!fresh.length) return editHomes(); // (one on this device already: the list, to open it)
    const id = fresh.length === 1 ? fresh[0].id : await whichOf(fresh);
    if (!id) return editHomes();
    await openSaved({ kind, id, name: "" });
  };

  /** The homes on this device: open one, add one, remove one. */
  const homesScreen = document.getElementById("app-homes")!;
  const homesAsk = homesScreen.querySelector<HTMLElement>(".ask")!;
  homesScreen.querySelector<HTMLButtonElement>(".add")!.onclick = () => chooseHome(true);
  homesScreen.querySelector<HTMLButtonElement>(".done")!.onclick = () => backToHome();
  homesAsk.querySelector<HTMLButtonElement>(".no")!.onclick = () => void (homesAsk.hidden = true);
  const editHomes = () => {
    homesAsk.hidden = true;
    nameAsk.hidden = true;
    homesScreen.querySelector(".homes")!.replaceChildren(
      ...savedHomes().map((h) => {
        const row = document.createElement("div");
        row.className = "home-row";
        const b = document.createElement("button");
        b.type = "button";
        b.className = "home";
        b.dataset.kind = h.kind;
        const isOpen = !!panel && !!opened && withoutHome([opened], h).length === 0;
        b.setAttribute("aria-pressed", String(isOpen));
        const icon = document.createElement("ha-icon");
        icon.setAttribute("icon", HOMES[h.kind].icon);
        const name = document.createElement("span");
        name.className = "name";
        name.textContent = shownName(h);
        const where = whereOf(h);
        if (where) {
          const line = document.createElement("small");
          line.textContent = where;
          name.append(line);
        }
        const check = document.createElement("ha-icon");
        check.className = "check";
        check.setAttribute("icon", "mdi:check");
        b.append(icon, name, check);
        b.onclick = () => (isOpen ? show("app-root") : void openSaved(h));
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove";
        remove.setAttribute("aria-label", t("app.remove_home", { home: h.name }));
        remove.title = t("app.remove_home", { home: h.name });
        const bin = document.createElement("ha-icon");
        bin.setAttribute("icon", "mdi:trash-can-outline");
        remove.append(bin);
        remove.onclick = () => askRemove(h);
        const rename = document.createElement("button");
        rename.type = "button";
        rename.className = "rename";
        rename.setAttribute("aria-label", t("app.rename_home", { home: shownName(h) }));
        rename.title = t("app.rename_home", { home: shownName(h) });
        const pencil = document.createElement("ha-icon");
        pencil.setAttribute("icon", "mdi:pencil-outline");
        rename.append(pencil);
        rename.onclick = () => askName(h);
        row.append(b, rename, remove);
        return row;
      }),
    );
    show("app-homes");
    offerTips("app:homes", [
      { id: "homes.rename", anchor: () => homesScreen.querySelector(".home-row button.rename") },
      { id: "homes.ha_name", anchor: () => homesScreen.querySelector('.home-row button.home[data-kind="ha"] .name') },
    ]);
  };
  /** The user's own name for a home (empty: its own name again). */
  const nameAsk = homesScreen.querySelector<HTMLFormElement>(".name-ask")!;
  const nameInput = nameAsk.querySelector("input")!;
  nameAsk.querySelector<HTMLButtonElement>(".no")!.onclick = () => void (nameAsk.hidden = true);
  const askName = (h: SavedHome) => {
    nameInput.value = shownName(h);
    nameInput.placeholder = h.name;
    nameAsk.onsubmit = (e) => {
      e.preventDefault();
      const label = nameInput.value.trim();
      const was = savedHomes().find((x) => !withoutHome([x], h).length);
      if (was) keep(SAVED, withHome(savedHomes(), { ...was, label: label && label !== was.name ? label : undefined }));
      nameAsk.hidden = true;
      editHomes();
    };
    nameAsk.hidden = false;
    nameInput.focus();
    nameInput.select();
  };
  const askRemove = (h: SavedHome) => {
    homesAsk.querySelector(".text")!.textContent = t("app.remove_home_ask", { home: shownName(h) });
    homesAsk.querySelector(".hint")!.textContent = t(h.kind === "ha" ? "app.remove_home_ha" : "app.remove_home_device");
    homesAsk.querySelector<HTMLButtonElement>(".yes")!.onclick = () => ((homesAsk.hidden = true), void removeHome(h));
    homesAsk.hidden = false;
    homesAsk.querySelector<HTMLButtonElement>(".no")!.focus();
  };
  /** One home off this device: Home Assistant signed out; another smart
   *  home's house, photos and settings here deleted (the last of its homes:
   *  its setup too - the access stays with that smart home's account). */
  const removeHome = async (h: SavedHome): Promise<void> => {
    const wasOpen = !!opened && withoutHome([opened], h).length === 0;
    if (wasOpen) unmount();
    keep(SAVED, withoutHome(savedHomes(), h));
    if (h.kind === "ha") {
      const auth = await savedAuth(platform.tokens(h.id)).catch(() => null);
      if (auth) await signOut(auth, platform.tokens(h.id)).catch(() => {});
      else platform.tokens(h.id).save(null);
      forgetServer(h.id);
    } else {
      const source = platform.homes?.[h.kind];
      await source?.forgetHome?.(h.id).catch(() => {});
      if (!savedHomes().some((x) => x.kind === h.kind)) await source?.leave().catch(() => {});
    }
    if (wasOpen) return afterLeaving();
    editHomes();
  };

  /** Back to the home open (none open now: the one opened last). */
  const backToHome = () => (panel ? show("app-root") : void openLast());

  /** The made-up home (nothing in it is saved). */
  const openDemo = async (): Promise<void> => {
    say(t("panel.connecting"));
    const base = platform.demo!;
    setHost({
      ownScreen: true,
      screen: screenHost,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      staticBase: "static", // (the themes' pictures beside the page: build-app.mjs)
      homeKey: "demo", // (its room, maps... apart from a real home's)
      menu: () => [...screenRows(), { icon: "mdi:exit-to-app", label: t("app.leave_demo"), run: () => chooseHome() }],
    });
    try {
      const data = await loadDemoHome(`${base}data/`);
      moveTimes(data.states, data.meta);
      try {
        if (data.meta.start) localStorage.setItem(homeKey("room-tiles:area"), data.meta.start); // (the demo's own first room)
      } catch {
        /* private mode etc.: the first room */
      }
      const el = mount();
      el.hass = demoHass(data, { change: (hass) => (el.hass = hass), unsaved: () => {} });
      root.append(el);
      show("app-root");
    } catch {
      chooseHome();
    }
  };

  // Back: the dashboard closes what's open; the page's own screens go back a
  // step; nothing left: the app leaves
  platform.onBack?.(() => {
    if (current === "app-root" && panel?.back?.()) return;
    if (current === "app-addresses") return show("app-root");
    if (current === "app-sync") {
      if (!syncAsk.hidden) return void (syncAsk.hidden = true);
      // (the first setup: only once a choice is made)
      return syncSetup && !syncChosen() ? undefined : show("app-root");
    }
    if (current === "app-connect") return chooseHome(savedHomes().length > 0);
    if (current === "app-which") return whichBack?.();
    if (current === "app-moved") return; // (answered first: Put back or Keep the new rooms)
    if (current === "app-homes") {
      if (!nameAsk.hidden) return void (nameAsk.hidden = true);
      return homesAsk.hidden ? backToHome() : void (homesAsk.hidden = true);
    }
    if (current === "app-choose" && !chooseCancel.hidden) return backToHome();
    if (current === "app-status" && !giveUp.hidden) return giveUp.click();
    platform.leave?.();
  });

  /** The home open last on this device (the app's start). */
  const openLast = async (): Promise<void> => {
    const chosen = load<HomeKind>(HOME);
    say(t("app.connecting", { home: (HOMES[chosen as HomeKind] ?? HOMES.ha).name }));
    const source = chosen && chosen !== "ha" ? platform.homes?.[chosen] : undefined;
    if (source) return (await source.ready().catch(() => false)) ? openHome(chosen as OtherHome) : signInAgain(chosen as OtherHome);
    // (a browser page back from HA's login page: the HA it went to)
    const signing = load<string>(HA_SIGNING);
    keep(HA_SIGNING, null);
    const back = signing ? await platform.returning?.(platform.tokens(signing)).catch(() => null) : null;
    if (back) return open(back, signing!);
    const id = load<string>(HA_OPEN) ?? savedHomes().find((h) => h.kind === "ha")?.id ?? HA_ID;
    const auth = await savedAuth(platform.tokens(id));
    if (auth) return open(auth, id);
    // (signed out of that one: another home on this device, else which smart home)
    const next = withoutHome(savedHomes(), { kind: "ha", id })[0];
    if (next) await openSaved(next);
    else chooseHome();
  };
  await openLast();
}
