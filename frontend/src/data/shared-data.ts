// The house's SHARED data - the one way every Room Tiles reaches it, whatever
// keeps it: the Home Assistant integration, a Google Drive file, a file on the
// device, devices syncing on the local network (porting plan: "Shared data
// interface"). The dashboard is written against SharedData only, so where the
// data lives can change without touching it.
//
// Shared = the house's setup that every Room Tiles device of the house shows
// alike: rooms (names, hidden, order, boards, area lights choices), the tile
// catalog, maps + markers, photos, appliance / pool / robot profiles. An
// implementation that doesn't share (a file on this device only) still holds
// only this. NOT here: what each device keeps for itself (theme, language,
// keep the screen on, the layout it shows) and what the smart home works out
// on its own (area_lights' resolved lights, disabled entities, found devices,
// versions...) - that comes with the home, not with the shared data.
//
// Writes are EDITS - the integration's room_tiles actions by name, never "here
// is the whole document": the integration applies them itself; every other
// implementation applies them with the same rules ported to TS (MIRRORED with
// the Python, shared test vectors). Edits are also what merging several
// devices' (or offline) changes needs later.

import type { RoomTilesDoc } from "../types";
import type { Feature } from "../host/host";

/** The shared sections of the document. MIRRORED: custom_components/room_tiles/
 *  model.py RoomTilesData (minus `panels`: the ESP32 panels are Home Assistant
 *  only) - a change here must be made there too (shared-data.test.ts checks it). */
export const SHARED_SECTIONS = [
  "areas",
  "maps",
  "markers",
  "catalog",
  "settings",
  "photos",
  "appliances",
  "pools",
  "robots",
  "ignored",
] as const satisfies readonly (keyof RoomTilesDoc)[];
export type SharedSection = (typeof SHARED_SECTIONS)[number];

/** The house's shared data, as the dashboard reads it: as kept, with each
 *  photo tile also placed on its board (model.py client_dict - every
 *  implementation delivers it so). */
export type SharedDoc = Pick<RoomTilesDoc, SharedSection>;

/** The shared part of a whole feed document (the rest is the home's view). */
export function sharedPart(doc: Partial<RoomTilesDoc>): Partial<SharedDoc> {
  const out: Partial<SharedDoc> = {};
  for (const s of SHARED_SECTIONS) if (s in doc) (out as Record<string, unknown>)[s] = doc[s];
  return out;
}

/** The rest of a whole feed document: what the smart home works out (the
 *  home's view - versions, resolved area lights, found devices...). */
export function homePart(doc: Partial<RoomTilesDoc>): Partial<RoomTilesDoc> {
  const out: Record<string, unknown> = { ...doc };
  for (const s of SHARED_SECTIONS) delete out[s];
  return out as Partial<RoomTilesDoc>;
}

/** Every edit of the shared data, by the integration's action name
 *  (services.py async_register_services). Only these go through SharedData -
 *  an implementation refuses any other name. The value: the feature it needs
 *  (host.ts Feature) or null for every home.
 *  MIRRORED: custom_components/room_tiles/services.py (the setup edits) - a
 *  new edit there is added here, or the dashboard can't make it. */
export const EDITS = {
  // boards + tiles
  set_tile: null,
  clear_tile: null,
  move_tile: null,
  auto_board: null,
  // tile catalog
  catalog_add: null,
  catalog_remove: null,
  // rooms
  set_area: null,
  set_short_name: null,
  reset_short_names: null,
  accept_short_names: null,
  set_area_lights: null,
  set_area_light_entity: null,
  set_settings: null,
  // maps + markers
  add_marker: null,
  update_marker: null,
  remove_marker: null,
  set_markers: null,
  set_map: null,
  add_map: null,
  remove_map: null,
  order_maps: null,
  regenerate_maps: null,
  backup_map: null,
  restore_map_backup: null,
  delete_map_backup: null,
  // photos (a new photo with its picture: SharedData.addPhoto)
  set_photo: null,
  remove_photo: null,
  order_photos: null,
  // appliances, pools, robot vacuums
  set_appliance: "appliances",
  remove_appliance: "appliances",
  clear_appliance: "appliances",
  combine_appliances: "appliances",
  split_appliance: "appliances",
  set_pool: "pool",
  remove_pool: "pool",
  set_robot: "robots",
  remove_robot: "robots",
  ignore_device: null,
} as const satisfies Record<string, Feature | null>;
export type EditName = keyof typeof EDITS;

/** Questions about the shared data (an answer, nothing changes). */
export const QUERIES = { map_backups: null } as const satisfies Record<string, Feature | null>;
export type QueryName = keyof typeof QUERIES;

/** Room Tiles actions that are NOT shared data - they act on the home (the
 *  lights, the pool, a vacuum) and go to the smart home like any other action:
 *  area_lights, pool_set_target / pool_set_heater / pool_set_on, vacuum_queue.
 *  suggest_short_name is a rule (core/short-name.ts suggest), not data. */
