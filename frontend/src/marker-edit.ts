// Placing markers - the Layer Editor - on a VIEW: a map (one of its marker
// layers) or a room photo (its one layer). The same editing on both: a
// draft with undo / redo, select / box / the "Here:" row, drag, nudge,
// arrange, add with the entity picker, names / state view choices, Save =
// set_markers (docs/UI.md: undo / redo). Photo links (a pill that opens a
// photo - the same on maps and photos) are placed here too, the Map
// Editor's map links' way: the Link tool, a tap where it goes, then its
// settings (Opens, Label). Markers with `photo` in the draft, saved as
// set_markers' `photos`. What only a map has stays behind
// `view.kind === "map"`: the layer list and "+ Add layer", where a layer
// starts / ends, and the bounds refit after a save.
//
// A controller (lit ReactiveController) of the dashboard: it holds the
// editing state, the dashboard draws what it renders (the edit bar, the
// marker sheet, the Add picker) - so they sit in the dashboard's styles -
// and the dashboard keeps the screens around it (the map screen, asking
// about unsaved changes, where to go after).

import { html, nothing, type ReactiveController, type ReactiveControllerHost, type TemplateResult } from "lit";
import { ARRANGE_OPS, arrange, MAX_ADD, numbered, pointBox, ringLayout, type ArrangeOp } from "./arrange";
import { t, tn } from "./i18n";
import { areaAt, layersOf, MAX_LAYERS, photoLinkId, photoLinks, type MapData, type MapLayer, type MapMarker, type RtMap, type ViewChoice } from "./map";
import { mergeLayerRanges, mergeMarkers } from "./map-merge";
import { areaName, fullName } from "./picker";
import { fitBounds } from "./plan-model";
import { SheetDrag } from "./sheet-drag";
import type { ThemeName } from "./theme";
import type { HomeAssistant, PhotoData, RoomTilesDoc } from "./types";
import { toggle, touchNote, touchNoteShown, saveError } from "./ui";
import { shared } from "./data/current";

/** What markers are placed on: a map, or a room photo. */
export type EditView = { kind: "map"; map: MapData } | { kind: "photo"; photo: PhotoData };

/** A photo's one marker layer (model.py Photo.layers: LAYER_HOUSE). */
export const PHOTO_LAYER: MapLayer = { id: "house", name: "", min_zoom: 1 };

export function viewId(v: EditView): string {
  return v.kind === "map" ? v.map.id : v.photo.id;
}

/** The map or photo with this id. */
export function editViewOf(doc: RoomTilesDoc | undefined, id: string): EditView | undefined {
  const map = (doc?.maps as MapData[] | undefined)?.find((m) => m.id === id);
  if (map) return { kind: "map", map };
  const photo = doc?.photos?.find((p) => p.id === id);
  return photo ? { kind: "photo", photo } : undefined;
}

/** A view's markers as HA has them (a map's are in doc.markers, a photo's in
 *  the photo), and the photo links on it (kept in the linked photos' pins). */
export function savedMarkers(doc: RoomTilesDoc | undefined, id: string): MapMarker[] {
  const photo = doc?.photos?.find((p) => p.id === id);
  const own = photo ? photo.markers : ((doc?.markers as MapMarker[] | undefined) ?? []).filter((m) => m.map === id);
  return [...own, ...photoLinks(doc, id)];
}

/** A view's marker layers. */
export function viewLayers(v: EditView | undefined): MapLayer[] {
  if (!v) return layersOf(undefined);
  return v.kind === "map" ? layersOf(v.map) : [PHOTO_LAYER];
}

/** New markers' spots kept inside `box` (x0, y0, x1, y1), a marker's
 *  radius `r` in from its edges: the group moves in together (its shape
 *  kept); one bigger than the box: each spot pushed in. */
export function fitInside(spots: [number, number][], box: [number, number, number, number], r: number): [number, number][] {
  if (!spots.length) return spots;
  const [x0, y0, x1, y1] = [box[0] + r, box[1] + r, box[2] - r, box[3] - r];
  const xs = spots.map((p) => p[0]);
  const ys = spots.map((p) => p[1]);
  const shift = (lo: number, hi: number, min: number, max: number) => (hi - lo > max - min ? 0 : lo < min ? min - lo : hi > max ? max - hi : 0);
  const dx = shift(Math.min(...xs), Math.max(...xs), x0, x1);
  const dy = shift(Math.min(...ys), Math.max(...ys), y0, y1);
  const clamp = (v: number, min: number, max: number) => (max < min ? (min + max) / 2 : Math.min(max, Math.max(min, v)));
  return spots.map(([x, y]) => [clamp(x + dx, x0, x1), clamp(y + dy, y0, y1)]);
}

/** an undo / redo step of marker editing: the markers and the layers */
interface EditSnap {
  draft: MapMarker[];
  layers: MapLayer[];
}

/** placing markers: the draft (markers, and the layers - where each starts
 *  is set here), undo / redo snapshots of both. (base / baseLayers: the
 *  markers and layers when editing began - a save puts in only this
 *  editor's changes over what HA has by then: map-merge.ts) */
export interface EditSession {
  view: string; // the map's or photo's id
  kind: EditView["kind"];
  draft: MapMarker[];
  layers: MapLayer[];
  undo: EditSnap[];
  redo: EditSnap[];
  layer: string;
  next: number;
  base: MapMarker[];
  baseLayers: MapLayer[];
}

