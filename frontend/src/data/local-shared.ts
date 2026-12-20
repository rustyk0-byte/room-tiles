// The house's shared data kept in a file on this device (porting plan
// "Shared data interface", implementation 3: no sync to other devices) - for
// the app's smart homes without a Room Tiles of their own (Google Home; Apple
// Home once it comes). The file has the integration's own stored shape
// (backups.py wrap: key / version / minor_version / data), so the same file
// moves between Home Assistant and the app; besides `data` it keeps `home`:
// the smart home's own bookkeeping the data depends on (Google: the entity id
// it gave each device). Edits are carried out here by the integration's rules
// ported to TS (core/house.ts EDIT_RULES).
import { HouseError, HouseUnsupported, addPhoto, applyEdit, applyQuery, clientDoc, photoRefusal, type EditResult, type House, type HouseHome } from "../core/house";
import { PHOTO_FILE, validateHouse } from "../core/model";
import { fitSize } from "../core/pictures";
import { browserCodec, memoryPhotos, newPhotoId, photoFileName, pictureOf, processPhoto, removePicture, sized, type PhotoFiles, type PictureCodec } from "./local-photos";
import { readBackups, type HouseSide } from "../core/map-backups";
import { bigDrop, changeEntry, deviceLabel, readLog, withEntry, type ChangeLogEntry } from "./change-log";
import { feature } from "../host/host";
import { EDITS, SHARED_SECTIONS, SharedDataError, isEdit, isQuery, type EditName, type PhotoPicture, type SharedData, type SharedDoc, type SharedListener, type SharedStatus } from "./shared-data";
import { ZipError, makeZip, readZip } from "./zip";
import { token } from "../words";

/** MIRRORED: custom_components/room_tiles/const.py STORAGE_VERSION /
 *  STORAGE_MINOR_VERSION and backups.py wrap's key - the data's version this
 *  code reads and writes (shared-data.test.ts checks them). A file with a
 *  higher one is from a newer Room Tiles. */
export const STORE_KEY = "room_tiles";
export const STORE_VERSION = 1;
export const STORE_MINOR = 12;

/** The export file's document (beside it: photos/<file>, each photo's picture).
 *  MIRRORED: custom_components/room_tiles/transfer.py EXPORT_DOC / MAX_* - Home
 *  Assistant's download is the same file (tests/vectors/transfer.json). */
export const EXPORT_DOC = "room_tiles.json";
const EXPORT_PHOTO = /^photos\/([a-z0-9_]+-[0-9a-f]{8}\.jpg)$/;
/** an import's most: the file, its entries, all of them unpacked, the document */
export const IMPORT_LIMITS = { file: 256 * 1024 * 1024, files: 1000, bytes: 256 * 1024 * 1024, doc: 16 * 1024 * 1024 };

/** A picture kept with the shared house (its file name; how long ago it was put there, ms). */
export interface RemotePicture {
  name: string;
  age: number;
}

/** Where the house is shared from, beside the file on this device (drive.ts:
 *  Google Drive). The device's file is the copy shown offline; the remote's
 *  is the house. Refusals: SharedDataError offline / not_allowed / full / failed. */
export interface HouseRemote {
  /** the newest house's text when it changed since last read or saved here (null: unchanged, or none yet) */
  pull(): Promise<string | null>;
  /** Saves the house changed here as the next version - only if no other
   *  device saved one since this device last read or saved (false: one did -
   *  pull, then make the change again on that one). Nothing read yet: it
   *  replaces the newest. */
  commit(text: string): Promise<boolean>;
  /** the pictures there */
  pictures(): Promise<RemotePicture[]>;
  putPicture(name: string, data: Blob): Promise<void>;
  getPicture(name: string): Promise<Blob | null>;
  /** one no photo has any more */
  dropPicture(name: string): Promise<void>;
}

/** A picture this new isn't removed from the remote yet (another device may
 *  have put it there just before saving the house that has it). */
const PICTURE_GRACE_MS = 30 * 60_000;

/** Saves tried before giving up (other devices kept saving first). */
const TRIES = 5;

/** A change being made: copies of the house, and what of it changed. */
interface Work {
  data: SharedDoc;
  home: HomeBag;
  side: Side;
  /** the shared data changed (saved here and shared) */
  shared: boolean;
  /** only what's kept beside it (saved here) */
  local: boolean;
  /** the edits made (the change log's why) */
  edits: string[];
  /** why, when not edits (an import) */
  why?: string;
}