export const HOME_ACTIONS = ["area_lights", "pool_set_target", "pool_set_heater", "pool_set_on", "vacuum_queue"] as const;

export function isEdit(name: string): name is EditName {
  return Object.prototype.hasOwnProperty.call(EDITS, name);
}

export function isQuery(name: string): name is QueryName {
  return Object.prototype.hasOwnProperty.call(QUERIES, name);
}

/** Why this device can only look (the screen says how to fix it):
 *  - signed_out: sign in to the house's account (Google Drive);
 *  - not_main: only the main device edits (a read-only listener);
 *  - newer: the shared data was saved by a newer Room Tiles - update the app;
 *  - older: where the data lives runs an older Room Tiles than this app
 *    needs (HA's) - update it there;
 *  - offline: can't reach where the data is (edits wait until back - later:
 *    kept and sent when back);
 *  - not_allowed: this user may not edit (e.g. an HA user without the right). */
export type ViewOnlyReason = "signed_out" | "not_main" | "newer" | "older" | "offline" | "not_allowed";

export interface SharedStatus {
  mode: "edit" | "view";
  /** set when mode is "view" */
  why?: ViewOnlyReason;
  /** ok: up to date; offline: can't reach it now; problem: it answered with an error */
  sync: "ok" | "offline" | "problem";
  /** when it was last known up to date (ms since 1970) */
  lastSync?: number;
  /** export / import of the whole shared data allowed here (HA: admins) */
  canExport: boolean;
  canImport: boolean;
}

/** An edit (or import) refused - code for the screen's words, message for logs. */
export class SharedDataError extends Error {
  constructor(
    readonly code: "view_only" | "not_allowed" | "unknown_edit" | "unsupported" | "invalid" | "offline" | "full" | "failed",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "SharedDataError";
  }
}

export interface SharedListener {
  /** the whole shared data, at the start and after every change (from this
   *  device or another) - the local Room Tiles updates from it. Not called
   *  while the data can't be read here (status why newer / older): the
   *  screen says what to update instead. */
  data(doc: SharedDoc): void;
  /** the mode / sync status changed */
  status?(status: SharedStatus): void;
}

/** A photo's picture, as the dashboard asks for it (photos.ts PhotoSize). */
export type PhotoPicture = "full" | "thumb" | "tile" | { fit: number };

/** Where the house's shared data lives. */
export interface SharedData {
  /** Delivers the shared data now (once known) and after every change, and
   *  status changes. Returns: stop. */
  subscribe(listener: SharedListener): () => void;

  /** The current status (also delivered to subscribers). */
  status(): SharedStatus;

  /** One edit. Resolves when it took effect here (the change also arrives
   *  through subscribe); some edits answer (e.g. add_map: the new map's id).
   *  Throws SharedDataError: view_only, not_allowed (not this user's - e.g.
   *  HA's admin-only actions), unknown_edit (not in EDITS), unsupported (this
   *  home lacks the edit's feature), invalid (the rules refused the data),
   *  offline, full (the house's storage is full - Google Drive), failed. */
  edit(name: EditName, data: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;

  /** Several edits saved together (one Save): `run` makes them with the
   *  `edit` it gets (never shared().edit - it waits for this), each seeing
   *  the ones before (add_map's answer: the new map's id for the next). A
   *  home that keeps the house itself keeps them all or none, and may run
   *  `run` again when another device saved first - so `run` only makes
   *  edits (anything else after it resolves). Home Assistant keeps each as
   *  it comes. Resolves to what `run` does; refusals as edit's. */
  batch<T>(run: (edit: SharedData["edit"]) => Promise<T>): Promise<T>;

  /** A question about the shared data (QUERIES). */
  query(name: QueryName, data: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;

  /** A new photo with its picture (a JPEG) - an edit like the others. Each
   *  picture is kept on its own, named by its content (photos.py file_name:
   *  <photo id>-<sha256 prefix>.jpg), so a sync only fetches the pictures it
   *  lacks. Resolves to the new photo's id; refusals: SharedDataError invalid
   *  with message = photos.py's error word (format / too_big / full / area). */
  addPhoto(jpeg: Blob, data: { area: string; name: string; crop: readonly number[] }): Promise<string>;

  /** An address the page can show a photo's picture from, at a size (a
   *  framed size shows `crop`). */
  photoUrl(file: string, size: PhotoPicture, crop?: readonly number[]): Promise<string>;

  /** The whole shared data as one file (versioned; photos included) - a
   *  backup, or to move to another sync method. Needs status().canExport. */
  exportFile(): Promise<Blob>;

  /** Replaces the whole shared data with a file from exportFile (the caller
   *  asked the user first). A file that isn't valid Room Tiles data, or is
   *  from a newer Room Tiles, changes nothing: SharedDataError invalid with
   *  message "newer" / "too_big" / "format" (not a copy) / what's wrong with
   *  the data. Needs status().canImport. */
  importFile(file: Blob): Promise<void>;

  /** Stops everything (the home closed). */
  close(): void;
}