/** marker editing's tools (the map editor's tool bar, smaller) */
export type MarkerTool = "select" | "box" | "add" | "link";
const ADD_LAYER = "__add_layer"; // the layer list's "+ Add layer" entry
// (their words: layers.tool_<id> / layers.hint_<id>, read when drawn)
const MARKER_TOOLS: { id: MarkerTool; icon: string }[] = [
  { id: "select", icon: "mdi:cursor-default-outline" },
  { id: "box", icon: "mdi:selection-drag" },
  { id: "add", icon: "mdi:map-marker-plus-outline" },
  { id: "link", icon: "mdi:image-outline" }, // (room photos: a developer build only, until they're released)
];

const STORE_NAMES = "room-tiles:marker-names"; // the Names / State choices (this browser)
const STORE_STATES = "room-tiles:marker-states";

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode etc.: just not remembered */
  }
}

const viewChoice = (key: string): ViewChoice => (["map", "on", "off"].includes(load(key) ?? "") ? (load(key) as ViewChoice) : "map");

/** What the editor asks of the dashboard. */
export interface MarkerEditDeps {
  hass(): HomeAssistant | undefined;
  doc(): RoomTilesDoc | undefined;
  theme(): ThemeName;
  /** the <rt-map> the markers are on */
  rtMap(): RtMap | null;
  /** an entity's short name (the catalog's) */
  shortName(entity: string): string | undefined;
  /** the layer showing now on the map (a new session edits it) */
  shownLayer(): string | undefined;
  /** Add's area when no room is under the crosshair: the room zoomed into, the board you came from */
  fallbackArea(): string | undefined;
  /** a session began (the dashboard closes a marker's pop-up) */
  started(): void;
  /** Cancel: leave editing - the dashboard asks about unsaved changes */
  cancel(): void;
  /** a map's layer settings (the map editor's Map settings, at the layers) */
  openLayerSettings(): void;
}

export class MarkerEditor implements ReactiveController {
  private _session?: EditSession;
  private _saving = false; // (a save under way: no edits meanwhile - they'd be lost)
  private _sel: string[] = []; // selected markers
  private _stack?: string[]; // the "Here:" row: markers under the last tap
  private _tool: MarkerTool = "select"; // box: a drag draws a selection box; add: the crosshair
  private _crossArea?: string | null; // the area under the Add crosshair
  private _adding = false; // the Add picker
  private _addArea?: string; // the area the Add picker starts with
  private _pickArea?: string; // the picker's area, as last set by hand (kept while the page is open - other photos and maps too)
  private _names: ViewChoice = viewChoice(STORE_NAMES);
  private _states: ViewChoice = viewChoice(STORE_STATES);
  private _touchNote = touchNoteShown(); // "best on a tablet or computer" (phones)
  private _nudgeTimer?: number;
  private _lastSel: string[] = this._sel;
  private _editMapCache?: { base: MapData; layers: MapLayer[]; out: MapData };
  /** the marker sheet can be dragged out of the way by its title row */
  readonly sheetDrag: SheetDrag;

  constructor(
    private host: ReactiveControllerHost & { renderRoot: ParentNode },
    private deps: MarkerEditDeps,
  ) {
    host.addController(this);
    this.sheetDrag = new SheetDrag(host, "room-tiles:sheet-markers");
  }

  // ---- state (each change redraws the dashboard) ----------------------------------

  get session(): EditSession | undefined {
    return this._session;
  }
  private set session(v: EditSession | undefined) {
    this._session = v;
    this.host.requestUpdate();
  }
  get saving(): boolean {
    return this._saving;
  }
  /** the selection box's "Select more": a tap adds / removes a marker (off
   *  again once nothing is selected) */
  get more(): boolean {
    if (!this._sel.length) this._more = false;
    return this._more;
  }

  set more(v: boolean) {
    this._more = v;
    this.host.requestUpdate();
  }

  private _more = false;

  get sel(): string[] {
    return this._sel;
  }
  set sel(v: string[]) {
    this._sel = v;
    this.host.requestUpdate();
  }
  get stack(): string[] | undefined {
    return this._stack;
  }
  set stack(v: string[] | undefined) {
    this._stack = v;
    this.host.requestUpdate();
  }
  get tool(): MarkerTool {
    return this._tool;
  }
  set tool(v: MarkerTool) {
    this._tool = v;
    this.host.requestUpdate();
  }
  set crossArea(v: string | null | undefined) {
    this._crossArea = v;
    this.host.requestUpdate();
  }
  get adding(): boolean {
    return this._adding;
  }
  set adding(v: boolean) {
    this._adding = v;
    this.host.requestUpdate();
  }
  get names(): ViewChoice {
    return this._names;
  }
  get states(): ViewChoice {
    return this._states;
  }
  /** unsaved changes */
  get changed(): boolean {
    return !!this._session?.undo.length;
  }

  hostUpdate(): void {
    // the "Here:" row shows any selection - one it doesn't cover
    // (Shift-click, Select all...) becomes the row
    if (this._sel === this._lastSel) return;
    this._lastSel = this._sel;
    const st = this._stack;
    if (this._session && this._sel.length && !(st && this._sel.every((id) => st.includes(id)))) this._stack = [...this._sel];
  }

  // ---- a session -----------------------------------------------------------------