/** What a house keeps beside its data here: its map backups and its change log. */
export type Side = HouseSide & { change_log?: ChangeLogEntry[] };

/** Where the house's file is kept. */
export interface HouseStore {
  /** the file's text (null: none yet) */
  load(): Promise<string | null>;
  /** replace it (all or nothing) */
  save(text: string): Promise<void>;
  /** move an unreadable file out of the way (kept beside it) */
  aside?(): Promise<void>;
  /** where the photos' pictures are kept (none: no photos in this house) */
  photos?: PhotoFiles;
}

/** A store in memory (the browser, tests). */
export function memoryStore(text: string | null = null): HouseStore & { text: string | null; photos: ReturnType<typeof memoryPhotos> } {
  const s = {
    text,
    photos: memoryPhotos(),
    load: async () => s.text,
    save: async (t: string) => void (s.text = t),
    aside: async () => void (s.text = null),
  };
  return s;
}

/** The few file operations a file store needs (the app: Capacitor Filesystem). */
export interface MiniFs {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** A store in a file: written beside it first, then moved over it - a crash
 *  mid-write leaves the old file whole. */
export function fileStore(fs: MiniFs, path: string, photos?: PhotoFiles): HouseStore {
  return {
    photos,
    load: () => fs.read(path),
    async save(text) {
      const tmp = `${path}.new`;
      await fs.write(tmp, text);
      try {
        await fs.rename(tmp, path);
      } catch {
        // (a platform whose rename won't replace a file)
        await fs.remove(path).catch(() => {});
        await fs.rename(tmp, path);
      }
    },
    aside: () => fs.rename(path, `${path}.broken-${Date.now()}`),
  };
}

/** The smart home's own bookkeeping, kept with the house. */
export type HomeBag = Record<string, unknown>;

/** The bookkeeping that changes as the home is used (the robot vacuums' room
 *  queues - host/google-vacuum.ts): a change to it isn't a change to the home's shape. */
export const LIVE_KEY = "queues";

/** A house with nothing in it yet (model.py RoomTilesData's defaults). */
export function emptyHouse(): SharedDoc {
  return {
    areas: [],
    maps: [],
    markers: [],
    catalog: { entries: [], hidden: [] },
    settings: { auto_add_areas: false, auto_update_panels: true, idle_weather: "", idle_calendars: [], idle_times_only: false, home_temperature: "" },
    photos: [],
    appliances: [],
    pools: [],
    robots: [],
    ignored: [],
  };
}

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const strList = (v: unknown): boolean => Array.isArray(v) && v.every(isStr);

/** A stored / imported file's data checked for the shape the dashboard
 *  relies on (it may come from anywhere); missing sections get their
 *  defaults. Throws invalid. */
function checked(data: unknown): SharedDoc {
  const bad = (what: string): never => {
    throw new SharedDataError("invalid", `not Room Tiles data (${what})`);
  };
  if (!isObj(data)) bad("data");
  const d = data as Record<string, any>;
  const out = emptyHouse() as Record<string, any>;
  for (const s of SHARED_SECTIONS) if (d[s] !== undefined) out[s] = d[s];
  for (const s of ["areas", "maps", "markers", "photos", "appliances", "pools", "robots"]) if (!Array.isArray(out[s]) || !out[s].every(isObj)) bad(s);
  if (!strList(out.ignored)) bad("ignored");
  const objList = (v: unknown): boolean => Array.isArray(v) && v.every(isObj);
  for (const m of out.maps) if (!isStr(m.id) || !objList(m.zones ?? [])) bad("map");
  for (const p of out.photos) {
    // (the file name becomes a path on the device: only the names photos are given)
    if (!isStr(p.id) || !isStr(p.area) || !isStr(p.file) || !PHOTO_FILE.test(p.file) || !objList(p.tiles ?? []) || !objList(p.pins ?? []) || !objList(p.markers ?? [])) bad("photo");
    p.tiles ??= [];
    p.pins ??= [];
    for (const t of p.tiles) if (!isStr(t.area)) bad("photo tile");
    for (const pin of p.pins) if (!isStr(pin.map)) bad("photo pin");
  }
  if (!isObj(out.settings)) bad("settings");
  const c = out.catalog;
  if (!isObj(c) || !Array.isArray(c.entries) || !strList(c.hidden)) bad("catalog");
  for (const e of c.entries) if (!isObj(e) || !isStr(e.entity) || !isStr(e.kind) || !isStr(e.short_name)) bad("catalog entry");
  const ids = new Set<string>();
  for (const a of out.areas) {
    if (!isStr(a.id) || !isStr(a.name) || !isStr(a.short_name) || ids.has(a.id)) bad("area");
    ids.add(a.id);
    const tile = (t: unknown) => t === null || (isObj(t) && isStr(t.kind) && (t.entity == null || isStr(t.entity)));
    if (!isObj(a.tiles) || !Object.values(a.tiles).every((g) => Array.isArray(g) && g.every(tile))) bad("tiles");
    if (!strList(a.lights_exclude ?? []) || !(a.lights == null || isStr(a.lights))) bad("area lights");
  }
  return out as SharedDoc;
}

/** A house file's text -> its data + home bookkeeping + what it keeps beside
 *  them (map backups; an export has none); `newer`: from a newer Room Tiles
 *  (not read). Throws invalid. */
export function parseHouse(text: string): { data: SharedDoc; home: HomeBag; side: Side; savedOn?: string } | "newer" {
  let f: unknown;
  try {
    f = JSON.parse(text);
  } catch {
    throw new SharedDataError("invalid", "not Room Tiles data (not JSON)");
  }
  if (!isObj(f) || f.key !== STORE_KEY || !Number.isInteger(f.version)) throw new SharedDataError("invalid", "not Room Tiles data");
  const minor = Number.isInteger(f.minor_version) ? f.minor_version : 0;
  if (f.version > STORE_VERSION || (f.version === STORE_VERSION && minor > STORE_MINOR)) return "newer";
  if (f.version < STORE_VERSION) throw new SharedDataError("invalid", "too old");
  const log = readLog(f.change_log);
  const side: Side = { map_backups: readBackups(f.map_backups), ...(log.length ? { change_log: log } : {}) };
  return { data: checked(f.data), home: isObj(f.home) ? f.home : {}, side, ...(isStr(f.saved_on) ? { savedOn: f.saved_on } : {}) };
}

/** The file's text for a house (`side`: kept beside the data - not in an
 *  export; `homeId`: the home it's from - an export's, homeTag; `savedOn`:
 *  the device that saved a shared copy - the change log's "pulled"). */
export function houseText(data: SharedDoc, home: HomeBag, side?: Side, homeId?: string, savedOn?: string): string {
  return JSON.stringify({
    version: STORE_VERSION,
    minor_version: STORE_MINOR,
    key: STORE_KEY,
    data,
    home,
    ...(side ? { map_backups: side.map_backups } : {}),
    ...(side?.change_log?.length ? { change_log: side.change_log } : {}),
    ...(homeId ? { home_id: homeId } : {}),
    ...(savedOn ? { saved_on: savedOn } : {}),
  });
}

/** Which home a copy is from, without saying which: the home's own id
 *  hashed. MIRRORED: custom_components/room_tiles/transfer.py home_tag
 *  (tests/vectors/transfer.json). */
export async function homeTag(id: string): Promise<string> {
  if (!id || !globalThis.crypto?.subtle) return "";
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`room-tiles-home:${id}`)));
  return [...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a copy holds, read before it's loaded (Back up and restore's
 *  question): the home it's from and its areas. null: not one to read here
 *  (loading it says why). */
