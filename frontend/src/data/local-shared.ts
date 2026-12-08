// The house's shared data kept in a file on this device (porting plan
// "Shared data interface", implementation 3: no sync to other devices) - for
// the app's smart homes without a Room Tiles of their own (Google Home; Apple
// Home once it comes). The file has the integration's own stored shape
// (backups.py wrap: key / version / minor_version / data), so the same file
// moves between Home Assistant and the app; besides `data` it keeps `home`:
// the smart home's own bookkeeping the data depends on (Google: the entity id
// it gave each device). Edits are carried out here by the integration's rules
// ported to TS (core/house.ts EDIT_RULES).
import { HouseError, HouseUnsupported, applyEdit, applyQuery, type EditResult, type HouseHome } from "../core/house";
import { readBackups, type HouseSide } from "../core/map-backups";
import { feature } from "../host/host";
import { EDITS, SHARED_SECTIONS, SharedDataError, isEdit, isQuery, type SharedData, type SharedDoc, type SharedListener, type SharedStatus } from "./shared-data";
import { ZipError, makeZip, readZip } from "./zip";
import { token } from "../words";

/** MIRRORED: custom_components/room_tiles/const.py STORAGE_VERSION /
 *  STORAGE_MINOR_VERSION and backups.py wrap's key - the data's version this
 *  code reads and writes (shared-data.test.ts checks them). A file with a
 *  higher one is from a newer Room Tiles. */
export const STORE_KEY = "room_tiles";
export const STORE_VERSION = 1;
export const STORE_MINOR = 12;

/** The export file's document (beside it: photos/<file>, once photos come). */
export const EXPORT_DOC = "room_tiles.json";
/** an import's most: the file, its entries, all of them unpacked, the document */
const IMPORT_LIMITS = { file: 256 * 1024 * 1024, files: 1000, bytes: 256 * 1024 * 1024, doc: 16 * 1024 * 1024 };

/** Where the house's file is kept. */
export interface HouseStore {
  /** the file's text (null: none yet) */
  load(): Promise<string | null>;
  /** replace it (all or nothing) */
  save(text: string): Promise<void>;
  /** move an unreadable file out of the way (kept beside it) */
  aside?(): Promise<void>;
}

