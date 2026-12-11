// Home Assistant without HA's page: the dashboard's `hass` (types.ts
// HomeAssistant) from a connection of its own, for a page of its own (the
// apps). Built on HA's own library (home-assistant-js-websocket, as HA's
// frontend): the sign-in on HA's login page, the websocket (it reconnects by
// itself), the states, and HA's registries (areas, floors, devices, entities)
// kept current as they change. The dashboard gets a new `hass` on every
// change, at most once a frame.

import {
  Auth,
  callService,
  createConnection,
  createSocket,
  ERR_CANNOT_CONNECT,
  ERR_INVALID_AUTH,
  genExpires,
  getAuth,
  getUser,
  subscribeConfig,
  subscribeEntities,
  subscribeServices,
  type AuthData,
  type Connection,
  type ConnectionOptions,
  type HassConfig,
} from "home-assistant-js-websocket";
import type { HassEntity, HassEntityEntry, HomeAssistant } from "../types";

/** Where the sign-in is kept (a browser: its storage; an app: the phone's
 *  keychain). */
export interface TokenStore {
  load(): Promise<AuthData | null>;
  save(data: AuthData | null): void;
}

/** Signs in to the Home Assistant at `hassUrl` (or the one signed in to
 *  before). The first time, the page goes to HA's login page and comes back
 *  with `?auth_callback=1&code=...` - this finishes the sign-in then.
 *  Throws ERR_HASS_HOST_REQUIRED (home-assistant-js-websocket) when there's
 *  neither: the page asks for the address. */
export async function signIn(tokens: TokenStore, hassUrl?: string): Promise<Auth> {
  return getAuth({
    hassUrl,
    // (the page's own address: HA sends the browser back here)
    redirectUrl: location.href.split("?")[0],
    loadTokens: async () => (await tokens.load()) ?? undefined,
    saveTokens: (data) => tokens.save(data),
  });
}

/** A sign-in kept from before (null: none). */
export async function savedAuth(tokens: TokenStore): Promise<Auth | null> {
  const data = await tokens.load();
  return data ? new Auth(data, (d) => tokens.save(d)) : null;
}

/** The last step of HA's sign-in for an app (OAuth: HA's login page handed
 *  the app a code): the code for the sign-in itself, kept in the store. */