export async function readCopy(file: Blob): Promise<{ home: string; areas: string[] } | null> {
  try {
    let text: string;
    try {
      const doc = (await readZip(file, { files: IMPORT_LIMITS.files, bytes: IMPORT_LIMITS.doc }, (name) => name === EXPORT_DOC)).get(EXPORT_DOC);
      if (!doc) return null;
      text = new TextDecoder().decode(doc);
    } catch (e) {
      if (!(e instanceof ZipError) || e.message !== "not a zip" || file.size > IMPORT_LIMITS.doc) return null;
      text = await file.text(); // (a plain JSON file)
    }
    const f = JSON.parse(text) as Record<string, unknown>;
    const data = (isObj(f) && isObj(f.data) ? f.data : f) as Record<string, unknown>; // (an export of the integration's own: the data alone)
    const areas = Array.isArray(data.areas) ? data.areas.filter(isObj).map((a) => a.id).filter(isStr) : [];
    return { home: isStr(f.home_id) ? f.home_id : "", areas };
  } catch {
    return null;
  }
}

/** A house rule's refusal as the dashboard gets it. */
function refused(e: unknown): unknown {
  if (e instanceof HouseUnsupported) return new SharedDataError("unsupported", e.message);
  if (e instanceof HouseError) return new SharedDataError("invalid", e.message);
  return e;
}