  /** Start placing markers on `view` (on layer `want`, else the one showing).
   *  `suit`: a zoom that doesn't suit the layer (e.g. a Map tile's room
   *  view) goes to where the layer starts. */
  start(view: EditView, want?: string, suit = true): void {
    const id = viewId(view);
    const draft = savedMarkers(this.deps.doc(), id).map((m) => ({ ...m }));
    const layers = viewLayers(view).map((l) => ({ ...l }));
    const pick = want ?? this.deps.shownLayer();
    const own = view.kind === "map" ? view.map.layers ?? [] : [];
    const layer = pick && own.some((l) => l.id === pick) ? pick : own[0]?.id ?? PHOTO_LAYER.id;
    this.session = {
      view: id,
      kind: view.kind,
      draft,
      layers,
      undo: [],
      redo: [],
      layer,
      next: 1,
      base: draft.map((m) => ({ ...m })),
      baseLayers: layers.map((l) => ({ ...l })),
    };
    this.deps.started();
    if (suit && view.kind === "map") void this.host.updateComplete.then(() => this.deps.rtMap()?.suitLayer(layer));
  }

  /** Leave editing (changes dropped). */
  end(): void {
    this._session = undefined;
    this._sel = [];
    this._stack = undefined;
    this._tool = "select";
    this._adding = false;
    this.host.requestUpdate();
  }

  /** The layer to edit (a map's). */
  setLayer(id: string): void {
    if (this._session) this.session = { ...this._session, layer: id };
  }

  /** One undoable step: snapshot, then change a copy of the draft. */
  change(fn: (draft: MapMarker[]) => MapMarker[] | void): void {
    const ed = this._session;
    if (!ed || this._saving) return;
    const copy = ed.draft.map((m) => ({ ...m }));
    const out = fn(copy) ?? copy;
    this.session = { ...ed, draft: out, undo: [...ed.undo, { draft: ed.draft, layers: ed.layers }].slice(-100), redo: [] };
  }

  /** Markers dragged on the map. */
  moved(ids: string[], dx: number, dy: number): void {
    const set = new Set(ids);
    this.change((d) => d.map((m) => (set.has(m.id) ? { ...m, x: m.x + dx, y: m.y + dy } : m)));
  }

  /** Where layer `id` starts / ends (its zoom range; null end: no end) -
   *  an undoable step of the draft. Layers overlap freely; a start stays
   *  under its end, an end above its start. (A map's.) */
  private _setLayerRange(id: string, patch: { min_zoom?: number; max_zoom?: number | null }): void {
    const ed = this._session;
    const l = ed?.layers.find((x) => x.id === id);
    if (!ed || !l || this._saving) return;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    let min = l.min_zoom;
    let max = l.max_zoom ?? null;
    if (patch.min_zoom !== undefined && Number.isFinite(patch.min_zoom)) min = r2(Math.min(max ?? 20, 20, Math.max(0.25, patch.min_zoom)) - (max != null && patch.min_zoom >= max ? 0.05 : 0));
    if (patch.max_zoom !== undefined) max = patch.max_zoom == null || !Number.isFinite(patch.max_zoom) ? null : r2(Math.max(min + 0.05, Math.min(40, patch.max_zoom)));
    if (min === l.min_zoom && max === (l.max_zoom ?? null)) return;
    const layers = ed.layers.map((x) => (x.id === id ? { ...x, min_zoom: min, max_zoom: max } : x));
    this.session = { ...ed, layers, undo: [...ed.undo, { draft: ed.draft, layers: ed.layers }].slice(-100), redo: [] };
  }

  /** The open map with the draft's layers (rt-map: the zoom box, warnings) -
   *  the same object while nothing changed. */
  editMap(map: MapData): MapData {
    const ed = this._session;
    if (!ed || ed.view !== map.id) return map;
    const c = this._editMapCache;
    if (c && c.base === map && c.layers === ed.layers) return c.out;
    const out = { ...map, layers: ed.layers };
    this._editMapCache = { base: map, layers: ed.layers, out };
    return out;
  }

  undo(): void {
    const ed = this._session;
    if (!ed?.undo.length || this._saving) return;
    const prev = ed.undo[ed.undo.length - 1];
    this.session = { ...ed, draft: prev.draft, layers: prev.layers, undo: ed.undo.slice(0, -1), redo: [...ed.redo, { draft: ed.draft, layers: ed.layers }] };
  }

  redo(): void {
    const ed = this._session;
    if (!ed?.redo.length || this._saving) return;
    const next = ed.redo[ed.redo.length - 1];
    this.session = { ...ed, draft: next.draft, layers: next.layers, redo: ed.redo.slice(0, -1), undo: [...ed.undo, { draft: ed.draft, layers: ed.layers }] };
  }

  deleteSelected(): void {
    if (!this._sel.length) return;
    const sel = new Set(this._sel);
    const stack = this._stack;
    const at = stack && this._sel.length === 1 ? stack.indexOf(this._sel[0]) : -1;
    this.change((d) => d.filter((m) => !sel.has(m.id)));
    this.sel = [];
    if (stack) {
      // the "Here:" row stays without it, the next one selected (as in the Map Editor)
      const left = stack.filter((id) => !sel.has(id));
      this.stack = left.length ? left : undefined;
      if (at >= 0 && left.length) this.sel = [left[Math.min(at, left.length - 1)]];
    }
  }