export async function exchangeCode(hassUrl: string, clientId: string, code: string, tokens: TokenStore): Promise<Auth> {
  const res = await fetch(`${hassUrl}/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: clientId }).toString(),
  });
  if (!res.ok) throw new Error(`sign-in refused (${res.status})`);
  const got = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  const data: AuthData = { hassUrl, clientId, expires: genExpires(got.expires_in), ...got };
  tokens.save(data);
  return new Auth(data, (d) => tokens.save(d));
}

/** Signs out: HA forgets the sign-in, and so does the store. */
export async function signOut(auth: Auth, tokens: TokenStore): Promise<void> {
  tokens.save(null);
  try {
    await auth.revoke();
  } catch {
    /* offline: the store has forgotten it anyway */
  }
}

/** A sign-in kept in the browser's storage. */
export function browserTokens(key = "room-tiles:ha-auth"): TokenStore {
  return {
    async load() {
      try {
        return JSON.parse(localStorage.getItem(key) ?? "null");
      } catch {
        return null;
      }
    },
    save(data) {
      try {
        if (data) localStorage.setItem(key, JSON.stringify(data));
        else localStorage.removeItem(key);
      } catch {
        /* private mode: signed in for this visit only */
      }
    },
  };
}

/** Where an app finds its Home Assistant: the address signed in with, an
 *  address for away from home (the user's own), and the ones HA gives itself
 *  (Settings -> System -> Network, Home Assistant Cloud: network/url). Not a
 *  secret: kept beside the page. */
export interface Addresses {
  home: string;
  away?: string;
  ha?: { internal?: string; external?: string; cloud?: string };
}

export interface Address {
  url: string;
  /** on the home network (a private address, .local, a plain name) */
  local: boolean;
}

/** An address on the home network: a private IPv4/IPv6 address, *.local,
 *  localhost, or a plain name without a dot. */
export function isLocal(url: string): boolean {
  let h: string;
  try {
    h = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return (
    /^(10|127)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\./.test(h) ||
    /^\[(f[cd]|fe80)/.test(h) ||
    h === "localhost" ||
    h.endsWith(".local") ||
    !h.includes(".")
  );
}

/** The addresses to try, each once: the home network's first (quick to
 *  answer when at home), then the ones for away. */
export function addressOrder(a: Addresses): Address[] {
  const all = [...new Set([a.home, a.ha?.internal, a.away, a.ha?.external, a.ha?.cloud].filter((u): u is string => !!u))];
  const local = all.filter(isLocal);
  return [...local.map((url) => ({ url, local: true })), ...all.filter((u) => !isLocal(u)).map((url) => ({ url, local: false }))];
}

/** HA's own addresses for itself - its internal, external and cloud ones. */
export async function haAddresses(conn: Connection): Promise<NonNullable<Addresses["ha"]>> {
  const r = await conn.sendMessagePromise<{ internal?: string | null; external?: string | null; cloud?: string | null }>({
    type: "network/url",
  } as never);
  const clean = (u?: string | null) => u?.replace(/\/+$/, "") || undefined;
  return { internal: clean(r.internal), external: clean(r.external), cloud: clean(r.cloud) };
}

/** How long an address gets to answer: one on the home network answers at
 *  once when it's there. */
export const WAIT = { local: 2000, away: 5000 };

/** A name the home network answers for itself (homeassistant.local): a phone
 *  may take seconds to find it the first time - it gets the away wait. */
function slowName(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase().endsWith(".local");
  } catch {
    return false;
  }
}

/** HA's library's socket, tried at each address in turn until one takes the
 *  sign-in: connecting, and again whenever the connection drops (left home,
 *  came back). The address that took it becomes the sign-in's
 *  (auth.data.hassUrl): its tokens, files and pictures come from there too.
 *  An address whose HA refuses the sign-in (another home's HA at the same
 *  local address) is passed over; refused everywhere that answered: signed
 *  out (ERR_INVALID_AUTH). */
export function socketAtAny(addresses: () => Address[], wait = WAIT): ConnectionOptions["createSocket"] {
  return async (options) => {
    let failed: unknown = ERR_CANNOT_CONNECT;
    for (const { url, local } of addresses()) {
      const ms = local && !slowName(url) ? wait.local : wait.away;
      options.auth!.data.hassUrl = url;
      const trying = createSocket({ ...options, setupRetry: 0, connectTimeout: ms });
      try {
        // (also a socket that opened but never answers: something else at that address)
        return await Promise.race([
          trying,
          new Promise<never>((_, no) => window.setTimeout(() => no(ERR_CANNOT_CONNECT), ms * 2)),
        ]);
      } catch (e) {
        trying.then((late) => late.close(), () => {}); // (too late: not used)
        if (e === ERR_INVALID_AUTH) failed = e;
      }
    }
    throw failed;
  };
}

/** Whether the HA at `url` takes this sign-in, a few seconds at the most (a
 *  socket of its own, closed again): the way back home from an away address. */
export async function takesSignIn(auth: Auth, url: string, ms = slowName(url) ? WAIT.away : WAIT.local): Promise<boolean> {
  if (auth.expired) await auth.refreshAccessToken().catch(() => {});
  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws${url.slice(4)}/api/websocket`);
    } catch {
      return resolve(false);
    }
    const done = (yes: boolean) => {
      window.clearTimeout(timer);
      socket.close();
      resolve(yes);
    };
    const timer = window.setTimeout(() => done(false), ms);
    socket.addEventListener("message", (e) => {
      const type = (JSON.parse(String(e.data)) as { type?: string }).type;
      if (type === "auth_required") socket.send(JSON.stringify({ type: "auth", access_token: auth.accessToken }));
      else done(type === "auth_ok");
    });
    socket.addEventListener("close", () => done(false));
    socket.addEventListener("error", () => done(false));
  });
}

/** Whether a Home Assistant answers at `url` (no sign-in needed: HA greets
 *  every new socket with "auth_required"), a few seconds at the most. */
export function isHa(url: string, ms = slowName(url) ? WAIT.away : WAIT.local): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(`ws${url.slice(4)}/api/websocket`);
    } catch {
      return resolve(false);
    }
    const done = (yes: boolean) => {
      window.clearTimeout(timer);
      socket.close();
      resolve(yes);
    };
    const timer = window.setTimeout(() => done(false), ms);
    socket.addEventListener("message", (e) => {
      try {
        done((JSON.parse(String(e.data)) as { type?: string }).type === "auth_required");
      } catch {
        done(false);
      }
    });
    socket.addEventListener("close", () => done(false));
    socket.addEventListener("error", () => done(false));
  });
}

