// The Room Tiles app's page: the dashboard with a Home Assistant connection
// of its own (host/ha-direct.ts), on a page with no HA around it. One page
// for the browser (browser.ts) and the phone apps (app/src/main.ts); each
// brings its platform: where the sign-in is kept, how HA's login page is
// shown, how a page of HA opens beside the app, the screen kept on / full
// screen. The page's own screens (HA's address, signing in, the demo) are in
// the device's language - the dashboard then follows HA's, as everywhere.
// HA is found at whichever of its addresses answers - the home network's
// first (ha-direct.ts socketAtAny); away, the app keeps checking for the way
// back home.

import "../room-tiles-panel";
import { ERR_INVALID_AUTH, type Auth } from "home-assistant-js-websocket";
import { demoHass, loadDemoHome, moveTimes } from "../host/demo-hass";
import {
  addressOrder,
  connectHass,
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
import { setHost, type HostMenuRow } from "../host/host";
import { defineIcons } from "../host/icons";
import { baseLanguage, loadLanguage, setLanguage, t } from "../i18n";
import type { HomeAssistant } from "../types";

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
}

export interface ScreenMode {
  awake: boolean;
  full: boolean;
}

const ADDRESSES = "room-tiles:ha-addresses";
const SCREEN = "room-tiles:app-screen";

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

type Panel = HTMLElement & { hass?: HomeAssistant; narrow?: boolean };

/** HA's address as typed: a scheme added when there's none, no trailing slash. */
export function cleanAddress(typed: string): string {
  const s = typed.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(s) ? s : `http://${s}`;
}

export async function startApp(platform: AppPlatform, icons: Record<string, string>): Promise<void> {
  defineIcons(icons);
  // (the device's language for the page's own screens)
  await loadLanguage(baseLanguage(navigator.language));
  setLanguage(navigator.language);
  for (const el of document.querySelectorAll<HTMLElement>("[data-t]")) el.textContent = t(el.dataset.t!);

  const status = document.getElementById("app-status")!;
  const statusText = status.querySelector<HTMLElement>(".text")!;
  const retry = status.querySelector<HTMLButtonElement>("button")!;
  const form = document.getElementById("app-connect") as HTMLFormElement;
  const input = form.querySelector("input")!;
  const problem = form.querySelector<HTMLElement>(".problem")!;
  const demoButton = form.querySelector<HTMLButtonElement>(".demo")!;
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
  let stopWatching = () => {};

  const show = (id: "app-status" | "app-connect" | "app-addresses" | "app-root") => {
    for (const el of document.querySelectorAll<HTMLElement>("[data-screen]")) el.hidden = el.id !== id;
  };
  const say = (text: string, again?: () => void) => {
    statusText.textContent = text;
    retry.hidden = !again;
    retry.onclick = again ?? null;
    show("app-status");
  };
  const unmount = () => {
    stopWatching();
    connected?.close();
    connected = undefined;
    panel?.remove();
    panel = undefined;
  };
  const mount = (): Panel => {
    unmount();
    panel = document.createElement("room-tiles-panel") as Panel;
    panel.narrow = window.matchMedia("(max-width: 870px)").matches;
    return panel;
  };

  /** HA's address (the first time, or after signing out). */
  const ask = (why = "") => {
    unmount();
    problem.textContent = why;
    input.value ||= load<Addresses>(ADDRESSES)?.home ?? ""; // (signed out: the same HA, most likely)
    demoButton.hidden = !platform.demo;
    show("app-connect");
    input.focus();
  };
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
      get staticBase() {
        return `${ha()}/room_tiles_frontend`; // (the integration's pictures, as HA serves them)
      },
      openHaPage: (path) => platform.openExternal(new URL(path, ha()).href),
      menu: () => [
        ...screenRows(),
        { icon: "mdi:home-switch-outline", label: t("app.addresses"), run: () => editAddresses(book) },
        { icon: "mdi:logout", label: t("app.sign_out"), run: () => void leave(auth) },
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
      return say(t("app.not_connected"), () => void open(auth));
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
    ask();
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
      staticBase: `${base}static`,
      menu: () => [...screenRows(), { icon: "mdi:exit-to-app", label: t("app.leave_demo"), run: () => ask() }],
    });
    try {
      const data = await loadDemoHome(`${base}data/`);
      moveTimes(data.states, data.meta.made);
      try {
        if (data.meta.start) localStorage.setItem("room-tiles:area", data.meta.start); // (the demo's own first room)
      } catch {
        /* private mode etc.: the first room */
      }
      const el = mount();
      el.hass = demoHass(data, { change: (hass) => (el.hass = hass), unsaved: () => {} });
      root.append(el);
      show("app-root");
    } catch {
      ask();
    }
  };

  say(t("panel.connecting"));
  const auth = (await platform.returning?.().catch(() => null)) ?? (await savedAuth(platform.tokens));
  if (auth) await open(auth);
  else ask();
}