  /** Every marker on the view's edited layer that's showing (Select all). */
  selectAll(): void {
    this.sel = this.deps.rtMap()?.visibleMarkerIds() ?? [];
  }

  /** Nudge the selected markers whole units of the view (map units / the
   *  photo's pixels) - the Map Editor's arrows, the arrow keys: one marker
   *  lands exactly on another. `again`: held, part of the same undo step. */
  nudge(dx: number, dy: number, again = false, times = 1): void {
    const ed = this._session;
    if (!ed || !this._sel.length || this._saving) return;
    const sel = new Set(this._sel);
    const move = (d: MapMarker[]) => d.map((m) => (sel.has(m.id) ? { ...m, x: Math.round(m.x) + dx * times, y: Math.round(m.y) + dy * times } : m));
    if (!again) this.change(move);
    else this.session = { ...ed, draft: move(ed.draft) };
  }

  /** Save the markers (and, on a map, where the layers start). `stay`: the
   *  Save changes button - editing goes on (new markers get their ids from
   *  HA first); else (leaving, after "Save your changes?") the editor ends.
   *  True: saved. */
  async save(stay = false): Promise<boolean> {
    const ed = this._session;
    const hass = this.deps.hass();
    if (!ed || !hass || this._saving) return false;
    const doc = this.deps.doc();
    // this editor's changes over what HA has now (another dashboard's or a
    // panel's meanwhile stay)
    const current = savedMarkers(doc, ed.view);
    // (a layer deleted meanwhile in Map settings: its markers go to the
    // map's first layer - never a save that can't succeed)
    const now = editViewOf(doc, ed.view);
    const layerIds = new Set(viewLayers(now).map((l) => l.id));
    const firstLayer = viewLayers(now)[0]?.id ?? PHOTO_LAYER.id;
    const merged = mergeMarkers(ed.base, ed.draft, current);
    const markers = merged
      .filter((m) => !m.photo)
      .map((m) => ({
        ...(m.id.startsWith("new-") ? {} : { id: m.id }), // new ones get their id from HA
        entity: m.entity,
        x: Math.round(m.x),
        y: Math.round(m.y),
        layer: layerIds.has(m.layer) ? m.layer : firstLayer,
        show_name: m.show_name,
      }));
    // the photo links (a photo deleted meanwhile: its link goes)
    const photos = merged
      .filter((m) => m.photo && doc?.photos?.some((p) => p.id === m.photo))
      .map((m) => ({ photo: m.photo!, x: Math.round(m.x), y: Math.round(m.y), layer: layerIds.has(m.layer) ? m.layer : firstLayer, label: m.label ?? "" }));
    this._saving = true;
    this.host.requestUpdate();
    const fields: Record<string, unknown> = {};
    if (now?.kind === "map") {
      // the whole-map view takes in every marker: refit the bounds as the
      // Map Editor's Save does - bigger when one went outside, smaller
      // again when it came back in
      const map = now.map;
      const bounds = fitBounds(map, [...markers, ...photos].map((m) => [m.x, m.y] as [number, number]));
      if (bounds.some((v, i) => v !== map.bounds[i])) fields.bounds = bounds;
      // where the layers start (set here) - names / order / adding stay in
      // Map settings: only the ranges changed here, into HA's layers now
      const layers = mergeLayerRanges(ed.baseLayers, ed.layers, layersOf(map));
      if (layers && JSON.stringify(layers) !== JSON.stringify(layersOf(map))) fields.layers = layers;
    }
    try {
      // (one save: the markers and the map's fit together)
      await shared().batch(async (edit) => {
        await edit("set_markers", { map: ed.view, markers, photos });
        if (Object.keys(fields).length) await edit("set_map", { map: ed.view, ...fields });
      });
      if (stay) {
        // go on editing the saved markers: same layer, tool, view; the
        // selection / "Here:" row keep the markers that kept their ids
        const tool = this._tool;
        const sel = this._sel;
        const stack = this._stack;
        // (the new document arrived before the saves answered - Room Tiles
        // sends it while handling them: nothing more to wait for)
        const fresh = editViewOf(this.deps.doc(), ed.view);
        if (!fresh || this._session?.view !== ed.view) return true;
        const ids = new Set(savedMarkers(this.deps.doc(), ed.view).map((m) => m.id));
        this.start(fresh, ed.layer, false);
        this._tool = tool;
        this._sel = sel.filter((id) => ids.has(id));
        const left = stack?.filter((id) => ids.has(id));
        this._stack = left?.length ? left : undefined;
        return true;
      }
      this.end();
      return true;
    } catch (err) {
      alert(t("panel.err_save_map", { error: saveError(err) }));
      return false;
    } finally {
      this._saving = false;
      this.host.requestUpdate();
    }
  }

  // ---- adding ----------------------------------------------------------------------

  /** Add: the picker starts with the area last set in it by hand (while
   *  the page is open); else the area of the map room under the circle (where the
   *  markers go), else the dashboard's fallback; on a photo, the photo's area. */
  private _startAdd(view: EditView): void {
    if (this._pickArea !== undefined) {
      this._addArea = this._pickArea;
    } else if (view.kind === "photo") {
      this._addArea = view.photo.area;
    } else {
      const [x, y] = this.deps.rtMap()?.viewCenter() ?? [0, 0];
      this._addArea = areaAt(view.map, x, y) ?? this.deps.fallbackArea();
    }
    this.adding = true;
  }