/** The first of these addresses (in this order) a Home Assistant answers at,
 *  all tried at once - known as soon as the ones before it are; none: null. */
export function findHa(urls: string[], answers: (url: string) => Promise<boolean> = isHa): Promise<string | null> {
  return new Promise((resolve) => {
    const found: (boolean | undefined)[] = urls.map(() => undefined);
    const decide = () => {
      for (let i = 0; i < urls.length; i++) {
        if (found[i] === undefined) return; // (an earlier choice still unknown)
        if (found[i]) return resolve(urls[i]);
      }
      resolve(null);
    };
    urls.forEach((u, i) =>
      answers(u)
        .catch(() => false)
        .then((yes) => ((found[i] = yes), decide())),
    );
    if (!urls.length) resolve(null);
  });
}

// HA's entity registry, as HA's frontend gets it (config/entity_registry/list_for_display):
// short keys; entity_category as an index into entity_categories
interface DisplayEntry {
  ei: string;
  di?: string;
  ai?: string;
  ec?: number;
  hb?: boolean;
  pl?: string;
}

/** HA's display registry -> `hass.entities` as HA's frontend gives it the dashboard. */
export function displayEntities(res: { entities: DisplayEntry[]; entity_categories: Record<number, string> }): Record<string, HassEntityEntry> {
  const out: Record<string, HassEntityEntry> = {};
  for (const e of res.entities ?? [])
    out[e.ei] = {
      entity_id: e.ei,
      device_id: e.di ?? null,
      area_id: e.ai ?? null,
      hidden: !!e.hb,
      entity_category: e.ec !== undefined ? (res.entity_categories?.[e.ec] ?? null) : null,
      platform: e.pl,
    };
  return out;
}

/** A list from HA keyed by one of its fields. */
function byKey<T extends Record<string, any>>(list: T[] | null | undefined, key: string): Record<string, T> {
  return Object.fromEntries((list ?? []).map((x) => [x[key], x]));
}

/** In the background this long: on coming back, check that HA still answers */
const AWAY_CHECK_MS = 5_000;
/** HA's answer to a ping, at most (else: connect again) */
const PING_MS = 3_000;

type Registries = Pick<HomeAssistant, "entities" | "devices" | "areas" | "floors">;
const REGISTRIES: { part: keyof Registries; type: string; event: string; read: (res: any) => unknown }[] = [
  { part: "entities", type: "config/entity_registry/list_for_display", event: "entity_registry_updated", read: displayEntities },
  { part: "devices", type: "config/device_registry/list", event: "device_registry_updated", read: (r) => byKey(r, "id") },
  { part: "areas", type: "config/area_registry/list", event: "area_registry_updated", read: (r) => byKey(r, "area_id") },
  { part: "floors", type: "config/floor_registry/list", event: "floor_registry_updated", read: (r) => byKey(r, "floor_id") },
];

export interface Connected {
  /** HA's connection itself (its events: "ready", "disconnected") */
  conn: Connection;
  close(): void;
}

/** Connects to HA and hands the dashboard its `hass` - again on every change.
 *  `createSocket`: how to reach HA (socketAtAny: one of several addresses). */