/** A home that tells nothing (every area empty). */
const NO_HOME: HouseHome = { items: () => [null, []], entity: (id) => ({ kind: null, name: id }), lang: "en", word: (key) => token(key, "en") };

export interface LocalHouseOptions {
  /** what the home tells the edits that depend on it (its devices by area, an
   *  entity's kind and name) - asked at each edit, with the house it edits */
  home?(house: House): HouseHome;
  /** a file was imported: the smart home opens the house again (its own
   *  bookkeeping came with the file) */
  imported?(): void;
  /** which home this is (homeTag) - written in an export */
  homeId?: string;
  /** reads and makes the photos' pictures (default: the browser's) */
  codec?: PictureCodec;
}

/** The house in a file on this device: its data, edits, export / import. */
export class LocalHouse {
  /** the shared data now (replaced on every change, never changed in place) */
  data: SharedDoc = emptyHouse();
  home: HomeBag = {};
  /** kept beside the data: the map backups (Home Assistant: their own file), the change log */
  side: Side = { map_backups: [] };
  /** the file is from a newer Room Tiles: shown and kept as is, nothing read */
  newer = false;
  private listeners = new Set<SharedListener>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastSync = Date.now();
  /** shared from here as well (attach) - and how that's going */
  private remote?: HouseRemote;
  private remoteState: { sync: SharedStatus["sync"]; why?: "offline" | "signed_out" } = { sync: "ok" };

  private constructor(
    private store: HouseStore,
    private opts: LocalHouseOptions,
  ) {}

  /** Opens the store's house (none yet / unreadable: an empty one - an
   *  unreadable file is kept aside, not overwritten). */
  static async open(store: HouseStore, opts: LocalHouseOptions = {}): Promise<LocalHouse> {
    const h = new LocalHouse(store, opts);
    const text = await store.load();
    if (text == null) return h;
    try {
      const got = parseHouse(text);
      if (got === "newer") h.newer = true;
      else ({ data: h.data, home: h.home, side: h.side } = got);
    } catch (e) {
      console.warn("Room Tiles: the house file can't be read - kept aside, starting over", e);
      await store.aside?.().catch(() => {});
      // (saved with the next change)
      h.side.change_log = [{ at: new Date().toISOString(), why: `start over (the house file couldn't be read: ${String(e)})` }];
    }
    // (pictures no photo has - left by a stop between saving and deleting)
    if (!h.newer) await h.dropPictures(new Set((await store.photos?.list().catch(() => [])) ?? [])).catch(() => {});
    return h;
  }

  status(): SharedStatus {
    if (this.newer) return { mode: "view", why: "newer", sync: "ok", canExport: false, canImport: true };
    const r = this.remoteState;
    // (shared, and the remote can't be reached: the last copy, looked at only)
    if (this.remote && r.why) return { mode: "view", why: r.why, sync: r.sync, lastSync: this.lastSync, canExport: true, canImport: false };
    return { mode: "edit", sync: "ok", lastSync: this.lastSync, canExport: true, canImport: true };
  }

  /** Shares the house from `remote` from now on. "pull": the remote's house
   *  replaces this device's (none there yet: this one goes there); "push":
   *  this device's replaces the remote's. Refused (SharedDataError): nothing
   *  changes - unless `keep` (the house opening: shared all the same, the
   *  remote tried again at each sync). */
  attach(remote: HouseRemote, first: "pull" | "push", keep = false): Promise<void> {
    return this.run(async () => {
      const was = this.remote;
      this.remote = remote;
      try {
        for (let tries = 1; ; tries++) {
          if (first === "pull" && (await this.pullIn(true))) return this.synced();
          // (nothing there yet, or this device's chosen: it goes there - its pictures first)
          await this.shareAllPictures();
          if (await this.share(this.data, this.home)) return;
          if (tries >= TRIES) throw new SharedDataError("failed", "other devices kept saving");
          if (first === "push") await remote.pull(); // (the newest: this one replaces it)
        }
      } catch (e) {
        // (`keep`: shared all the same - opening, Drive out of reach: tried again at the next sync)
        if (keep) return this.failedSync(e);
        this.remote = was;
        throw e;
      }
    });
  }

  /** Stops sharing: the device's own copy from now on. */
  detach(): void {
    this.remote = undefined;
    this.remoteState = { sync: "ok" };
    this.tell();
  }

