// The shared data kept by the Home Assistant integration (implementation 1 of
// shared-data.ts SharedData): its feed (room_tiles/subscribe) and its actions
// (callService "room_tiles"). The integration applies every edit itself, with
// its own checks - this only passes them on.

import { feature, featureDoc, haTooOld } from "../host/host";
import { PHOTO_UPLOAD_URL, photoUrl as loadPhoto } from "../photos";

// transfer.py's download / upload (Back up and restore)
const EXPORT_URL = "/api/room_tiles/export";
const IMPORT_URL = "/api/room_tiles/import";
import { PAYLOAD_SCHEMA, type FeedMessage, type HomeAssistant, type RoomTilesDoc } from "../types";
import {
  EDITS,
  isEdit,
  isQuery,
  homePart,
  sharedPart,
  SharedDataError,
  type PhotoPicture,
  type SharedData,
  type SharedDoc,
  type SharedListener,
  type SharedStatus,
  type ViewOnlyReason,
} from "./shared-data";

/** The edits whose action answers (services.py: SupportsResponse OPTIONAL /
 *  ONLY - asking an action that never answers for its answer is an error in
 *  HA). MIRRORED: custom_components/room_tiles/services.py async_register_services
 *  - a change there must be made here too (shared-data.test.ts checks it). */
export const ANSWERS: ReadonlySet<string> = new Set<string>([
  "add_marker",
  "reset_short_names",
  "accept_short_names",
  "catalog_add",
  "add_map",
  "regenerate_maps",
  "backup_map",
  "restore_map_backup",
  "set_appliance",
  "split_appliance",
  "set_pool",
  "set_robot",
  "map_backups",
]);

/** Subscribing again: after a reload of the integration (it is still starting
 *  then), and after a failed try - 5 s, doubling, at most a minute (as the
 *  panel's own feed did). */
export const RESET_WAIT_MS = 1000;
export const RETRY_FIRST_MS = 5000;
export const RETRY_MAX_MS = 60000;

export interface HaSharedOptions {
  /** the rest of each feed message - the home's view (versions, themes,
   *  resolved area lights...): the integration sends both in one feed.
   *  `full`: the whole of it (else only what changed). Not called while the
   *  data can't be read here (newer / older). */
  view?(data: Partial<RoomTilesDoc>, full: boolean): void;
}