/** A store in memory (the browser, tests). */
export function memoryStore(text: string | null = null): HouseStore & { text: string | null } {
  const s = {
    text,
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
export function fileStore(fs: MiniFs, path: string): HouseStore {
  return {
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

/** A house with nothing in it yet (model.py RoomTilesData's defaults). */
export function emptyHouse(): SharedDoc {
  return {
    areas: [],
    maps: [],
    markers: [],
    catalog: { entries: [], hidden: [] },
    settings: { auto_add_areas: false, auto_update_panels: true },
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
    if (!isStr(p.id) || !isStr(p.area) || !objList(p.tiles ?? []) || !objList(p.pins ?? []) || !objList(p.markers ?? [])) bad("photo");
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
export function parseHouse(text: string): { data: SharedDoc; home: HomeBag; side: HouseSide } | "newer" {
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
  return { data: checked(f.data), home: isObj(f.home) ? f.home : {}, side: { map_backups: readBackups(f.map_backups) } };
}

/** The file's text for a house (`side`: kept beside the data - not in an export). */
export function houseText(data: SharedDoc, home: HomeBag, side?: HouseSide): string {
  return JSON.stringify({ version: STORE_VERSION, minor_version: STORE_MINOR, key: STORE_KEY, data, home, ...(side ? { map_backups: side.map_backups } : {}) });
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
   *  entity's kind and name) - asked at each edit */
  home?(): HouseHome;
  /** a file was imported: the smart home opens the house again (its own
   *  bookkeeping came with the file) */
  imported?(): void;
}

/** The house in a file on this device: its data, edits, export / import. */
export class LocalHouse {
  /** the shared data now (replaced on every change, never changed in place) */
  data: SharedDoc = emptyHouse();
  home: HomeBag = {};
  /** kept beside the data: the map backups (Home Assistant: their own file) */
  side: HouseSide = { map_backups: [] };
  /** the file is from a newer Room Tiles: shown and kept as is, nothing read */
  newer = false;
  private listeners = new Set<SharedListener>();
  private queue: Promise<unknown> = Promise.resolve();
  private lastSync = Date.now();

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
    }
    return h;
  }

  status(): SharedStatus {
    if (this.newer) return { mode: "view", why: "newer", sync: "ok", canExport: false, canImport: true };
    return { mode: "edit", sync: "ok", lastSync: this.lastSync, canExport: true, canImport: true };
  }

  /** A change by the house's own rules (the home changed): `fn` changes the
   *  copies it gets and says whether it did; kept and delivered if so. */
  update(fn: (data: SharedDoc, home: HomeBag) => boolean): Promise<boolean> {
    return this.run(async () => {
      if (this.newer) return false;
      const data = structuredClone(this.data);
      const home = structuredClone(this.home);
      if (!fn(data, home)) return false;
      await this.keep(data, home);
      return true;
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
        if (!house.newer) l.data(house.data);
        return () => (mine.delete(l), house.listeners.delete(l));
      },
      status: () => house.status(),
      edit: (name, data) => house.edit(name, data),
      query: (name, data) => house.query(name, data),
      addPhoto: async () => {
        throw new SharedDataError("unsupported", "photos: not yet in this home");
      },
      photoUrl: async () => {
        throw new SharedDataError("unsupported", "photos: not yet in this home");
      },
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

  /** Saves, then delivers (`side` alone changed: saved, nothing to deliver). */
  private async keep(data: SharedDoc, home: HomeBag, side = this.side, deliver = true): Promise<void> {
    try {
      await this.store.save(houseText(data, home, side));
    } catch (e) {
      throw new SharedDataError("failed", `can't save the house: ${String(e)}`);
    }
    this.data = data;
    this.home = home;
    this.side = side;
    this.lastSync = Date.now();
    if (deliver) for (const l of [...this.listeners]) l.data(data);
  }

  private tell(): void {
    for (const l of [...this.listeners]) l.status?.(this.status());
  }

  private edit(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    return this.run(async () => {
      if (!isEdit(name)) throw new SharedDataError("unknown_edit", name);
      if (this.newer) throw new SharedDataError("view_only");
      const needs = EDITS[name];
      if (needs && feature(needs) === "none") throw new SharedDataError("unsupported", name);
      const data = structuredClone(this.data);
      const side = structuredClone(this.side);
      let done: EditResult;
      try {
        done = applyEdit(data, name, structuredClone(args ?? {}), this.opts.home?.() ?? NO_HOME, side);
      } catch (e) {
        throw refused(e);
      }
      // (nothing changed: nothing saved)
      if (done.sections.length || done.side) await this.keep(data, this.home, side, done.sections.length > 0);
      return done.answer;
    });
  }

  private query(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
    return this.run(async () => {
      if (!isQuery(name)) throw new SharedDataError("unknown_edit", name);
      if (this.newer) throw new SharedDataError("view_only");
      try {
        return applyQuery(structuredClone(this.data), name, structuredClone(args ?? {}), this.opts.home?.() ?? NO_HOME, structuredClone(this.side));
      } catch (e) {
        throw refused(e);
      }
    });
  }

  private exportFile(): Promise<Blob> {
    return this.run(async () => {
      if (this.newer) throw new SharedDataError("view_only");
      // (no map backups: Home Assistant's exports have none either)
      return makeZip([[EXPORT_DOC, new TextEncoder().encode(houseText(this.data, this.home))]]);
    });
  }

  /** A file from exportFile (or the integration's own JSON backup). */
  private importFile(file: Blob): Promise<void> {
    return this.run(async () => {
      if (file.size > IMPORT_LIMITS.file) throw new SharedDataError("invalid", "too big");
      let text: string;
      try {
        // (only what's read is unpacked)
        const files = await readZip(file, { files: IMPORT_LIMITS.files, bytes: IMPORT_LIMITS.doc }, (name) => name === EXPORT_DOC);
        const doc = files.get(EXPORT_DOC);
        if (!doc) throw new SharedDataError("invalid", `no ${EXPORT_DOC} in the file`);
        text = new TextDecoder().decode(doc);
      } catch (e) {
        if (!(e instanceof ZipError) || e.message !== "not a zip") throw e instanceof ZipError ? new SharedDataError("invalid", e.message) : e;
        if (file.size > IMPORT_LIMITS.doc) throw new SharedDataError("invalid", "too big");
        text = await file.text(); // (a plain JSON file)
      }
      const got = parseHouse(text);
      if (got === "newer") throw new SharedDataError("invalid", "newer");
      const was = this.newer;
      this.newer = false;
      try {
        await this.keep(got.data, got.home);
      } catch (e) {
        this.newer = was;
        throw e;
      }
      if (was) this.tell();
      this.opts.imported?.();
    });
  }
}