  /** Looks for changes made elsewhere (every minute, on coming back to the
   *  screen). Never throws: how it went is in status(). */
  sync(): Promise<void> {
    return this.run(async () => {
      if (!this.remote || this.newer) return;
      await this.pullIn().then(
        () => this.synced(),
        () => {}, // (pullIn noted it)
      );
    });
  }

  private synced(): void {
    const was = this.remoteState.why;
    this.remoteState = { sync: "ok" };
    this.lastSync = Date.now();
    if (was) this.tell();
  }

  private failedSync(e: unknown): void {
    const code = e instanceof SharedDataError ? e.code : "failed";
    // (never sync "problem" with why "offline": that's Home Assistant's "Room Tiles isn't set up" screen)
    const why = code === "not_allowed" ? "signed_out" : "offline";
    const sync = code === "not_allowed" ? "problem" : "offline";
    const changed = this.remoteState.why !== why || this.remoteState.sync !== sync;
    this.remoteState = { sync, why };
    if (changed) this.tell();
  }

  /** The remote's house, if it changed, replaces this device's (`first`:
   *  says whether there was one). Pictures it has that this device hasn't
   *  are fetched. Throws (and notes it) when the remote can't be reached. */
  private async pullIn(first = false): Promise<boolean> {
    const remote = this.remote!;
    let text: string | null;
    try {
      text = await remote.pull();
    } catch (e) {
      this.failedSync(e);
      throw e;
    }
    if (text == null) {
      await this.fetchPictures(); // (one not there before: there now?)
      return false;
    }
    const got = parseHouse(text);
    if (got === "newer") {
      this.newer = true; // (saved by a newer Room Tiles: update this app - the device's copy is kept as it is)
      this.tell();
      return true;
    }
    // (the robot vacuums' queues are kept there too - live: they never open the home again)
    const shape = (bag: HomeBag) => JSON.stringify({ ...bag, [LIVE_KEY]: undefined });
    const homeChanged = shape(got.home) !== shape(this.home);
    await this.keep(got.data, got.home, this.side, true, `pulled${first ? " (sharing started)" : ""} - saved on ${got.savedOn ?? "?"}`);
    await this.fetchPictures();
    // (the home's bookkeeping changed - its devices' ids: the home opens again)
    if (homeChanged && !first) this.opts.imported?.();
    return true;
  }

  /** The house's pictures this device hasn't, from the remote (then shown). */
  private async fetchPictures(): Promise<void> {
    const files = this.store.photos;
    if (!files || !this.remote) return;
    const have = new Set(await files.list().catch(() => []));
    let got = false;
    for (const p of this.data.photos ?? []) {
      if (have.has(p.file)) continue;
      const pic = await this.remote.getPicture(p.file).catch(() => null);
      if (!pic) continue; // (not there (yet): shown without it, fetched next time)
      await files.write(p.file, pic);
      got = true;
    }
    if (got) {
      const doc = clientDoc(this.data);
      for (const l of [...this.listeners]) l.data(doc);
    }
  }

  /** Every picture of the house's photos goes to the remote (it has none of them yet, or some). */
  private async shareAllPictures(photos = this.data.photos): Promise<void> {
    const files = this.store.photos;
    if (!files || !this.remote || !photos?.length) return;
    const there = new Set((await this.remote.pictures()).map((p) => p.name));
    for (const p of photos) {
      if (there.has(p.file)) continue;
      const pic = await files.read(p.file);
      if (pic) await this.remote.putPicture(p.file, pic);
    }
  }

  /** Before a change here: the remote's newest house (an edit is made to
   *  that one). Can't be reached: the change is refused. `over`: a newer
   *  Room Tiles' house there is replaced (an import). */
  private async fresh(over = false): Promise<void> {
    if (!this.remote) return;
    await this.pullIn();
    if (this.newer && !over) throw new SharedDataError("view_only", "newer");
  }

  /** The house changed here goes to the remote as its next version (false:
   *  another device's came first). Can't be reached: noted, thrown. */
  private async share(data: SharedDoc, home: HomeBag): Promise<boolean> {
    let saved: boolean;
    try {
      saved = await this.remote!.commit(houseText(data, home, undefined, undefined, deviceLabel()));
    } catch (e) {
      // (full: it still reads fine - only this change is refused)
      if (!(e instanceof SharedDataError && e.code === "full")) this.failedSync(e);
      throw e;
    }
    if (saved) this.synced();
    return saved;
  }

