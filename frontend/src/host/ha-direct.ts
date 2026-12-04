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
  genExpires,
  getAuth,
  getUser,
  subscribeConfig,
  subscribeEntities,
  subscribeServices,
  type AuthData,
  type Connection,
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

/** Connects to HA and hands the dashboard its `hass` - again on every change. */
export async function connectHass(auth: Auth, onChange: (hass: HomeAssistant) => void): Promise<Connected> {
  const conn = await createConnection({ auth });
  const ask = <T>(msg: Record<string, unknown>) => conn.sendMessagePromise<T>(msg as never);
  const base = auth.data.hassUrl;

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
    return fetch(new URL(path, base), { ...init, headers });
  };

  const hassNow = (): HomeAssistant => {
    const language = profile?.value?.language || config?.language || navigator.language?.split("-")[0] || "en";
    return {
      states,
      ...reg,
      services,
      user: user ? { is_admin: user.is_admin } : undefined,
      language,
      locale: {
        language,
        time_format: profile?.value?.time_format ?? "language",
        time_zone: profile?.value?.time_zone ?? "local",
      },
      config: { time_zone: config?.time_zone },
      callService: (domain, service, data, target, _notifyOnError, returnResponse) =>
        callService(conn, domain, service, data, target as never, returnResponse),
      connection: {
        subscribeMessage: (callback, msg) => conn.subscribeMessage(callback, msg as never),
        sendMessagePromise: (msg) => conn.sendMessagePromise(msg as never),
      },
      fetchWithAuth,
    };
  };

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
      conn.close();
    },
  };
}