  /** Insert: the first marker on the dotted circle, the rest in rings
   *  around it (ringLayout) - all selected; one undo step. The Add tool
   *  stays: the next ones go in next (Select to fine-tune). */
  private _addMarkers(entities: string[]): void {
    const ed = this._session;
    const rtMap = this.deps.rtMap();
    if (!ed || !entities.length || this._saving) return;
    const [x, y] = rtMap?.viewCenter() ?? [0, 0];
    const size = rtMap?.markerSize() ?? 0;
    // inside what they're placed on: a photo's part on screen and on the
    // panels (the rest can't be seen or dragged here), a map's bounds
    const view = editViewOf(this.deps.doc(), ed.view);
    const cam = rtMap?.camera();
    let box: [number, number, number, number] | undefined = view?.kind === "map" ? view.map.bounds : undefined;
    if (view?.kind === "photo" && cam && rtMap) {
      const [x0, y0, x1, y1] = rtMap.photoBox();
      box = [Math.max(cam.x, x0), Math.max(cam.y, y0), Math.min(cam.x + cam.w, x1), Math.min(cam.y + cam.h, y1)];
    }
    const ring = ringLayout(entities.length, x, y, size) as [number, number][];
    const spots = box ? fitInside(ring, box, size / 2) : ring;
    const added: MapMarker[] = entities.map((entity, i) => ({
      id: `new-${ed.next + i}`,
      map: ed.view,
      entity,
      x: Math.round(spots[i][0]),
      y: Math.round(spots[i][1]),
      layer: ed.layer,
      show_name: false,
    }));
    this.change((d) => [...d, ...added]);
    this._session = { ...this._session!, next: ed.next + added.length };
    this._adding = false;
    this._sel = added.map((m) => m.id);
    this.host.requestUpdate();
  }

  /** The photos a link on this view may open: every other photo, the ones
   *  already linked here left out (but `keep`'s) - this area's first. */
  private _linkable(ed: EditSession, keep?: string): PhotoData[] {
    const doc = this.deps.doc();
    const linked = new Set(ed.draft.filter((m) => m.photo && m.photo !== keep).map((m) => m.photo));
    const view = editViewOf(doc, ed.view);
    const here = view?.kind === "photo" ? view.photo.area : this._crossArea ?? undefined;
    const list = (doc?.photos ?? []).filter((p) => p.id !== ed.view && !linked.has(p.id));
    return [...list.filter((p) => p.area === here), ...list.filter((p) => p.area !== here)];
  }

  /** The Link tool's tap (rt-map "place"): a link to the first photo it may
   *  open (its settings pick another), selected; the tool stays for the
   *  next - as the Map Editor's Link. One undo step. */
  place(x: number, y: number): void {
    const ed = this._session;
    if (!ed || this._tool !== "link" || this._saving) return;
    const photo = this._linkable(ed)[0];
    if (!photo) return; // (the hint line says to add another photo)
    const id = photoLinkId(photo.id);
    this.change((d) => [...d, { id, map: ed.view, entity: "", x: Math.round(x), y: Math.round(y), layer: ed.layer, show_name: true, photo: photo.id, label: "" }]);
    this._sel = [id];
    this._stack = [id];
    this.host.requestUpdate();
  }

  /** A link's settings: the photo it opens (its id goes with it). */
  private _setLinkPhoto(id: string, photo: string): void {
    const next = photoLinkId(photo);
    this.change((d) => d.map((m) => (m.id === id ? { ...m, id: next, photo } : m)));
    this._sel = this._sel.map((x) => (x === id ? next : x));
    this._stack = this._stack?.map((x) => (x === id ? next : x));
    this.host.requestUpdate();
  }

  // ---- drawing ---------------------------------------------------------------------

  private _name(entity: string): string {
    return this.deps.shortName(entity) ?? fullName(this.deps.hass(), entity);
  }

  /** A marker's name in the editor: its entity's, a photo link's photo's. */
  private _label(m: MapMarker): string {
    return m.photo ? m.label || (this.deps.doc()?.photos?.find((p) => p.id === m.photo)?.name ?? "") : this._name(m.entity);
  }

  private _renderNudge(): TemplateResult {
    const stop = () => window.clearTimeout(this._nudgeTimer);
    const arrow = (dx: number, dy: number, icon: string, label: string) =>
      html`<button
        class="icon nudge"
        aria-label=${label}
        title=${label}
        @pointerdown=${(e: PointerEvent) => {
          e.preventDefault();
          this.nudge(dx, dy);
          stop();
          let n = 0;
          const again = () => {
            n++;
            this.nudge(dx, dy, true, n < 20 ? 1 : n < 40 ? 2 : 4);
            this._nudgeTimer = window.setTimeout(again, 60);
          };
          this._nudgeTimer = window.setTimeout(again, 400);
        }}
        @pointerup=${stop}
        @pointerleave=${stop}
        @pointercancel=${stop}
        @contextmenu=${(e: Event) => e.preventDefault()}
      >
        <ha-icon icon=${icon}></ha-icon>
      </button>`;
    return html`<div class="setting">
      <span class="label">${t("editor.nudge")}</span>
      <span class="nudges">
        ${arrow(-1, 0, "mdi:arrow-left", t("editor.left"))}${arrow(0, -1, "mdi:arrow-up", t("editor.up"))}${arrow(0, 1, "mdi:arrow-down", t("editor.down"))}${arrow(1, 0, "mdi:arrow-right", t("editor.right"))}
      </span>
    </div>`;
  }