/** `hass`: the latest one (HA hands the page a new one on every change). */
export function haSharedData(hass: () => HomeAssistant | undefined, opts: HaSharedOptions = {}): SharedData {
  const listeners = new Set<SharedListener>();
  let doc: SharedDoc | undefined;
  let unsub: Promise<() => Promise<void>> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let wait = 0;
  let status: SharedStatus = { mode: "view", why: "offline", sync: "offline", canExport: false, canImport: false };

  const setStatus = (s: Partial<SharedStatus>) => {
    status = { ...status, ...s };
    if (status.mode === "edit") delete status.why;
    for (const l of listeners) l.status?.(status);
  };

  /** Look, don't touch - and no data: what the integration sends can't be
   *  read right here (the screen says what to update). */
  const blocked = (why: ViewOnlyReason) => {
    doc = undefined;
    setStatus({ mode: "view", why, sync: "problem" });
  };

  const later = (ms: number) => {
    clearTimeout(retry);
    retry = setTimeout(() => {
      retry = undefined;
      if (listeners.size) startFeed();
    }, ms);
  };

  const onFeed = (msg: FeedMessage) => {
    if (msg.type === "reset") {
      // the integration was reloaded: subscribe again once it's up
      stopFeed();
      setStatus({ mode: "view", why: "offline", sync: "offline" });
      later(RESET_WAIT_MS);
      return;
    }
    wait = 0;
    if (msg.schema > PAYLOAD_SCHEMA) return blocked("newer"); // (update this app)
    if (msg.type === "full" ? haTooOld(msg.data) : status.why === "older") return blocked("older"); // (update HA's Room Tiles)
    if (msg.type === "update" && !doc) return; // (a part before the whole: wait for the whole)
    const home = homePart(msg.data);
    if (msg.type === "full" || Object.keys(home).length) opts.view?.(home, msg.type === "full");
    const part = sharedPart(msg.data);
    if (msg.type === "update" && !Object.keys(part).length) return; // (only the home's view changed)
    // (without what this smart home doesn't support: host.ts featureDoc)
    // (featureDoc empties the home's view sections too - only the shared ones stay)
    doc = sharedPart(featureDoc((msg.type === "full" ? part : { ...doc, ...part }) as RoomTilesDoc)) as SharedDoc;
    // (export / import: admins only - transfer.py)
    const admin = !!hass()?.user?.is_admin;
    setStatus({ mode: "edit", sync: "ok", lastSync: Date.now(), canExport: admin, canImport: admin });
    for (const l of listeners) l.data(doc);
  };

  // Connected again (HA restarted): the feed starts over by itself - asked
  // again until the integration is up (connection's own resubscribe: off -
  // HA answers before Room Tiles is loaded, and that one try would be lost:
  // the page never heard HA was back, e.g. the Restart bar stayed)
  let watched: HomeAssistant["connection"] | undefined;
  const onReady = () => {
    stopFeed();
    wait = 0;
    if (listeners.size) startFeed();
  };
  const watch = (conn: HomeAssistant["connection"] | undefined) => {
    if (conn === watched) return;
    watched?.removeEventListener?.("ready", onReady);
    watched = conn;
    conn?.addEventListener?.("ready", onReady);
  };

  const startFeed = () => {
    if (unsub || retry) return;
    const h = hass();
    if (!h) return later(RESET_WAIT_MS); // (HA hasn't handed the page its connection yet)
    watch(h.connection);
    const sub = h.connection.subscribeMessage<FeedMessage>(onFeed, { type: "room_tiles/subscribe" }, { resubscribe: false });
    unsub = sub;
    sub.catch(() => {
      if (unsub !== sub) return; // (an older try failing: the newer one stands)
      unsub = undefined;
      setStatus({ mode: "view", why: "offline", sync: "problem" });
      wait = Math.min(RETRY_MAX_MS, wait ? wait * 2 : RETRY_FIRST_MS);
      later(wait);
    });
  };

  const stopFeed = () => {
    clearTimeout(retry);
    retry = undefined;
    const u = unsub;
    unsub = undefined;
    u?.then((fn) => fn()).catch(() => undefined);
  };

  const refused = (err: unknown): SharedDataError => {
    const e = err as { code?: string; message?: string };
    const message = e?.message ?? String(err);
    // (HA: the action's own checks refused it - ServiceValidationError; an
    // admin-only action for another user - unauthorized)
    if (e?.code === "service_validation_error" || e?.code === "invalid_format") return new SharedDataError("invalid", message);
    if (e?.code === "unauthorized") return new SharedDataError("not_allowed", message);
    return new SharedDataError("failed", message);
  };

  const call = async (name: string, data: Record<string, unknown>) => {
    const h = hass();
    if (!h) throw new SharedDataError("offline");
    try {
      const answers = ANSWERS.has(name);
      // (no HA error note - notifyOnError off: the dashboard says it in its own language, ui.ts saveError)
      const res = (await h.callService("room_tiles", name, data, undefined, false, answers)) as
        | { response?: Record<string, unknown> }
        | undefined;
      return answers ? res?.response : undefined;
    } catch (err) {
      throw refused(err);
    }
  };

  /** A request to the integration as the signed-in user. */
  const send = async (url: string, init?: RequestInit): Promise<Response> => {
    const h = hass();
    if (!h?.fetchWithAuth) throw new SharedDataError("offline");
    try {
      return await h.fetchWithAuth(url, init);
    } catch (err) {
      throw new SharedDataError("offline", String(err));
    }
  };

  const mayEdit = () => {
    if (status.mode !== "edit") throw new SharedDataError("view_only", status.why);
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      listener.status?.(status);
      if (doc) listener.data(doc);
      startFeed();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) stopFeed();
      };
    },

    status: () => status,

    async edit(name, data) {
      if (!isEdit(name)) throw new SharedDataError("unknown_edit", String(name));
      const needs = EDITS[name];
      if (needs && feature(needs) === "none") throw new SharedDataError("unsupported", name);
      mayEdit();
      return call(name, data);
    },

    // (Home Assistant keeps each edit as it comes)
    batch(run) {
      return run((name, data) => this.edit(name, data));
    },

    async query(name, data) {
      if (!isQuery(name)) throw new SharedDataError("unknown_edit", String(name));
      return call(name, data);
    },

    async addPhoto(jpeg, data) {
      mayEdit();
      const q = new URLSearchParams({
        name: data.name,
        area: data.area,
        crop: data.crop.map((v) => v.toFixed(5)).join(","),
      });
      const res = await send(`${PHOTO_UPLOAD_URL}?${q}`, { method: "POST", body: jpeg });
      const answer = (await res.json().catch(() => ({}))) as { ok?: boolean; photo?: string; error?: string };
      if (answer.ok && answer.photo) return answer.photo;
      // photos.py's refusal words (format / too_big / full / area / name...)
      // - else HA didn't get to look at it (restarting, signed out...)
      // (403 "admin": not this user's to do; 503 "not_set_up": Room Tiles is starting)
      const code = res.status === 401 || res.status === 403 ? "not_allowed" : answer.error && res.status < 500 ? "invalid" : "failed";
      throw new SharedDataError(code, answer.error ?? String(res.status));
    },

    photoUrl(file: string, size: PhotoPicture, crop?: readonly number[]) {
      const h = hass();
      if (!h) return Promise.reject(new SharedDataError("offline"));
      return loadPhoto(h, file, size, crop);
    },

    async exportFile() {
      const res = await send(EXPORT_URL);
      if (!res.ok) throw new SharedDataError(res.status === 401 || res.status === 403 ? "not_allowed" : "failed", String(res.status));
      return res.blob();
    },

    async importFile(file) {
      const res = await send(IMPORT_URL, { method: "POST", body: file });
      const answer = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string };
      if (answer.ok) return;
      // transfer.py's words: too_big / format / newer / invalid (+ what's wrong)
      // - 403 "admin": not this user's to do; else HA didn't get to look at it
      if (res.status === 401 || res.status === 403) throw new SharedDataError("not_allowed", answer.error ?? String(res.status));
      if (!answer.error || res.status >= 500) throw new SharedDataError("failed", answer.error ?? String(res.status));
      throw new SharedDataError("invalid", answer.error === "invalid" ? (answer.message ?? "invalid") : answer.error);
    },

    close() {
      listeners.clear();
      stopFeed();
      watch(undefined);
    },
  };
}
