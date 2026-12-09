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
import { LANG_NAMES, deviceLanguage, loadLanguage, setLanguage, t } from "../i18n";
import type { HomeAssistant } from "../types";
import type { SharedDataError, SharedStatus } from "../data/shared-data";

export interface AppPlatform {
  tokens: TokenStore;
  /** HA's login page for the HA at hassUrl, and back: the sign-in (null: the
   *  user left it). A browser page goes to HA and comes back as a new page
   *  instead (returning). */
  login(hassUrl: string): Promise<Auth | null>;
  /** the page was opened by HA's login page coming back: that sign-in */
  returning?(): Promise<Auth | null>;
  /** a web address outside the app (HA's own pages) */
  openExternal(url: string): void;
  /** the demo home beside the page (its data/ and static/), if the app has one */
  demo?: string;
  /** a wall or desk tablet: the screen kept on, the phone's bars hidden (an
   *  app; a browser can't keep either) */
  screen?(mode: ScreenMode): void;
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
  /** its own sign-in / permission steps; false: the user left them; thrown: they failed */
  setUp(): Promise<boolean>;
  /** the home, kept current through change; reopen: the home changed shape
   *  (rooms or devices added, removed or moved) - open it again */
  connect(
    change: (hass: HomeAssistant) => void,
    reopen?: () => void,
  ): Promise<{ close(): void; sharedData?: Host["sharedData"]; sync?: HouseSync }>;
  /** the setup forgotten on this device */
  leave(): Promise<void>;
  /** the homes it lets Room Tiles open (the user's account may have several) */
  homes?(): Promise<{ id: string; name: string }[]>;
  /** the one open on this device (a homes() id; undefined: none picked here yet) */
  chosenHome?(): string | undefined;
  chooseHome?(id: string): void;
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
          set(on: boolean) {
            screen[k] = on;
            keep(SCREEN, screen);
            platform.screen!(screen);
          },
        }))
      : [];
  let panel: Panel | undefined;
  let connected: Connected | undefined;
  let other: Awaited<ReturnType<HomeSource["connect"]>> | undefined; // (connected to another smart home)
  let stopWatching = () => {};

  type ScreenId = "app-status" | "app-choose" | "app-which" | "app-connect" | "app-addresses" | "app-sync" | "app-root";
  let current: ScreenId = "app-status";
  const show = (id: ScreenId) => {
    current = id;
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

  /** Which smart home (the first time, after signing out, leaving the demo). */
  const chooseHome = () => {
    unmount();
    keep(HOME, null);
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
        b.onclick = () => (kind === "ha" ? ask() : void setUpHome(kind));
        return b;
      }),
    );
    demoButton.hidden = !platform.demo;
    show("app-choose");
  };

  /** HA's address (Home Assistant chosen, or its sign-in lost). */
  let searches = 0;
  const ask = (why = "") => {
    unmount();
    problem.textContent = why;
    // (signed out: the same HA, most likely; the first time: a new HA's address on a home network)
    input.value ||= load<Addresses>(ADDRESSES)?.home ?? "";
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
  form.querySelector<HTMLButtonElement>(".back")!.onclick = () => chooseHome();
  form.onsubmit = (e) => {
    e.preventDefault();
    const url = cleanAddress(input.value);
    keep(ADDRESSES, { home: url }); // (a new sign-in: this HA's addresses start over)
    say(t("app.signing_in"));
    void platform
      .login(url)
      .then((auth) => (auth ? open(auth) : ask()))
      .catch(() => ask(t("app.not_reached")));
  };
  demoButton.onclick = () => void openDemo();

  /** The dashboard on the HA signed in to, at whichever address answers. */
  const open = async (auth: Auth): Promise<void> => {
    say(t("panel.connecting"));
    const book: Addresses = load<Addresses>(ADDRESSES) ?? { home: auth.data.hassUrl };
    const ha = () => auth.data.hassUrl; // (the address answering now)
    setHost({
      ownScreen: true,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      needsRoomTiles: NEEDS_ROOM_TILES,
      get staticBase() {
        return `${ha()}/room_tiles_frontend`; // (the integration's pictures, as HA serves them)
      },
      openHaPage: (path) => platform.openExternal(new URL(path, ha()).href),
      menu: () => [
        ...screenRows(),
        { icon: "mdi:home-switch-outline", label: t("app.addresses"), run: () => editAddresses(book) },
        { icon: "mdi:logout", label: t("app.sign_out", { home: HOMES.ha.name }), run: () => void leave(auth) },
      ],
    });
    const el = mount();
    try {
      connected = await connectHass(auth, (hass) => (el.hass = hass), socketAtAny(() => addressOrder(book)));
      // HA's own addresses for itself (its settings may name one for away)
      haAddresses(connected.conn).then(
        (got) => ((book.ha = got), keep(ADDRESSES, book)),
        () => {},
      );
    } catch (e) {
      if (e === ERR_INVALID_AUTH) {
        platform.tokens.save(null); // (signed out in HA meanwhile)
        return ask(t("app.signed_out"));
      }
      return say(
        t("app.not_connected", { home: HOMES.ha.name }),
        () => void open(auth),
        () => void leave(auth),
      );
    }
    root.append(el);
    show("app-root");
    watchForHome(auth, book, connected);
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

  const leave = async (auth: Auth): Promise<void> => {
    unmount();
    await signOut(auth, platform.tokens);
    input.value = load<Addresses>(ADDRESSES)?.home ?? "";
    keep(ADDRESSES, null);
    chooseHome();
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
    return new Promise<boolean>((done) => {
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
          b.onclick = () => (source.chooseHome?.(h.id), (whichBack = undefined), done(true));
          return b;
        }),
      );
      whichBack = () => ((whichBack = undefined), done(false));
      show("app-which");
    });
  };
  const which = document.getElementById("app-which")!;

  const openHome = async (kind: OtherHome): Promise<void> => {
    const source = platform.homes![kind]!;
    const home = HOMES[kind].name;
    say(t("app.connecting", { home }));
    if (source.homes && !(await pickHome(source))) return chooseHome();
    if (current === "app-which") say(t("app.connecting", { home }));
    setHost({
      ownScreen: true,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      staticBase: source.staticBase,
      holdMs: source.holdMs,
      entityIds: source.entityIds,
      features: source.features,
      homeName: home,
      homeKey: source.homeKey?.() ?? kind,
      menu: () => [
        ...screenRows(),
        ...(other?.sync ? [{ icon: "mdi:cloud-sync-outline", label: t("app.sync"), run: () => editSync(other!.sync!) }] : []),
        {
          icon: "mdi:logout",
          label: t("app.sign_out", { home }),
          run: () => void (unmount(), source.leave().catch(() => {}).then(chooseHome)),
        },
      ],
    });
    const el = mount();
    try {
      other = await source.connect(
        (hass) => (el.hass = hass),
        () => void (unmount(), openHome(kind)),
      );
    } catch {
      return say(
        t("app.not_connected", { home }),
        () => void openHome(kind),
        () => void (unmount(), source.leave().catch(() => {}).then(chooseHome)),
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
   *  device - nothing chosen yet; Continue once a choice is made. Icons
   *  (index.html's - collected from here): mdi:tablet mdi:google-drive mdi:check */
  const sync = document.getElementById("app-sync")!;
  const syncTitle = sync.querySelector<HTMLElement>(".title")!;
  const syncDone = sync.querySelector<HTMLButtonElement>(".done")!;
  let syncSetup = false;
  const syncDevice = sync.querySelector<HTMLButtonElement>(".device")!;
  const syncDrive = sync.querySelector<HTMLButtonElement>(".drive")!;
  const syncState = sync.querySelector<HTMLElement>(".state")!;
  const syncAsk = sync.querySelector<HTMLElement>(".ask")!;
  const syncProblem = sync.querySelector<HTMLElement>(".problem")!;
  syncDone.onclick = () => show("app-root");
  const editSync = (house: HouseSync, setup = false) => {
    syncSetup = setup;
    syncTitle.textContent = t(setup ? "app.sync_setup_title" : "app.sync_title");
    syncDone.textContent = t(setup ? "common.continue" : "common.done");
    let found = false; // (Drive had this home's house: it was loaded)
    const busy = (on: boolean) =>
      [syncDevice, syncDrive, syncDone, ...syncAsk.querySelectorAll("button")].forEach((b) => (b.disabled = on));
    const draw = () => {
      const chosen = house.chosen();
      const target = house.target();
      syncDevice.setAttribute("aria-pressed", String(chosen && target === "device"));
      syncDrive.setAttribute("aria-pressed", String(chosen && target === "drive"));
      syncDone.disabled = !chosen;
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
    // (on already: only to sign in again)
    syncDrive.onclick = () => (house.target() !== "drive" || house.status().why === "signed_out") && void drive();
    syncDevice.onclick = () => {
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
  const editAddresses = (book: Addresses) => {
    homeInput.value = book.home;
    awayInput.value = book.away ?? "";
    where.onsubmit = (e) => {
      e.preventDefault();
      book.home = cleanAddress(homeInput.value);
      book.away = awayInput.value.trim() ? cleanAddress(awayInput.value) : undefined;
      keep(ADDRESSES, book);
      show("app-root");
      if (connected && !connected.conn.connected) connected.conn.reconnect(true);
    };
    show("app-addresses");
  };

  /** The made-up home (nothing in it is saved). */
  const openDemo = async (): Promise<void> => {
    say(t("panel.connecting"));
    const base = platform.demo!;
    setHost({
      ownScreen: true,
      saveFile: platform.saveFile,
      sealer: platform.sealer,
      staticBase: "static", // (the themes' pictures beside the page: build-app.mjs)
      homeKey: "demo", // (its room, maps... apart from a real home's)
      menu: () => [...screenRows(), { icon: "mdi:exit-to-app", label: t("app.leave_demo"), run: () => chooseHome() }],
    });
    try {
      const data = await loadDemoHome(`${base}data/`);
      moveTimes(data.states, data.meta.made);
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
      return syncSetup && syncDone.disabled ? undefined : show("app-root");
    }
    if (current === "app-connect") return chooseHome();
    if (current === "app-which") return whichBack?.();
    if (current === "app-status" && !giveUp.hidden) return giveUp.click();
    platform.leave?.();
  });

  const chosen = load<HomeKind>(HOME);
  say(t("app.connecting", { home: (HOMES[chosen as HomeKind] ?? HOMES.ha).name }));
  const source = chosen && chosen !== "ha" ? platform.homes?.[chosen] : undefined;
  if (source) return (await source.ready().catch(() => false)) ? openHome(chosen as OtherHome) : signInAgain(chosen as OtherHome);
  const auth = (await platform.returning?.().catch(() => null)) ?? (await savedAuth(platform.tokens));
  if (auth) await open(auth);
  else chooseHome();
}