  /** Settings for the selection (one marker or several); nothing selected: nothing. */
  renderSheet(): TemplateResult | typeof nothing {
    const ed = this._session;
    if (!ed || !this._sel.length) return nothing;
    const chosen = ed.draft.filter((m) => this._sel.includes(m.id));
    if (!chosen.length) return nothing;
    const one = chosen.length === 1 ? chosen[0] : undefined;
    const sel = new Set(this._sel);
    const set = (patch: Partial<MapMarker>) => this.change((d) => d.map((m) => (sel.has(m.id) ? { ...m, ...patch } : m)));
    const sameLayer = chosen.every((m) => m.layer === chosen[0].layer) ? chosen[0].layer : "";
    const allNamed = chosen.every((m) => m.show_name);
    const links = chosen.every((m) => m.photo); // (photo links: always named)
    const linkArea = one?.photo ? this.deps.doc()?.photos?.find((p) => p.id === one.photo)?.area : undefined;
    return html`
      <div class="sheet" role="dialog" aria-label=${t("layers.selected_markers")} style=${this.sheetDrag.style}>
        <div class="sheet-head" @pointerdown=${this.sheetDrag.down} @dblclick=${this.sheetDrag.reset}>
          <ha-icon class="grip" icon="mdi:drag"></ha-icon>
          <div>
            <div class="sheet-title">${one ? this._label(one) : tn("layers.n_selected", chosen.length)}</div>
            ${one
              ? html`<div class="hint">
                  ${one.photo ? t("photos.link_to", { area: linkArea ? areaName(this.deps.hass(), this.deps.doc(), linkArea) : "" }) : fullName(this.deps.hass(), one.entity)}
                </div>`
              : nothing}
          </div>
        </div>
        ${chosen.length > 1 ? this._renderArrange() : nothing}
        <div class="group">
        <div class="group-head">
          <ha-icon icon=${one?.photo ? "mdi:image-outline" : "mdi:map-marker-outline"}></ha-icon>${one?.photo ? t("photos.link") : one ? t("layers.marker") : t("layers.markers")}
        </div>
        ${ed.kind === "map"
          ? html`<div class="setting">
              <span class="label">${t("layers.layer")}</span>
              <select @change=${(e: Event) => set({ layer: (e.target as HTMLSelectElement).value })}>
                ${sameLayer ? nothing : html`<option value="" selected disabled>${t("editor.mixed")}</option>`}
                ${ed.layers.map((l) => html`<option value=${l.id} ?selected=${l.id === sameLayer}>${l.name}</option>`)}
              </select>
            </div>`
          : nothing}
        ${one?.photo ? this._renderLinkFields(ed, one) : nothing}
        ${links
          ? nothing
          : html`<div class="setting">
              <span class="label">${one ? t("layers.show_its_name") : t("layers.show_names")}</span>
              ${toggle(allNamed, (on) => set({ show_name: on }), t("layers.show_names"), this.deps.theme())}
            </div>`}
        ${this._renderNudge()}
        </div>
        <div class="sheet-foot">
          <button class="danger" @click=${() => this.deleteSelected()}>
            <ha-icon icon="mdi:delete"></ha-icon> ${one?.photo ? t("photos.delete_link") : one ? t("layers.delete_marker") : t("layers.delete_n", { n: chosen.length })}
          </button>
          <button
            class="pill ${this.more ? "on" : ""}"
            data-tip="select-more"
            title=${t("editor.select_more_tip")}
            aria-pressed=${this.more}
            @click=${() => (this.more = !this.more)}
          >
            <ha-icon icon="mdi:selection-multiple"></ha-icon> ${t("editor.select_more")}
          </button>
          <button class="pill primary" title=${t("editor.done_selection")} @click=${() => (this.sel = [])}>${t("common.done")}</button>
        </div>
      </div>
    `;
  }

  /** Group actions on the selected markers: align to the FIRST selected,
   *  space evenly. One undo step; the selection stays. */
  private _renderArrange(): TemplateResult {
    const ids = [...this._sel];
    const run = (op: ArrangeOp) =>
      this.change((d) => {
        const picked = ids.map((id) => d.find((m) => m.id === id)).filter((m): m is MapMarker => !!m);
        const moves = arrange(picked.map((m) => pointBox(m.x, m.y)), op);
        picked.forEach((m, k) => {
          m.x += moves[k].dx;
          m.y += moves[k].dy;
        });
      });
    return html`<div class="arrange" role="group" aria-label=${t("editor.arrange")}>
      ${ARRANGE_OPS.filter((a) => ids.length >= a.min).map(
        (a) => html`<button class="arrange-btn" title=${a.title} @click=${() => run(a.op)}>
          <ha-icon icon=${a.icon}></ha-icon> ${a.label}
        </button>`,
      )}
      <div class="arrange-note">${t("layers.arrange_note")}</div>
    </div>`;
  }