  /** A change made here: `change` makes it on copies of the newest house
   *  (Work) - shared, then saved here and delivered. Another device saved
   *  first: made again on that one's house (`change` runs again). */
  private async save<T>(change: (w: Work) => Promise<T>, over = false): Promise<T> {
    for (let tries = 1; ; tries++) {
      await this.fresh(over);
      const w: Work = { data: structuredClone(this.data), home: structuredClone(this.home), side: structuredClone(this.side), shared: false, local: false, edits: [] };
      const answer = await change(w);
      if (!w.shared && !w.local) return answer; // (nothing changed: nothing saved)
      if (w.shared && this.remote && !(await this.share(w.data, w.home))) {
        if (tries >= TRIES) throw new SharedDataError("failed", "other devices kept saving");
        continue;
      }
      const pictures = new Set((w.data.photos ?? []).map((p) => p.file));
      const dropped = (this.data.photos ?? []).some((p) => !pictures.has(p.file));
      // (only what's kept beside the data changed: the data stays as it is)
      const why = w.why ?? w.edits.join(", ");
      if (w.shared) await this.keep(w.data, w.home, w.side, true, why);
      else await this.keep(this.data, this.home, w.side, false, why);
      // (a photo gone: its picture leaves the remote too, once old enough)
      if (w.shared && this.remote && dropped) await this.dropRemotePictures().catch(() => {});
      return answer;
    }
  }