export async function connectHass(
  auth: Auth,
  onChange: (hass: HomeAssistant) => void,
  createSocket?: ConnectionOptions["createSocket"],
): Promise<Connected> {
  const conn = await createConnection({ auth, ...(createSocket ? { createSocket } : {}) });
  const ask = <T>(msg: Record<string, unknown>) => conn.sendMessagePromise<T>(msg as never);

  let states: Record<string, HassEntity> = {};
  let config: HassConfig | undefined;
  let services: HomeAssistant["services"] = {};
  const reg: Registries = { entities: {}, devices: {}, areas: {}, floors: {} };
  const user = await getUser(conn).catch(() => undefined);
  // the user's own language and time settings in HA's profile (as HA's frontend keeps them)
  const profile = await ask<{ value?: { language?: string; time_format?: string; time_zone?: string } }>({
    type: "frontend/get_user_data",
    key: "language",
  }).catch(() => undefined);

  const fetchWithAuth = async (path: string, init: RequestInit = {}): Promise<Response> => {
    if (auth.expired) await auth.refreshAccessToken();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${auth.accessToken}`);
    return fetch(new URL(path, auth.data.hassUrl), { ...init, headers }); // (the address answering now)
  };

  const hassNow = (): HomeAssistant => {
    const language = profile?.value?.language || config?.language || navigator.language?.split("-")[0] || "en";
    return {
      states,
      connected: !syncing,
      ...reg,
      services,
      user: user ? { is_admin: user.is_admin } : undefined,
      language,
      locale: {
        language,
        time_format: profile?.value?.time_format ?? "language",
        time_zone: profile?.value?.time_zone ?? "local",
      },
      config: { time_zone: config?.time_zone, location_name: config?.location_name },
      callService: (domain, service, data, target, _notifyOnError, returnResponse) =>
        callService(conn, domain, service, data, target as never, returnResponse),
      connection: {
        subscribeMessage: (callback, msg, options) => conn.subscribeMessage(callback, msg as never, options),
        addEventListener: (event, fn) => conn.addEventListener(event, fn),
        removeEventListener: (event, fn) => conn.removeEventListener(event, fn),
        sendMessagePromise: (msg) => conn.sendMessagePromise(msg as never),
      },
      fetchWithAuth,
    };
  };

  // not in step with HA right now: `connected` false - from a lost
  // connection until the states come again, and after the app was away (in
  // the background: the socket may be dead without knowing it) until HA
  // answers a ping; no answer in PING_MS: connect again now
  let syncing = false;
  const setSyncing = (on: boolean) => {
    if (syncing === on) return;
    syncing = on;
    changed();
  };
  conn.addEventListener("disconnected", () => setSyncing(true));
  let hiddenAt = 0;
  const onVisible = async () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (away < AWAY_CHECK_MS || !conn.connected) return; // (a lost connection reconnects itself)
    setSyncing(true);
    const answered = await Promise.race([
      conn.ping().then(
        () => true,
        () => false,
      ),
      new Promise<boolean>((r) => window.setTimeout(() => r(false), PING_MS)),
    ]);
    if (answered) setSyncing(false);
    else conn.reconnect(true); // (in step again when the states come: subscribeEntities)
  };
  document.addEventListener("visibilitychange", onVisible);

  // one new `hass` a frame at the most (a busy home sends many states a second)
  let ready = false;
  let queued = 0;
  const changed = () => {
    if (!ready || queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      onChange(hassNow());
    });
  };

  // HA's registries: read once, again when HA says one changed (a moment later: renames come in bursts)
  const timers: Record<string, number> = {};
  const unsubs: (() => void)[] = [];
  const readRegistry = async (r: (typeof REGISTRIES)[number]) => {
    try {
      (reg as Record<string, unknown>)[r.part] = r.read(await ask({ type: r.type }));
      changed();
    } catch {
      /* not allowed for this user, or HA too old: left empty */
    }
  };
  await Promise.all(REGISTRIES.map(readRegistry));
  for (const r of REGISTRIES) {
    try {
      unsubs.push(
        await conn.subscribeEvents(() => {
          window.clearTimeout(timers[r.part]);
          timers[r.part] = window.setTimeout(() => void readRegistry(r), 500);
        }, r.event),
      );
    } catch {
      /* (not allowed: read once) */
    }
  }
  // after a reconnect (HA restarted): the registries again - they may have changed meanwhile
  conn.addEventListener("ready", () => REGISTRIES.forEach((r) => void readRegistry(r)));

  // the states, config and actions: HA's library keeps them current itself
  await new Promise<void>((resolve) => {
    unsubs.push(
      subscribeEntities(conn, (s) => {
        states = s as unknown as Record<string, HassEntity>;
        resolve();
        syncing = false; // (the states, fresh: also after a reconnect)
        changed();
      }),
    );
  });
  unsubs.push(subscribeConfig(conn, (c) => ((config = c), changed())));
  unsubs.push(subscribeServices(conn, (s) => ((services = s as HomeAssistant["services"]), changed())));

  ready = true;
  onChange(hassNow());
  return {
    conn,
    close() {
      cancelAnimationFrame(queued);
      Object.values(timers).forEach((t) => window.clearTimeout(t));
      unsubs.forEach((u) => {
        try {
          void u();
        } catch {
          /* closing anyway */
        }
      });
      document.removeEventListener("visibilitychange", onVisible);
      conn.close();
    },
  };
}