  /** "Starts at [2]x  Ends at [ ]x" - the edited layer's zoom range (it
   *  shows from its start to its end; no end: on and on). A map's. */
  private _renderLayerStart(ed: EditSession): TemplateResult {
    const l = ed.layers.find((x) => x.id === ed.layer);
    if (!l) return html``;
    const rtMap = this.deps.rtMap();
    return html`<label class="viewchoice" data-tip="layer-range" title=${t("layers.starts_tip", { name: l.name })}>
        <span>${t("layers.starts_label")}</span>
        <input
          class="zoomin"
          type="number"
          inputmode="decimal"
          min="0.25"
          step="0.25"
          aria-label=${t("layers.starts_aria", { name: l.name })}
          .value=${String(l.min_zoom)}
          @change=${(e: Event) => {
            const input = e.target as HTMLInputElement;
            this._setLayerRange(l.id, { min_zoom: Number(input.value) });
            const now = this._session?.layers.find((x) => x.id === l.id)?.min_zoom ?? l.min_zoom;
            input.value = String(now);
            // see it where it now starts (as picking a layer does)
            if (now !== l.min_zoom) rtMap?.zoomTo(now);
          }}
        />
        <span>x</span>
      </label>
      <label class="viewchoice" title=${t("layers.ends_tip", { name: l.name })}>
        <span>${t("layers.ends_label")}</span>
        <input
          class="zoomin"
          type="number"
          inputmode="decimal"
          min="0.25"
          step="0.25"
          placeholder=${t("layers.ends_none")}
          aria-label=${t("layers.ends_aria", { name: l.name })}
          .value=${l.max_zoom == null ? "" : String(l.max_zoom)}
          @change=${(e: Event) => {
            const input = e.target as HTMLInputElement;
            const v = input.value.trim();
            this._setLayerRange(l.id, { max_zoom: v === "" ? null : Number(v) });
            const now = this._session?.layers.find((x) => x.id === l.id)?.max_zoom;
            input.value = now == null ? "" : String(now);
          }}
        />
        <span>x</span>
      </label>`;
  }

  /** "Names: [Map | On | Off]" - a view choice (this browser). */
  private _viewChoice(label: string, title: string, value: ViewChoice, set: (v: ViewChoice) => void): TemplateResult {
    return html`<label class="viewchoice" title=${title}>
      <span>${t("layers.choice_label", { label })}</span>
      <select aria-label=${label} @change=${(e: Event) => set((e.target as HTMLSelectElement).value as ViewChoice)}>
        ${(
          [
            ["map", t("layers.view_map")],
            ["on", t("layers.view_on")],
            ["off", t("layers.view_off")],
          ] as const
        ).map(([v, l]) => html`<option value=${v} ?selected=${value === v}>${l}</option>`)}
      </select>
    </label>`;
  }

  /** The edit bar (under the top bar) and the line under it. `lead`: the
   *  screen's own first item (a photo's Photo settings). */
  renderBar(view: EditView, lead?: TemplateResult): TemplateResult {
    const ed = this._session!;
    const map = view.kind === "map" ? view.map : undefined;
    return html`
      <div class="editbar">
        ${lead ?? nothing}
        ${map
          ? html`<select
                aria-label=${t("layers.layer_to_edit")}
                @change=${(e: Event) => {
                  const sel = e.target as HTMLSelectElement;
                  const id = sel.value;
                  if (id === ADD_LAYER) {
                    // its last entry: Map settings, at the layers (framed)
                    sel.value = ed.layer;
                    this.deps.openLayerSettings();
                    return;
                  }
                  this.setLayer(id);
                  // start at the zoom where that layer shows
                  const layer = (map.layers ?? []).find((l) => l.id === id);
                  if (layer) this.deps.rtMap()?.zoomTo(layer.min_zoom);
                }}
              >
                ${layersOf({ ...map, layers: ed.layers }).map((l) => html`<option value=${l.id} ?selected=${l.id === ed.layer}>${t("layers.layer_option", { name: l.name })}</option>`)}
                ${layersOf({ ...map, layers: ed.layers }).length < MAX_LAYERS ? html`<option value=${ADD_LAYER}>${t("map.add_layer")}</option>` : nothing}
              </select>
              ${this._renderLayerStart(ed)}`
          : nothing}
        <div class="modes" role="toolbar" aria-label=${t("editor.tools")}>
          ${MARKER_TOOLS.map(
            (tool) => html`<button
              class="mode ${this._tool === tool.id ? "on" : ""}"
              data-tip=${`tool-${tool.id}`}
              title=${t(`layers.tool_${tool.id}`)}
              aria-pressed=${this._tool === tool.id}
              @click=${() => (this.tool = tool.id)}
            >
              <ha-icon icon=${tool.icon}></ha-icon>
            </button>`,
          )}
        </div>
        <button class="layout" title=${t("editor.undo_tip")} ?disabled=${!ed.undo.length} @click=${() => this.undo()}><ha-icon icon="mdi:undo"></ha-icon></button>
        <button class="layout" title=${t("editor.redo_tip")} ?disabled=${!ed.redo.length} @click=${() => this.redo()}><ha-icon icon="mdi:redo"></ha-icon></button>
        ${this._viewChoice(t("layers.names"), t("layers.names_tip"), this._names, (v) => {
          this._names = v;
          store(STORE_NAMES, v);
          this.host.requestUpdate();
        })}
        ${this._viewChoice(t("layers.state"), t("layers.state_tip"), this._states, (v) => {
          this._states = v;
          store(STORE_STATES, v);
          this.host.requestUpdate();
        })}
        <span class="grow"></span>
        <button class="pill" @click=${() => this.deps.cancel()}>${t("common.cancel")}</button>
        <button class="pill primary" data-tip="save" ?disabled=${!ed.undo.length || this._saving} @click=${() => this.save(true)}>${t("common.save_changes")}</button>
      </div>
      ${this._renderContext(view, ed)}
      ${this._touchNote
        ? touchNote(() => {
            this._touchNote = false;
            this.host.requestUpdate();
          })
        : nothing}
    `;
  }