  /** One edit on a change's copies (the house's rules). */
  private apply(w: Work, name: string, args: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!isEdit(name)) throw new SharedDataError("unknown_edit", name);
    w.edits.push(name);
    const needs = EDITS[name];
    if (needs && feature(needs) === "none") throw new SharedDataError("unsupported", name);
    let done: EditResult;
    try {
      done = applyEdit(w.data, name, structuredClone(args ?? {}), this.opts.home?.(w.data) ?? NO_HOME, w.side);
    } catch (e) {
      throw refused(e);
    }
    if (done.sections.length) w.shared = true;
    if (done.side) w.local = true;
    return done.answer;
  }

  /** A change by the house's own rules (the home changed): `fn` changes the
   *  copies it gets and says whether it did; kept and delivered if so. The
   *  remote can't be reached: made here (the remote's next change replaces it). */
  update(fn: (data: SharedDoc, home: HomeBag) => boolean): Promise<boolean> {
    return this.run(async () => {
      for (let tries = 1; ; tries++) {
        let reached = !!this.remote;
        if (this.remote) await this.pullIn().catch(() => (reached = false));
        if (this.newer) return false;
        const data = structuredClone(this.data);
        const home = structuredClone(this.home);
        if (!fn(data, home)) return false;
        if (reached && !(await this.share(data, home).catch(() => true)) && tries < TRIES) continue;
        await this.keep(data, home, this.side, true, "home");
        return true;
      }
    });
  }

  /** The SharedData the dashboard uses (close: only this one's listeners). */
  shared(): SharedData {
    const mine = new Set<SharedListener>();
    const house = this;
    return {
      subscribe(l) {
        mine.add(l);
        house.listeners.add(l);
        l.status?.(house.status());
        if (!house.newer) l.data(clientDoc(house.data));
        return () => (mine.delete(l), house.listeners.delete(l));
      },
      status: () => house.status(),
      edit: (name, data) => house.edit(name, data),
      batch: (run) => house.batch(run),
      query: (name, data) => house.query(name, data),
      addPhoto: (file, data) => house.addPhoto(file, data),
      photoUrl: (file, size, crop) => house.photoUrl(file, size, crop),
      exportFile: () => house.exportFile(),
      importFile: (f) => house.importFile(f),
      close() {
        for (const l of mine) house.listeners.delete(l);
        mine.clear();
      },
    };
  }

  /** Listens to every change (the smart home's own view of the house). */
  listen(l: SharedListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private run<T>(job: () => Promise<T>): Promise<T> {
    const p = this.queue.then(job);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Saves here, then delivers (`side` alone changed: saved, nothing to deliver).
   *  `why`: noted in the change log when maps or markers changed. */
  private async keep(data: SharedDoc, home: HomeBag, side: Side = this.side, deliver = true, why?: string): Promise<void> {
    const entry = why == null ? null : changeEntry(why, this.data, data);
    if (entry) {
      side = { ...side, change_log: withEntry(side.change_log, entry) };
      const lost = Object.entries(entry.markers ?? {}).filter(([, n]) => bigDrop(n));
      if (lost.length) console.warn("Room Tiles: markers lost", JSON.stringify(entry));
      else console.info("Room Tiles: maps changed", JSON.stringify(entry));
    }
    try {
      await this.store.save(houseText(data, home, side));
    } catch (e) {
      throw new SharedDataError("failed", `can't save the house: ${String(e)}`);
    }
    const was = this.data;
    this.data = data;
    this.home = home;
    this.side = side;
    this.lastSync = Date.now();
    if (deliver) {
      const doc = clientDoc(data);
      for (const l of [...this.listeners]) l.data(doc);
    }
    // the pictures of photos the house no longer has (removed, their area gone, imported over)
    if (was.photos !== data.photos) await this.dropPictures(new Set((was.photos ?? []).map((p) => p.file))).catch(() => {});
  }

  /** The remote's pictures no photo has (old enough: dropPictures' reason). */
  private async dropRemotePictures(): Promise<void> {
    const kept = new Set((this.data.photos ?? []).map((p) => p.file));
    for (const p of await this.remote!.pictures()) {
      if (!kept.has(p.name) && p.age > PICTURE_GRACE_MS) await this.remote!.dropPicture(p.name);
    }
  }

  /** Of these pictures (and their sizes), the ones no photo has go. */
  private async dropPictures(names: Set<string>): Promise<void> {
    const files = this.store.photos;
    if (!files) return;
    const kept = new Set((this.data.photos ?? []).map((p) => p.file));
    for (const file of new Set([...names].map(pictureOf).filter(Boolean))) {
      if (!kept.has(file)) await removePicture(files, file);
    }
    for (const [key, url] of this.urls) if (!kept.has(key.split("?")[0])) void url.then((u) => u.startsWith("blob:") && URL.revokeObjectURL(u)).catch(() => {}), this.urls.delete(key);
  }

  /** A new photo with its picture (photos.py PhotoUploadView): refused before
   *  the picture is made - SharedDataError invalid with photos.py's word
   *  (full / area / name / format / too_big / refused). */
  private async addPhoto(raw: Blob, data: { area: string; name: string; crop: readonly number[] }): Promise<string> {
    const files = this.store.photos;
    if (!files) throw new SharedDataError("unsupported", "no room for photos in this home");
    if (this.newer) throw new SharedDataError("view_only");
    const why = photoRefusal(structuredClone(this.data), data.name, data.area);
    if (why) throw new SharedDataError("invalid", why);
    const crop = data.crop.length === 4 && data.crop.every(Number.isFinite) ? data.crop : null;
    if (!crop) throw new SharedDataError("invalid", "refused");
    const done = await processPhoto(raw, crop, this.opts.codec ?? browserCodec);
    if (typeof done === "string") throw new SharedDataError("invalid", done);
    const pid = newPhotoId();
    const file = await photoFileName(pid, done.jpeg);
    try {
      await files.write(file, done.jpeg);
    } catch (e) {
      throw new SharedDataError("failed", `can't keep the picture: ${String(e)}`);
    }
    return this.run(async () => {
      if (this.newer) throw new SharedDataError("view_only");
      try {
        await this.fresh();
        await this.remote?.putPicture(file, done.jpeg); // (there before the house that has it)
      } catch (e) {
        await removePicture(files, file).catch(() => {});
        throw e;
      }
      try {
        await this.save(async (w) => {
          addPhoto(w.data, { id: pid, name: data.name, file, size: done.size, area: data.area, crop: done.frame });
          validateHouse(w.data);
          w.shared = true;
        });
      } catch (e) {
        // (changed meanwhile; or not shared)
        await removePicture(files, file).catch(() => {});
        if (e instanceof HouseError) throw new SharedDataError("invalid", "refused");
        throw e;
      }
      return pid;
    });
  }

  /** made sizes' addresses: "<file>?<size>" -> its URL */
  private urls = new Map<string, Promise<string>>();

  /** A photo's picture at a size, as an address the page can show (made
   *  once, then kept - photos.py read). */
  private photoUrl(file: string, size: PhotoPicture, _crop?: readonly number[]): Promise<string> {
    const files = this.store.photos;
    const photo = this.data.photos?.find((p) => p.file === file);
    if (!files || !photo) return Promise.reject(new SharedDataError("invalid", `no photo picture '${file}'`));
    // (a fit no smaller than the picture: the picture)
    const fit = typeof size === "object" ? fitSize(size.fit, photo.size) : 0;
    if (fit === null) size = "full";
    const key = `${file}?${fit ? `fit${fit}` : size}-${photo.crop.join("_")}`;
    let url = this.urls.get(key);
    if (!url) {
      url = (async () => {
        const name = await sized(files, photo, size, this.opts.codec ?? browserCodec);
        if (files.url) return files.url(name);
        const blob = await files.read(name);
        if (!blob) throw new SharedDataError("failed", `no picture '${name}'`);
        return URL.createObjectURL(blob);
      })();
      url.catch(() => this.urls.delete(key)); // (tried again next time)
      this.urls.set(key, url);
    }
    return url;
  }

  private tell(): void {
    for (const l of [...this.listeners]) l.status?.(this.status());
  }

  private edit(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    return this.batch(async (edit) => edit(name as EditName, args));
  }

  /** Edits kept together: all or none (SharedData.batch). */
  private batch<T>(run: (edit: SharedData["edit"]) => Promise<T>): Promise<T> {
    return this.run(async () => {
      if (this.newer) throw new SharedDataError("view_only");
      return this.save((w) => run(async (name, args) => this.apply(w, name, args)));
    });
  }

  private query(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    return this.run(async () => {
      if (!isQuery(name)) throw new SharedDataError("unknown_edit", name);
      if (this.newer) throw new SharedDataError("view_only");
      try {
        const data = structuredClone(this.data);
        return applyQuery(data, name, structuredClone(args ?? {}), this.opts.home?.(data) ?? NO_HOME, structuredClone(this.side));
      } catch (e) {
        throw refused(e);
      }
    });
  }

  private exportFile(): Promise<Blob> {
    return this.run(async () => {
      if (this.newer) throw new SharedDataError("view_only");
      // (no map backups: Home Assistant's exports have none either)
      const entries: [string, Uint8Array][] = [[EXPORT_DOC, new TextEncoder().encode(houseText(this.data, this.home, undefined, this.opts.homeId))]];
      for (const p of this.data.photos ?? []) {
        const pic = await this.store.photos?.read(p.file);
        if (pic) entries.push([`photos/${p.file}`, new Uint8Array(await pic.arrayBuffer())]); // (a picture lost: its photo goes without it)
      }
      return makeZip(entries);
    });
  }

  /** A file from exportFile (or the integration's own JSON backup). */
  private importFile(file: Blob): Promise<void> {
    return this.run(async () => {
      if (file.size > IMPORT_LIMITS.file) throw new SharedDataError("invalid", "too_big");
      let text: string;
      let pictures = new Map<string, Uint8Array>();
      try {
        // (only what's read is unpacked: the document, then the pictures its photos have)
        const doc = (await readZip(file, { files: IMPORT_LIMITS.files, bytes: IMPORT_LIMITS.doc }, (name) => name === EXPORT_DOC)).get(EXPORT_DOC);
        if (!doc) throw new SharedDataError("invalid", "format"); // (not a copy)
        text = new TextDecoder().decode(doc);
        const got = parseHouse(text);
        const want = new Set(got === "newer" ? [] : (got.data.photos ?? []).map((p) => p.file));
        if (want.size && this.store.photos) {
          const named = await readZip(file, { files: IMPORT_LIMITS.files, bytes: IMPORT_LIMITS.bytes }, (name) => want.has(EXPORT_PHOTO.exec(name)?.[1] ?? ""));
          pictures = new Map([...named].map(([name, bytes]) => [EXPORT_PHOTO.exec(name)![1], bytes]));
        }
      } catch (e) {
        if (!(e instanceof ZipError) || e.message !== "not a zip") throw e instanceof ZipError ? new SharedDataError("invalid", ["too big", "too many files"].includes(e.message) ? "too_big" : "format") : e;
        if (file.size > IMPORT_LIMITS.doc) throw new SharedDataError("invalid", "too_big");
        text = await file.text(); // (a plain JSON file)
      }
      const got = parseHouse(text);
      if (got === "newer") throw new SharedDataError("invalid", "newer");
      // (a photo whose picture isn't in the file: kept, shown without it)
      for (const [name, bytes] of pictures) await this.store.photos!.write(name, new Blob([bytes as BlobPart], { type: "image/jpeg" }));
      // (its pictures there before the house that has them)
      if (this.remote) await this.shareAllPictures(got.data.photos).catch((e) => (this.failedSync(e), Promise.reject(e)));
      const was = this.newer;
      // (a newer Room Tiles' house: the import replaces it)
      await this.save(async (w) => {
        w.data = got.data;
        w.home = got.home;
        w.shared = true;
        w.why = "import";
      }, true);
      this.newer = false;
      if (was) this.tell();
      this.opts.imported?.();
    });
  }
}