  /** The line under the bar, like the map editor's: the tool and what it does. */
  private _renderContext(view: EditView, ed: EditSession): TemplateResult {
    const tool = MARKER_TOOLS.find((x) => x.id === this._tool)!;
    const adding = tool.id === "add";
    const hass = this.deps.hass();
    // the area a new marker goes in: on a photo, the photo's
    const area = view.kind === "photo" ? view.photo.area : this._crossArea;
    return html`<div class="context">
      <span class="tool-name"><ha-icon icon=${tool.icon}></ha-icon>${t(`layers.tool_${tool.id}`)}</span>
      ${(tool.id === "select" || tool.id === "box") && this._stack?.length && this._sel.every((id) => this._stack!.includes(id))
        ? // what's under the last tap - one marker or several on top of each other (the Map Editor's row)
          html`<span class="stack" role="group" aria-label=${t("editor.here")}>
            <span class="stack-label">${t("editor.here_label")}</span>
            <span class="stack-items">${(() => {
              const ids = this._stack!.filter((id) => ed.draft.some((m) => m.id === id));
              // all of them selected again (after narrowing to one)
              const all = ids.length > 1 && ids.every((id) => this._sel.includes(id));
              const allBtn =
                ids.length > 1
                  ? html`<button class="pill all ${all ? "on" : ""}" aria-pressed=${all} @click=${() => (this.sel = [...ids])}>${t("editor.all_n", { n: ids.length })}</button>`
                  : nothing;
              const labels = numbered(ids.map((id) => this._label(ed.draft.find((m) => m.id === id)!)));
              return [
                allBtn,
                ...ids.map((id, k) => {
                  const on = this._sel.includes(id);
                  return html`<button class="pill ${on ? "on" : ""}" aria-pressed=${on} @click=${() => (this.sel = [id])}>${labels[k]}</button>`;
                }),
              ];
            })()}</span>
          </span>`
        : html`<span class="hint">${tool.id === "link" && !this._linkable(ed).length ? t("layers.no_photo_to_link") : t(view.kind === "photo" && adding ? "layers.hint_add_photo" : `layers.hint_${tool.id}`)}</span>`}
      ${adding
        ? html`<span class="area-at">${area ? areaName(hass, this.deps.doc(), area) : t("layers.no_area_here")}</span>
            <button class="pill primary" data-tip="insert" title=${t("tips.markers.insert")} @click=${() => this._startAdd(view)}>${t("layers.insert_here")}</button>
`
        : nothing}
    </div>`;
  }

  /** Add's entity picker (while open). */
  renderPicker(): TemplateResult | typeof nothing {
    const ed = this._session;
    if (!this._adding || !ed) return nothing;
    return html`<rt-entity-picker
      .hass=${this.deps.hass()}
      .doc=${this.deps.doc()}
      .area=${this._addArea}
      .forMap=${true}
      .multiple=${true}
      .max=${MAX_ADD}
      .placed=${new Set(ed.draft.filter((m) => m.map === ed.view && m.layer === ed.layer && !m.photo).map((m) => m.entity))}
      heading=${t("picker.add_markers")}
      @pick-many=${(e: CustomEvent) => this._addMarkers(e.detail.entities)}
      @area-filter=${(e: CustomEvent) => (this._pickArea = e.detail.value)}
      @close=${() => (this.adding = false)}
    ></rt-entity-picker>`;
  }

  /** A photo link's settings, the Map Editor's link fields: Opens (the
   *  photos by area; one already linked here can't be picked) and Label
   *  (none: the photo's name). */
  private _renderLinkFields(ed: EditSession, link: MapMarker): TemplateResult {
    const doc = this.deps.doc();
    const photos = this._linkable(ed, link.photo);
    const areas = [...new Set(photos.map((p) => p.area))];
    const name = doc?.photos?.find((p) => p.id === link.photo)?.name ?? "";
    return html`
      <div class="setting">
        <span class="label">${t("editor.opens")}</span>
        <select @change=${(e: Event) => this._setLinkPhoto(link.id, (e.target as HTMLSelectElement).value)}>
          ${areas.map(
            (a) => html`<optgroup label=${areaName(this.deps.hass(), doc, a)}>
              ${photos.filter((p) => p.area === a).map((p) => html`<option value=${p.id} ?selected=${p.id === link.photo}>${p.name}</option>`)}
            </optgroup>`,
          )}
        </select>
      </div>
      <div class="setting">
        <span class="label">${t("editor.label")}</span>
        <input
          type="text"
          placeholder=${name}
          .value=${link.label ?? ""}
          @change=${(e: Event) => {
            const label = (e.target as HTMLInputElement).value.trim();
            this.change((d) => d.map((m) => (m.id === link.id ? { ...m, label } : m)));
          }}
        />
      </div>
    `;
  }
}
