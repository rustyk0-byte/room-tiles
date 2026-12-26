// Room Tiles dashboard: the "Room Tiles" sidebar panel.
//
// First version: area picker + the area's tile grid (5x2 or 6x3), live from
// the integration's websocket feed, tiles controlling real entities.
// Map, editing and the map editor come next (see docs/DESIGN.md).

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { feature, featureDoc, homeKey, homeName, host, staticBase } from "./host/host";
import { canSavePins, forgetPins, hasSavedPins, loadPin, savePin } from "./pin-store";
import { haSharedData } from "./data/ha-shared";
import { setShared, shared } from "./data/current";
import type { SharedData, SharedDoc, SharedStatus } from "./data/shared-data";
import {
  LAYOUT_COLUMNS,
  type Area,
  type CatalogEntry,
  type HassEntity,
  type HomeAssistant,
  type Layout,
  type RoomTilesDoc,
  type Tile,
} from "./types";
import {
  DEFAULT_THEME,
  hasArt,
  iconArt,
  type InstalledTheme,
  isInstalledId,
  setInstalledThemes,
  THEME_NAMES,
  themeCss,
  themeName,
  themeNames,
  type ThemeName,
} from "./theme";
import { LANG_NAMES, languageReady, loadAllLanguages, num, onLanguage, pct, setLanguage, t, th, tn } from "./i18n";
import { formatMinutes, localText, localTile } from "./words";
import { applianceStyles, parseUnits, renderAppliance } from "./appliance";
import { assetUrl } from "./theme";
import "./controls";
import { lightSwatch } from "./colorpicker";
import { iconOn, layersOf, markerActive } from "./map";
import { CLEAN_CHOICES, queueInfo, queueMaps, queueProblem, queueView, roomState, ROOM_STATES, tileMap, type QueueInfo } from "./vacqueue";
import { canBeTile, fullName, offWord, profileSources } from "./picker";
import { NAV_IN_TOOLBAR_FROM, navFit, type NavFit } from "./nav-fit";
import "./editor";
import "./area-settings";
import { closeTopmost, closeView } from "./back";
import { areaPhotos, freePhotoName, photoMap, photosFull } from "./photos";
import "./panels-page";
import "./short-names";
import "./report";
import "./feedback";
import "./backup";
import { clockWeather, conditionWord, degrees, helperEntity, highLow, HOME_WEATHER, parseNow, weatherArt } from "./weather";
import { MUSIC_SERVICE, musicButton, musicView, type MusicButton } from "./music";
import { musicPlaying } from "./music-state";
import { ADD_WEATHER_PATH, besideChange, calendarList, homeWeather, idlePageData, idleWeather, outdoorSensors, weatherList, type IdlePageData } from "./idle-page";
import type { RtIdle } from "./idle";
import { CALENDAR_COLORS, calendarView, eventName, extraTime, holidayNames, moonArt, moonWord, nextTide, tileEvents, timeLabel, weekdayOf, whenText } from "./calendar";
import { watchErrors } from "./errors";
import "./appliances";
import { brandIcon, navRow, rowStyles, toggle, noSelectStyles, groupStyles, touchNoteStyles, ScrollFades, stopwatch, stopwatchStyles, saveQuietly, SAVE_FAILED } from "./ui";
import type { Camera, MapData, MapLayer, MapZone, RtMap } from "./map";
import "./map-help";
import "./unsaved";
import "./plan-editor";
import { offerTips, dropTips, tips } from "./tips";
import { loadIdle, saveIdle, SLEEP_MAX_S, SLEEP_STEP_S, type ClockFaceName, type IdleSettings, type IdleWeather } from "./idle-settings";
import "./idle";
import type { Lights } from "./core/screen-policy";
import "./field-help";
import { screenTips, type TipScreen } from "./tip-list";
import { MarkerEditor, type EditSession } from "./marker-edit";
import { TapGuard, keyIntent } from "./input";
import {
  climateBand,
  climateCooling,
  climateRange,
  isCelsius,
  rollerCall,
  rollerRow,
  rollerSpec,
  scaleRow,
  scaleValue,
  settleMs,
  switchCall,
  tempScale,
  waterRow,
  isPoolSensor,
  detailsEntity,
  thermostatSensor,
  thermostatStatus,
  vacuumStatus,
  vacuumLeft,
  vacuumQueueMinutes,
  vacuumTotal,
  switchOn,
  switchTrack,
  tileIcon,
  wantsCode,
  type Call,
} from "./rules";

watchErrors(); // (Send feedback: the dashboard's recent errors)

/** A change the user made that HA hasn't confirmed yet (the panels' settle). */
interface Pending {
  row?: number;
  on?: boolean;
  /** when it was sent (the stopwatch after WAIT_SHOW_MS) */
  since: number;
  until: number;
}
// MIRRORED: firmware/components/room_tiles/board.cpp WAIT_SHOW_MS / tap_waiting_ - a change here must be made there too.
/** a tap not answered this long: the tile's stopwatch (a usual one never shows it) */
const WAIT_SHOW_MS = 1000;
/** a queue command not seen this long: no more stopwatch (the queue shows what HA has) */
const QUEUE_WAIT_MAX_MS = 15000;

/** Roller placement on a 5x2 panel tile (tile.yaml): x offset from the
 *  centre and width, design px; selected-value font size. */
const ROLLER_GEOMETRY: Record<string, { x: number; w: number; font: number }> = {
  dimmable_light: { x: 44, w: 74, font: 28 },
  color_light: { x: 44, w: 74, font: 28 },
  fan: { x: 16, w: 72, font: 28 },
  cover: { x: 30, w: 84, font: 22 },
  lock: { x: 34, w: 96, font: 22 },
  climate: { x: 40, w: 70, font: 28 },
  water: { x: 40, w: 70, font: 28 },
};

/** Reload onto the installed build: this page's code fetched anew first
 *  (the browser may keep its copy and load that again - its address only
 *  changes when HA starts). */
async function reloadFresh(): Promise<void> {
  try {
    await fetch(import.meta.url, { cache: "reload" });
  } catch {
    /* (offline: the reload still goes) */
  }
  location.reload();
}

// set by build.mjs; compared with the installed version.json
declare const BUILD_ID: string;

const STORE_AREA = "room-tiles:area";
const POPUP_MAX = 6; // a marker's pop-up row shows at most this many groups, and as many scenes
const UPDATED = "updated"; // _error: the integration sends newer data than this page reads
const HA_TOO_OLD = "ha-too-old"; // _error: HA's Room Tiles is older than this page's code (an app) - host.ts haTooOld
const RUN_FLASH_MS = 1500; // a scene / script button lights this long after a tap
// a newer dashboard: how often to look
const VERSION_CHECK_MS = 60_000;
const VERSION_RETRY_MS = 5_000; // (after a reconnect, until HA serves version.json)
const VERSION_RETRY_TRIES = 24; // (two minutes)
const STORE_LAST_PHOTO = "room-tiles:last-photo"; // the Photo Editor's last photo (an area opens on it)
const STORE_LAST_MAP = "room-tiles:last-map"; // the map open last (each map keeps its own view: map.ts)
// Tile layout PER AREA, per device (like the wall panels): {area id: "5x2" | "6x3"}
const STORE_LAYOUTS = "room-tiles:layouts";
// Animations, per device: follow the device's reduced-motion setting
// (default) / always / never. The one-time notice is shown when following a
// device that asks for reduced motion; choosing "follow" again re-arms it.
const STORE_MOTION = "room-tiles:animations";
const STORE_LANGUAGE = "room-tiles:language"; // this device's language ("" = Home Assistant's)
const STORE_THEME = "room-tiles:theme"; // this device's Room Tiles theme
const STORE_MOTION_NOTICE = "room-tiles:animations-notice-seen";
type MotionMode = "follow" | "always" | "never";
// Full screen in landscape (Room Tiles covers HA's sidebar + header), per
// device; default on for touch devices, off for mouse devices.
const STORE_COVER = "room-tiles:fullscreen-landscape";
// portrait: the grid turned - columns become rows (5x2 -> 2x5), scrolling
// down - or kept as on the panels (two columns, scrolling sideways); per
// device, turned unless switched off
const STORE_TURN = "room-tiles:portrait-turn";
const STORE_QUEUE_AUTOSTART = "room-tiles:queue-autostart"; // the room queue starts itself when a room is added (this browser)

// Grid geometry (CSS px). Portrait: tiles at the "2 wide" size, the panel's
// formation kept, panning both ways with snap; landscape: the whole grid
// fitted to the screen. TILE_ASPECT = the panel tile (198 x 254).
const GAP = 12;
const PAD = 16;
const PEEK = 28; // portrait: how much of the next column shows at the edge
// portrait: the widest a tile gets (~1.6 in - CSS px are about 1/160 in on phones and tablets,
// near a 10.1" panel's tile); a large tablet held upright shows more tiles instead of huge ones
const PORTRAIT_MAX = 260;
// portrait: a tile's usual width (~1 in) wherever the screen has room for it - the same on a
// small tablet and a large one; wider only when a whole 5x2 board still fits at that width
const PORTRAIT_TILE = 165;
// landscape: the whole board fitted, but a tile never narrower than this (~0.8 in) - a phone held
// sideways scrolls a 6x3 board instead of shrinking its tiles past use
const LANDSCAPE_MIN = 128;
// the theme guide (what a theme is, making and sharing one) - the link field's help points there
const THEMES_URL = "https://github.com/rustyk0-byte/room-tiles/blob/main/docs/THEMES.md";
const PRIVACY_URL = "https://rustyk0-byte.github.io/room-tiles/privacy/";
const TILE_ASPECT = 198 / 254;
const TOOLBAR_H = 64;
// a narrow screen held upright: the top bar in two rows - the room's name
// across the top, the buttons under it (a one-row bar left the name no room)
const STACK_BELOW = 560; // px wide
const STACKED_H = TOOLBAR_H + 52;

/** A touch screen (a phone, a tablet): it has a camera to take a room's
 *  photo with (a computer's mouse-first screen: Add photo only). */
function hasCamera(): boolean {
  return typeof matchMedia === "function" && matchMedia("(any-pointer: coarse)").matches;
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode etc.: just not remembered */
  }
}

/** An unlock waiting for its PIN (the PIN dialog). */
type PinAsk = { entity: string; service: "lock" | "unlock"; data: Record<string, unknown>; wrong?: boolean; busy?: boolean; remember?: boolean };

function forget(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing remembered anyway */
  }
}


/** A touch on a dialog, a picker or the scrim behind one - any of them,
 *  wherever drawn (the map and photo screens', the editors'). */
function onOverlay(e: Event): boolean {
  return e.composedPath().some(
    (n) =>
      n instanceof Element &&
      (n.getAttribute("role") === "dialog" || n.getAttribute("role") === "alertdialog" || n.classList.contains("scrim") || n.classList.contains("menu-scrim") || n.classList.contains("picker")),
  );
}

export class RoomTilesPanel extends LitElement {
  /** fades where a scrolling area has more (ui.ts ScrollFades) */
  protected readonly _scrollFades = new ScrollFades(this, ".menu[role=\"dialog\"], .picker, .navlist");

  static properties = {
    hass: { attribute: false },
    narrow: { type: Boolean },
    _doc: { state: true },
    _error: { state: true },
    _area: { state: true },
    _layouts: { state: true },
    _picker: { state: true },
    _pending: { state: true },
    _motion: { state: true },
    _language: { state: true },
    _reduced: { state: true },
    _menu: { state: true },
    _notice: { state: true },
    _paused: { state: true },
    _saveFailed: { state: true },
    _tilesAsk: { state: true },
    _autoAsk: { state: true },
    _autoStart: { state: true },
    _box: { state: true },
    _cover: { state: true },
    _turn: { state: true },
    _coverOff: { state: true },
    _coverNow: { state: true },
    _view: { state: true },
    _colorFor: { state: true },
    _mapOpen: { state: true },
    _navFit: { state: true },
    _navOpen: { state: true },
    _mapZone: { state: true },
    _mapLayerId: { state: true },
    _mapLayersShown: { state: true },
    _mapHelp: { state: true },
    _help: { state: true },
    _mapPick: { state: true },
    _vacQueue: { state: true },
    _queueWait: { state: true },
    _bandPreview: { state: true },
    _askUnsaved: { state: true },
    _photosFull: { state: true },
    _planDialog: { state: true },
    _planVacuum: { state: true },
    _planEdit: { state: true },
    _popup: { state: true },
    _editing: { state: true },
    _editSlot: { state: true },
    _moveFrom: { state: true },
    _shortFocus: { state: true },
    _outdated: { state: true },
    _restartAsk: { state: true },
    _pin: { state: true },
    _restarting: { state: true },
    _dialog: { state: true },
    _weather: { state: true },
    _music: { state: true },
    _calendar: { state: true },
    _idle: { state: true },
    _idleOpen: { state: true },
    _remoteOn: { state: true },
    _areaLightsFor: { state: true },
    _photoSettings: { state: true },
    _photoOpen: { state: true },
    _photoArea: { state: true },
    _photoMode: { state: true },
    _photoPick: { state: true },
    _photoAdd: { state: true },
    _runFlash: { state: true },
    theme: { type: String },
  };

  hass?: HomeAssistant;
  narrow = false;
  /** This device's Room Tiles theme (⚙ → Theme). Never HA's theme colours. */
  theme: ThemeName = (() => {
    const saved = load(STORE_THEME) as ThemeName | null;
    // (an installed one: kept until the feed says whether it's still there)
    return saved && (THEME_NAMES.includes(saved) || isInstalledId(saved)) ? saved : DEFAULT_THEME;
  })();
  private _doc?: RoomTilesDoc;
  private _error?: string;
  private _area?: string;
  private _layouts: Record<string, Layout> = (() => {
    try {
      return JSON.parse(load(homeKey(STORE_LAYOUTS)) ?? "{}");
    } catch {
      return {};
    }
  })();

  /** The current area's layout on this device - until it picks one, the
   *  area's own (6x3 when its default tiles don't fit on 5x2), else 5x2. */
  private get _layout(): Layout {
    const id = this._current?.id;
    return (id && this._layouts[id]) || this._current?.layout || "5x2";
  }
  /** the house's shared data (data/shared-data.ts) and the home's view beside it */
  private _shared?: SharedData;
  private _sharedStop?: () => void;
  private _sharedDoc?: SharedDoc;
  private _home: Partial<RoomTilesDoc> = {};
  // timers that look again later: cancelled when the panel goes
  private _versionRetryTimer?: number;
  private _picker = false; // the area picker overlay
  private _pending: Record<string, Pending> = {};
  private _motion: MotionMode = (load(STORE_MOTION) as MotionMode) || "follow";
  /** this device's language, overriding Home Assistant's ("" = follow HA) */
  private _language = load(STORE_LANGUAGE) ?? "";
  private _reduced = false;
  private _menu = false; // the settings menu
  private _notice = false; // the one-time reduced-motion notice
  /** the house can't be synced (an app's, kept in Google Drive): why - the bar says changes wait */
  private _paused?: "offline" | "signed_out";
  /** a change saved without waiting (a tap) was refused: why - the bar says so for a moment */
  private _saveFailed?: string;
  private _saveFailedTimer?: number;
  // a device just set up whose tile wasn't added: its area's board is the user's
  private _tilesAsk?: { area: string; name: string };
  private _autoAsk?: "pick" | "all"; // "Auto configure" pressed: which boards, then (all) confirm
  private _autoStart = load(STORE_QUEUE_AUTOSTART) === "1"; // the room queue: adding a room starts it
  private _box = { w: 0, h: 0 }; // the panel's size
  private _cover =
    load(STORE_COVER) !== null ? load(STORE_COVER) === "1" : window.matchMedia("(pointer: coarse)").matches;
  private _coverOff = false; // "show HA" pressed: until the next turn to landscape
  private _coverNow = false; // full screen chosen with the button this visit
  private _view = { c0: 0, c1: 0, r0: 0, r1: 0 }; // portrait: visible tile range (as drawn)
  private _turn = load(STORE_TURN) !== "0"; // portrait: the grid turned (this device)
  private _resize?: ResizeObserver;
  private _colorFor?: { entity: string; name: string }; // the colour picker's light
  private _mapOpen?: string; // id of the map on screen
  private _mapFocus?: string; // the room to open zoomed into (the room picker)
  private _mapFocusArea?: string; // opened from a Map tile: its area's rooms, together
  private _mapRemember = true; // opened from the area picker: this visit saves the view
  /** the queue opened from a map's / photo's pop-up tile: where its X goes back to */
  private _queueBack?: { map?: string; remember?: boolean; photo?: { area: string; photo?: string } };
  private _navFit: NavFit = { maps: false, layers: false }; // map / layer groups collapsed to a button
  private _navOpen?: { which: "maps" | "layers"; left: number; top: number }; // a collapsed group's list
  private _mapZone?: MapZone | null; // the zone the map is zoomed into
  private _mapLayerId?: string; // the main layer showing (the latest to start)
  private _mapLayersShown: string[] = []; // every layer showing (lit in the layer group)
  /** placing markers - the Layer Editor (marker-edit.ts): on the open map */
  private _me = new MarkerEditor(this, {
    hass: () => this.hass,
    doc: () => this._doc,
    theme: () => this.theme,
    rtMap: () => this.renderRoot.querySelector<RtMap>("rt-map"),
    shortName: (entity) => this._catalog(entity)?.short_name,
    shownLayer: () => this._mapLayerId,
    fallbackArea: () => this._mapZone?.area ?? this._current?.id,
    started: () => (this._popup = undefined),
    cancel: () => this._cancelMapEdit(),
    openLayerSettings: () => this._openLayerSettings(),
  });
  /** the marker editing session (none: not placing markers) */
  private get _mapEdit(): EditSession | undefined {
    return this._me.session;
  }
  private _mapHelp = false; // the map editor help dialog
  private _help?: "tiles" | "tile-edit"; // the tiles' / tile editor's Help page
  private _mapPick = false; // the map title's room picker
  private _vacQueue?: string; // a vacuum's room queue on the map: its robot sensor
  /** a queue command sent and not seen yet: the queue as it was then (the
   *  stopwatch after WAIT_SHOW_MS, until the queue or the vacuum changes) */
  private _queueWait?: { sensor: string; area?: string; was: string; since: number };
  /** the Layer Editor to go back to after its layer settings link (the map editor) */
  private _returnTo?: { map: string; layer: string; layers: string[]; cam?: Camera };
  private _mapStartView?: Camera; // the map's view when it opens again (back from an editor)
  private _planEdit?: string; // the map open in the map editor (walls, rooms...)
  /** "Save your changes?" while placing markers: on closing the map, or on
   *  Cancel (leaving marker editing) - only when there are changes */
  private _askUnsaved: "" | "close-map" | "end-edit" | "layer-settings" | "go-room" | "go-photo" | "leave" = "";
  private _photosFull = false; // Add photo at the most photos: the note (rt-photos-full)
  private _afterAsk?: (ok: boolean) => void; // "leave": the menu's next screen may open
  private _goAfterAsk?: { map: string; zone: string }; // "go-room": where to, after Save / Discard
  private _planDialog?: "settings"; // the map editor opens on this dialog
  private _planVacuum?: string; // the map editor opens in this vacuum's view
  /** Browser close / reload while map edits are unsaved: the browser's own prompt. */
  private _onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (this._mapEdit?.undo.length) e.preventDefault();
  };
  /** Map editing keys (input.ts): accelerators for what the buttons do. */
  private _onKey = (e: KeyboardEvent) => {
    const ed = this._mapEdit;
    if (!ed) return;
    if (this._mapHelp || this._me.adding || this._askUnsaved || this._mapPick || this._photosFull) {
      if (e.key === "Escape") {
        this._mapHelp = this._mapPick = this._photosFull = false;
        this._me.adding = false;
        this._askUnsaved = "";
      }
      return;
    }
    const k = keyIntent(e);
    if (!k) return;
    e.preventDefault();
    const me = this._me;
    switch (k.kind) {
      case "undo":
        return me.undo();
      case "redo":
        return me.redo();
      case "delete":
        return me.deleteSelected();
      case "clear":
        me.sel = [];
        return;
      case "select-all":
        return me.selectAll();
      case "nudge":
        // whole map units (markers are stored on them), whatever the zoom -
        // as the Map Editor's nudges: one marker lands exactly on another
        return me.nudge(k.dx, k.dy, false, k.big ? 10 : 1);
    }
  };
  private _popup?: { entity: string; kind: Tile["kind"]; x: number; y: number };
  private _popupTimer?: number;
  private _popupAt = 0; // when the pop-up tile opened
  private _editing = false; // tile edit mode
  private _editSlot?: number; // the slot whose editor is open
  private _moveFrom?: number; // the slot picked up for a swap
  private _shortFocus?: string; // the Short names dialog opened on this entity
  private _outdated = false; // a newer build is installed than this page runs
  private _restartAsk = false; // the Restart bar's confirm is open
  /** a lock that wants its code (HA's code_format) asks for it before locking / unlocking - never kept */
  private _pin?: PinAsk;
  private _restarting = false; // Restart pressed: reload as soon as HA is back
  private _versionTries?: number; // (after a reconnect: version.json asked again till HA serves it)
  private _versionTimer?: number;
  private _onVisible = () => {
    if (document.visibilityState === "visible") void this._checkVersion();
  };
  // a long press (touch) / right-click is Room Tiles' own gesture: the
  // browser's menu never opens over it - except in text fields and links,
  // where copy / paste / open in a new tab are useful
  // a sideways swipe / touchpad scroll nothing here can scroll further:
  // swallowed, so Chrome's swipe-back (history) never fires over Room Tiles
  // (CSS overscroll-behavior misses touchpad / remote-desktop scrolls)
  private _onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    for (const n of e.composedPath()) {
      if (!(n instanceof HTMLElement)) continue;
      const ox = getComputedStyle(n).overflowX;
      if ((ox === "auto" || ox === "scroll") && n.scrollWidth > n.clientWidth) {
        const atStart = n.scrollLeft <= 0;
        const atEnd = n.scrollLeft + n.clientWidth >= n.scrollWidth - 1;
        if ((e.deltaX < 0 && !atStart) || (e.deltaX > 0 && !atEnd)) return; // it scrolls
      }
      if (n === this) break;
    }
    e.preventDefault();
  };
  // a dialog / menu open: a drag scrolls only what can scroll inside it -
  // never the board or the page behind (a phone hands a drag on something
  // that can't scroll to whatever can, behind it)
  private _onTouchMove = (e: TouchEvent) => {
    if (!this._modalOpen() && !onOverlay(e)) return;
    for (const n of e.composedPath()) {
      if (n === this) break;
      if (!(n instanceof HTMLElement)) continue;
      if (n instanceof HTMLInputElement && n.type === "range") return; // (a slider)
      const st = getComputedStyle(n);
      const scrolls = (o: string) => o === "auto" || o === "scroll";
      if (scrolls(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return;
      if (scrolls(st.overflowX) && n.scrollWidth > n.clientWidth + 1) return;
    }
    if (e.cancelable) e.preventDefault();
  };
  private _onContextMenu = (e: Event) => {
    const t = e.composedPath()[0] as HTMLElement | undefined;
    if (t?.closest?.("input, textarea, select, a[href], [contenteditable]")) return;
    e.preventDefault();
  };
  /** this device's idle settings (idle-settings.ts) and their dialog */
  private _idle: IdleSettings = loadIdle();
  private _idleOpen = false;
  /** a panel's remote control is open (a developer build): never idle under it */
  private _remoteOn = false;
  private _dialog?: "areas" | "short-names" | "appliances" | "panels" | "report-test" | "feedback" | "backup" | "home-idle"; // Room Tiles settings dialogs
  private _weather?: { entity: string; name: string }; // a weather tile's forecast, open
  private _music?: { entity: string; name: string }; // a music tile's volume, open
  private _calendar?: { calendars: string[]; showNames: boolean; name: string }; // a calendar tile's week, open
  private _areaLightsFor?: string; // area whose lights settings are open
  /** the Photo Editor: on an area (its photos: the arrows, the title's
   *  picker), placing the markers of one of them (none: the area has none
   *  yet). `_photoBack`: the dialog to reopen after (from Areas' Photos…) */
  private _photoArea?: string;
  private _photoOpen?: string;
  /** "view": the photo view (the tiles' Photos button - markers work as on
   *  the map); "edit": the Photo Editor */
  private _photoMode: "view" | "edit" = "view";
  /** where the Photo Editor goes back to: a dialog (Areas), or the photo view */
  private _photoBack?: { dialog?: RoomTilesPanel["_dialog"]; view?: boolean };
  private _photoSettings = false; // its Photo settings
  private _photoPick = false; // the title's picker: every area's photos
  private _photoAdd?: File; // a picture chosen to add: its crop is open
  private _photoAwait?: { area: string; photo: string; until: number }; // just added: opens once the doc has it
  private _photoGo?: { area: string; photo?: string }; // "go-photo": where to after Save / Discard
  private _pressTimer?: number;
  private _pressed?: { slot: number; long: boolean };
  private _lastSwatch: Record<string, string> = {}; // a light's colour while it's off
  // the colour picker's chosen colour per light until HA confirms it (groups
  // report in-between colours while their members change)
  private _swatchHold: Record<string, { colour: string; until: number }> = {};
  // a scene / script button's flash after a tap (until when)
  private _runFlash: Record<string, number> = {};
  // a pool / spa heater button's tap until HA confirms it (the water settle)
  private _heaterHold: Record<string, { on: boolean; until: number }> = {};
  private _mq?: MediaQueryList;
  private _onMq = () => {
    this._reduced = !!this._mq?.matches;
    this._checkNotice();
  };
  private _pendingTimer?: number;

  // the top bar's time (like the panels'): the user's own time format and
  // time zone from their HA profile; shown only when it fits whole
  private _clockTimer?: number;
  private _clockMinute = 0;
  private _clockFit?: ResizeObserver;
  private _clockBox?: HTMLElement;

  private _clockText(): string {
    const loc = this.hass?.locale;
    const hour12 = loc?.time_format === "12" ? true : loc?.time_format === "24" ? false : undefined;
    const lang = loc?.time_format === "system" ? undefined : (loc?.language ?? this.hass?.language);
    const timeZone = loc?.time_zone === "server" ? this.hass?.config?.time_zone : undefined;
    const opts: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", hour12, timeZone };
    try {
      return new Intl.DateTimeFormat(lang, opts).format(new Date());
    } catch {
      return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date());
    }
  }

  // MIRRORED: firmware/components/room_tiles/board_calendar.cpp paint_calendar_ (the holiday line's font) - a change here must be made there too.
  /** A calendar tile's holidays: a size smaller when they don't fit. */
  private _fitHolidays(): void {
    for (const el of this.renderRoot.querySelectorAll<HTMLElement>(".cal-hol")) {
      el.classList.remove("small");
      if (el.scrollWidth > el.clientWidth) el.classList.add("small");
    }
  }

  /** The time hidden (not cut) when the room between the buttons is too small. */
  private _fitClock(): void {
    const box = this.renderRoot.querySelector<HTMLElement>(".bar-clock");
    if (box !== this._clockBox) {
      this._clockFit?.disconnect();
      this._clockBox = box ?? undefined;
      if (box) {
        this._clockFit ??= new ResizeObserver(() => this._fitClock());
        this._clockFit.observe(box);
      }
    }
    const text = box?.firstElementChild as HTMLElement | null;
    if (box && text) text.style.visibility = text.scrollWidth <= box.clientWidth ? "" : "hidden";
  }

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener(SAVE_FAILED, this._onSaveFailed);
    // a language that was loading is in: redraw in it (i18n.ts)
    this._langOff = onLanguage(() => this.requestUpdate());
    // the top bar's time: redrawn when the minute changes
    this._clockTimer = window.setInterval(() => {
      const minute = Math.floor(Date.now() / 60000);
      if (minute !== this._clockMinute) {
        this._clockMinute = minute;
        this.requestUpdate();
      }
    }, 1000);
    this._resize = new ResizeObserver(() => this._measure());
    this._resize.observe(this);
    window.addEventListener("resize", this._onWindowResize);
    document.addEventListener("visibilitychange", this._onVisible);
    this.addEventListener("pointerdown", this._onTapDown, true);
    this.addEventListener("click", this._onTapClick, true);
    this.addEventListener("contextmenu", this._onContextMenu);
    this.addEventListener("wheel", this._onWheel, { passive: false });
    this.addEventListener("touchmove", this._onTouchMove, { passive: false });
    // a newer dashboard installed (an update, a rebuild): checked every minute while on screen
    this._versionTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void this._checkVersion();
    }, VERSION_CHECK_MS);
    window.addEventListener("keydown", this._onKey);
    window.addEventListener("beforeunload", this._onBeforeUnload);
    this.addEventListener("tiles-ask", this._onTilesAsk as EventListener);
    this._mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    this._mq.addEventListener("change", this._onMq);
    this._onMq();
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get("area");
    this._area = fromUrl || load(homeKey(STORE_AREA)) || undefined;
    this._openFromUrl();
    // HA's own links (a notification's) navigate without reloading - also
    // while Room Tiles is the page already open
    window.addEventListener("location-changed", this._openFromUrl);
    window.addEventListener("popstate", this._openFromUrl);
    if (this.hass) this._subscribe();
  }

  /** `?open=appliances` / `?open=short-names` (links from HA: setup's closing
   *  message, the notifications): that dialog opens, the parameter goes. */
  private _openFromUrl = (): void => {
    const params = new URLSearchParams(location.search);
    const open = params.get("open");
    if (open !== "appliances" && open !== "short-names") return;
    this._menu = false;
    this._dialog = open;
    params.delete("open");
    const q = params.toString();
    history.replaceState(history.state, "", location.pathname + (q ? `?${q}` : "") + location.hash);
  };

  // the tiles: a click only when the press stayed put (input.ts TAP_SLOP_PX -
  // the panels' rule); the map and the editors read their own gestures
  private _tap = new TapGuard();
  private _onTapDown = (e: PointerEvent): void => this._tap.down(e);
  private _onTapClick = (e: MouseEvent): void => {
    const onTiles = e.composedPath().some((n) => n instanceof HTMLElement && n.classList.contains("grid-wrap"));
    if (onTiles && this._tap.tapMoved(e)) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener(SAVE_FAILED, this._onSaveFailed);
    window.clearTimeout(this._saveFailedTimer);
    this._langOff?.();
    window.clearInterval(this._clockTimer);
    this._clockFit?.disconnect();
    this._clockBox = undefined;
    this._mq?.removeEventListener("change", this._onMq);
    this._resize?.disconnect();
    window.removeEventListener("resize", this._onWindowResize);
    document.removeEventListener("visibilitychange", this._onVisible);
    this.removeEventListener("pointerdown", this._onTapDown, true);
    this.removeEventListener("click", this._onTapClick, true);
    this.removeEventListener("contextmenu", this._onContextMenu);
    this.removeEventListener("wheel", this._onWheel);
    this.removeEventListener("touchmove", this._onTouchMove);
    window.clearInterval(this._versionTimer);
    window.clearTimeout(this._versionRetryTimer);
    window.removeEventListener("keydown", this._onKey);
    window.removeEventListener("beforeunload", this._onBeforeUnload);
    this.removeEventListener("tiles-ask", this._onTilesAsk as EventListener);
    window.removeEventListener("location-changed", this._openFromUrl);
    window.removeEventListener("popstate", this._openFromUrl);
    this._unsubscribe();
    if (this._tipsAt) dropTips(`panel:${this._tipsAt}`);
    this._tipsAt = undefined;
  }

  protected willUpdate(changed: PropertyValues): void {
    // HA's language: the dashboard's wording (i18n.ts) - set before anything
    // renders with it (the dialogs read it when they draw)
    if (changed.has("hass") || changed.has("_language"))
      setLanguage(this._language || this.hass?.locale?.language || this.hass?.language);
    // the settings menu opened: Room Tiles looks for new or changed installed themes
    // ... and every language starts loading, so picking one there is instant
    if (changed.has("_menu") && this._menu) loadAllLanguages();
    if (changed.has("_menu") && this._menu) void this.hass?.connection.sendMessagePromise?.({ type: "room_tiles/themes_check" }).catch(() => undefined);
  }

  protected updated(changed: PropertyValues): void {
    this._fitClock(); // (the top bar's time: shown only when it fits)
    this._fitHolidays();
    this._photoFollow();
    // the update / restart bar on top: the board fits under it
    const barH = this.renderRoot.querySelector<HTMLElement>(".outdated")?.offsetHeight ?? 0;
    if (barH !== this._barH) {
      this._barH = barH;
      this.requestUpdate();
    }
    if (changed.has("hass") && this.hass && !this._shared) this._subscribe();
    if (changed.has("_mapOpen") && this._mapOpen && this._mapRemember) save(homeKey(STORE_LAST_MAP), this._mapOpen);
    if (changed.has("theme")) {
      this.setAttribute("style", themeCss(this.theme));
      this._measure(); // re-apply --rt-top (setAttribute replaced the style)
      this.setAttribute("data-theme", this.theme);
    }
    if (changed.has("_cover") || changed.has("_coverOff") || changed.has("_coverNow") || changed.has("_box")) {
      this.toggleAttribute("data-cover", this._covering);
    }
    requestAnimationFrame(() => this._updateView());
    if (changed.has("_picker") && this._picker)
      // the area you're in, in view (a long list scrolls)
      this.renderRoot.querySelector(".picker .pick.selected")?.scrollIntoView({ block: "nearest" });
    this._fitNav(); // (no map screen: nothing to measure)
    this._offerTips();
    if (changed.has("_motion") || changed.has("_reduced")) {
      this.setAttribute("data-motion", this._motionOn ? "on" : "off");
    }
  }

  /** The screen on top, for its tips (tips.ts). A dialog over it, or a
   *  screen with no tips: none offered (the balloon also never points at
   *  anything covered). */
  private _tipScreen(): TipScreen | undefined {
    if (!this._doc || !this._current) return undefined;
    // (the one on top first: menus and dialogs over the screens)
    if (this._menu) return "menu";
    if (this._idleOpen) return "idle";
    if (this._colorFor) return "color";
    if (this._popup) return "popup";
    if (this._editSlot !== undefined) return "tile-editor";
    if (this._dialog === "areas") return this._areaLightsFor ? undefined : "areas";
    if (this._dialog === "short-names") return "short-names";
    if (this._dialog === "appliances") return "appliances";
    if (this._dialog === "feedback") return "feedback";
    if (this._dialog === "home-idle") return "home-idle";
    if (this._dialog || this._help || this._mapHelp || this._areaLightsFor) return undefined;
    if (this._picker) return "picker";
    if (this._photoArea) return this._photoMode === "view" ? "photo" : "photo-edit";
    if (this._planEdit) return "plan";
    if (this._mapOpen) return this._vacQueue ? "queue" : this._mapEdit ? "layers" : "map";
    return this._editing ? "edit" : "tiles";
  }

  private _tipsAt?: TipScreen;

  private _offerTips(): void {
    const screen = this._tipScreen();
    if (screen === this._tipsAt) return;
    if (this._tipsAt) dropTips(`panel:${this._tipsAt}`);
    this._tipsAt = screen;
    if (screen) offerTips(`panel:${screen}`, screenTips(screen, this.renderRoot));
  }

  // ---- data feed --------------------------------------------------------------

  /** The house's shared data opens with the home: the integration's feed
   *  (data/ha-shared.ts - the shared part through SharedData, the home's view
   *  beside it), or where the host keeps it (an app's Google home: a file on
   *  the device); every part of the dashboard edits through it (shared()). */
  private _subscribe(): void {
    if (!this.hass || this._shared || !this.isConnected) return;
    const view = (data: Partial<RoomTilesDoc>, full: boolean) => this._onView(data, full);
    const sd = host().sharedData?.(view) ?? haSharedData(() => this.hass, { view });
    this._shared = sd;
    setShared(sd);
    this._sharedStop = sd.subscribe({
      data: (d) => ((this._sharedDoc = d), this._compose()),
      status: (st) => this._onStatus(st),
    });
  }

  private _unsubscribe(): void {
    const sd = this._shared;
    if (!sd) return;
    this._shared = undefined;
    this._sharedStop?.();
    sd.close();
    if (shared() === sd) setShared(undefined);
  }

  private _onSaveFailed = (e: Event): void => {
    this._saveFailed = (e as CustomEvent<string>).detail;
    window.clearTimeout(this._saveFailedTimer);
    this._saveFailedTimer = window.setTimeout(() => (this._saveFailed = undefined), 6000);
  };

  /** The screen for what the shared data's status says (newer / older:
   *  update; can't reach it: not running - while there's data it stays). */
  private _onStatus(st: SharedStatus): void {
    // an app's house kept elsewhere too (Google Drive) and out of reach: the
    // last copy shows; changes wait - the bar says so (inside HA: HA's own)
    this._paused = st.mode === "view" && !!host().sharedData && (st.why === "offline" || st.why === "signed_out") ? st.why : undefined;
    if (st.mode === "edit") this._error = undefined;
    else if (st.why === "newer") this._error = UPDATED;
    else if (st.why === "older") this._error = HA_TOO_OLD; // (HA updated + restarted: edit again)
    else if (st.sync === "problem" && st.why === "offline") this._error = "not set up"; // (the screen says it in the language)
  }

  /** The home's view (versions, themes, resolved area lights...). */
  private _onView(data: Partial<RoomTilesDoc>, full: boolean): void {
    this._home = full ? data : { ...this._home, ...data };
    if (full) {
      this._versionTries = 0;
      void this._checkVersion(true); // (re)connected: maybe HA was restarted / updated
    }
    if (data.themes) this._installedThemes(data.themes.themes);
    this._compose();
    // back after the Restart bar's restart: onto the new dashboard
    if (full && this._restarting && !this._home.restart_needed) location.reload();
  }

  /** The dashboard's document: the home's view + the shared data (without
   *  what this smart home doesn't support: host.ts featureDoc). */
  private _compose(): void {
    if (!this._sharedDoc) return;
    this._doc = featureDoc({ ...this._home, ...this._sharedDoc } as RoomTilesDoc);
  }

  // ---- stale page check ----------------------------------------------------------

  /** Is a newer dashboard installed than this page is running? (An open page
   *  keeps its code across HA restarts and updates.) */
  private async _checkVersion(retry = false): Promise<void> {
    if (!host().codeFromHa) return; // (the demo, an app: their own code)
    // (just reconnected - HA restarting, an update: it may not serve the
    // file yet; asked again every few seconds until it does, so the bar
    // shows within seconds of HA being back, not a minute later)
    const again = () => {
      if (retry && this.isConnected && (this._versionTries = (this._versionTries ?? 0) + 1) <= VERSION_RETRY_TRIES) {
        window.clearTimeout(this._versionRetryTimer);
        this._versionRetryTimer = window.setTimeout(() => void this._checkVersion(true), VERSION_RETRY_MS);
      }
    };
    try {
      const r = await fetch(`${staticBase()}/version.json`, { cache: "no-store" });
      if (!r.ok) {
        again();
        return;
      }
      this._versionTries = 0;
      const { build } = await r.json();
      this._outdated = typeof BUILD_ID !== "undefined" && !!build && build !== BUILD_ID;
    } catch {
      again(); // (offline etc.: the minute's check tries again too)
    }
  }

  /** The bar on top after an update: restart HA to finish (the backend is
   *  behind - admins get a Restart button), else reload onto the new build. */
  /** Not in step with Home Assistant (reconnecting, back from sleep) past a
   *  usual moment: a stopwatch - what's shown may be old. */
  private _syncSince?: number;
  private _syncWait(): TemplateResult | typeof nothing {
    if (this.hass?.connected !== false) {
      this._syncSince = undefined;
      return nothing;
    }
    const now = Date.now();
    if (this._syncSince === undefined) {
      this._syncSince = now;
      window.setTimeout(() => this.requestUpdate(), WAIT_SHOW_MS + 20);
    }
    if (now - this._syncSince < WAIT_SHOW_MS) return nothing;
    return html`<div class="sync-wait" role="status">${stopwatch(t("common.waiting"))}</div>`;
  }

  private _updateBar(): unknown {
    if (this._doc?.restart_needed || this._restarting) {
      const admin = !!this.hass?.user?.is_admin;
      return html`<div class="outdated" role="status">
          ${this._restarting ? t("screen.restarting") : t("screen.restart_bar")}
          ${admin && !this._restarting
            ? html`<button @click=${() => (this._restartAsk = true)}>${t("screen.restart")}</button>`
            : nothing}
        </div>
        ${this._restartAsk
          ? html`<div class="scrim dim" style="z-index:40"></div>
              <div class="notice" style="z-index:41" role="alertdialog" aria-labelledby="restart-title">
                <div class="menu-title" id="restart-title">${t("screen.restart_title")}</div>
                <div class="actions">
                  <button class="secondary" @click=${() => (this._restartAsk = false)}>${t("common.cancel")}</button>
                  <button class="primary" @click=${() => this._restart()}>${t("screen.restart")}</button>
                </div>
              </div>`
          : nothing}`;
    }
    if (this._outdated)
      return html`<div class="outdated" role="status">
        ${t("screen.updated_bar")}
        <button @click=${() => this._reload()}>${t("screen.reload")}</button>
      </div>`;
    if (this._saveFailed) return html`<div class="outdated" role="alert">${t("save.failed", { error: this._saveFailed })}</div>`;
    return this._paused
      ? html`<div class="outdated" role="status">${t(this._paused === "signed_out" ? "app.sync_bar_signed_out" : "app.sync_bar_offline")}</div>`
      : nothing;
  }

  private _restart(): void {
    this._restartAsk = false;
    this._restarting = true;
    void this.hass?.callService("homeassistant", "restart").catch(() => {
      /* the connection drops as HA goes down: expected */
    });
  }

  /** The bar's Reload: onto the new build - a dialog opened from a link
   *  (appliances, short names) opens again after the reload. */
  private _reload(): void {
    if (this._dialog === "appliances" || this._dialog === "short-names") {
      const url = new URL(location.href);
      url.searchParams.set("open", this._dialog);
      history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    }
    void reloadFresh();
  }

  /** The photo views' previous / next arrows - on the photo's frame, where
   *  the panels have theirs. */
  private _photoArrows(count: number): unknown {
    if (count < 2) return nothing;
    return html`<button class="photo-arrow prev" aria-label=${t("photos.prev")} title=${t("photos.prev")} @click=${() => this._stepPhoto(-1)}>
        ${hasArt(this.theme, "photo_prev") ? html`<img class="photo-art" alt="" src=${this._art("photo_prev")} />` : html`<ha-icon icon="mdi:chevron-left"></ha-icon>`}
      </button>
      <button class="photo-arrow next" aria-label=${t("photos.next")} title=${t("photos.next")} @click=${() => this._stepPhoto(1)}>
        ${hasArt(this.theme, "photo_next") ? html`<img class="photo-art" alt="" src=${this._art("photo_next")} />` : html`<ha-icon icon="mdi:chevron-right"></ha-icon>`}
      </button>`;
  }

  // ---- layout: portrait panning / landscape fit / full screen -----------------

  private _onWindowResize = () => {
    const wasPortrait = this._portraitWindow;
    this._portraitWindow = window.innerHeight > window.innerWidth;
    if (wasPortrait && !this._portraitWindow) this._coverOff = false; // turned to landscape
    this._measure();
  };
  private _portraitWindow = window.innerHeight > window.innerWidth;

  private _measure(): void {
    const w = this.clientWidth;
    const h = this.clientHeight;
    if (w !== this._box.w || h !== this._box.h) this._box = { w, h };
    // where this page starts on screen (below a phone's status bar in the HA
    // app): dialogs stay below it (ui.ts dialogStyles, --rt-top)
    const rect = this.getBoundingClientRect();
    const top = Math.max(0, Math.round(rect.top));
    this.style.setProperty("--rt-top", `${top}px`);
    // ...and across: dialogs centre on this page, not the window (HA's
    // sidebar would cover a wide one's left side)
    this.style.setProperty("--rt-left", `${Math.max(0, Math.round(rect.left))}px`);
    this.style.setProperty("--rt-width", `${Math.round(rect.width)}px`);
  }

  private get _portrait(): boolean {
    return this._portraitWindow;
  }

  /** Room Tiles covers HA's sidebar and header (landscape, setting on). */
  private get _covering(): boolean {
    if (host().ownScreen) return false;
    return !this._portrait && (this._cover || this._coverNow) && !this._coverOff;
  }

  /** The way back to HA: in full screen, leave it (HA's sidebar returns);
   *  otherwise open HA's menu drawer (portrait / collapsed sidebar), the same
   *  as HA's own menu button. */
  private _haMenu(): void {
    if (this._covering) {
      this._coverOff = true;
      return;
    }
    this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true }));
  }

  /** Landscape: back to full screen (kiosk) - for this visit, also on a
   *  device whose setting is off (the setting itself doesn't change). */
  private _fullScreen(): void {
    this._coverOff = false;
    this._coverNow = true;
  }

  private _setTurn(on: boolean): void {
    this._turn = on;
    save(STORE_TURN, on ? "1" : "0");
    this.renderRoot.querySelector(".grid-wrap")?.scrollTo(0, 0);
  }

  /** A narrow screen held upright: the top bar in two rows (STACK_BELOW). */
  private get _stacked(): boolean {
    return this._portrait && this._box.w > 0 && this._box.w < STACK_BELOW;
  }

  /** Portrait with the grid turned: slot (column c, row r) drawn at
   *  column r, row c - the tiles keep their slots, only the drawing turns. */
  private get _turned(): boolean {
    return this._portrait && this._turn;
  }

  private _setCover(on: boolean): void {
    this._cover = on;
    this._coverOff = false;
    save(STORE_COVER, on ? "1" : "0");
  }

  /** Tile width in CSS px for the current orientation and layout. */
  private _tileWidth(cols: number, rows: number): number {
    const { w, h } = this._box;
    if (!w || !h) return 0;
    if (this._portrait) {
      // one tile size for every layout (5x2 or 6x3 - switching doesn't resize the tiles):
      // PORTRAIT_TILE, or wider while a whole 5x2 board (2 across, 5 down) still fits; never
      // wider than two across the screen (a small phone) or PORTRAIT_MAX
      const across = (n: number) => (w - 2 * PAD - (n - 1) * GAP) / n;
      const top = this._stacked ? STACKED_H : TOOLBAR_H;
      const whole = ((h - this._barH - top - PAD - 4 - 4 * GAP) / 5) * TILE_ASPECT;
      const size = Math.min(across(2), PORTRAIT_MAX, Math.max(PORTRAIT_TILE, whole));
      // turned: every column across the screen (2 or 3), smaller only when they don't fit across
      if (this._turned) return Math.max(80, Math.min(size, across(cols)));
      // kept as on the panels: the next column peeking in when there is one
      const peek = cols > 2 ? PEEK : 0;
      return Math.max(100, Math.min(size, (w - 2 * PAD - GAP - peek) / 2));
    }
    const byWidth = (w - 2 * PAD - (cols - 1) * GAP) / cols;
    const byHeight = ((h - this._barH - TOOLBAR_H - PAD - (rows - 1) * GAP) / rows) * TILE_ASPECT;
    return Math.max(LANDSCAPE_MIN, Math.min(byWidth, byHeight));
  }

  private _grid = { tileW: 0, cols: 1, rows: 1 }; // from the last render
  private _barH = 0; // the update / restart bar's height (it takes room from the board)

  private _updateView(): void {
    const el = this.renderRoot.querySelector<HTMLElement>(".grid-wrap");
    if (!el) return;
    const { tileW, cols, rows } = this._grid;
    const stepX = tileW + GAP;
    const stepY = tileW / TILE_ASPECT + GAP;
    const view = {
      c0: Math.max(0, Math.floor((el.scrollLeft + GAP) / stepX)),
      c1: Math.min(cols - 1, Math.floor((el.scrollLeft + el.clientWidth - PAD - 1) / stepX)),
      r0: Math.max(0, Math.floor((el.scrollTop + GAP) / stepY)),
      r1: Math.min(rows - 1, Math.floor((el.scrollTop + el.clientHeight - PAD - 1) / stepY)),
    };
    const v = this._view;
    if (v.c0 !== view.c0 || v.c1 !== view.c1 || v.r0 !== view.r0 || v.r1 !== view.r1) this._view = view;
  }

  /** A dialog, menu or picker over the tiles: the tiles can't be scrolled
   *  meanwhile (on a phone a drag on a part of the dialog that doesn't
   *  scroll - its title, a short list - would scroll the tiles behind it). */
  private _modalOpen(): boolean {
    return !!(
      this._dialog ||
      this._menu ||
      this._picker ||
      this._help ||
      this._editSlot !== undefined ||
      this._colorFor ||
      this._areaLightsFor ||
      this._autoAsk ||
      this._tilesAsk ||
      this._restartAsk ||
      this._vacQueue
    );
  }

  private _renderIndicator(cols: number, rows: number, tileW: number): TemplateResult | typeof nothing {
    if (!tileW) return nothing;
    const { w, h } = this._box;
    // (half a px to spare: a landscape board fitted exactly)
    const fitsX = cols * tileW + (cols - 1) * GAP + 2 * PAD <= w + 0.5;
    const fitsY = rows * (tileW / TILE_ASPECT) + (rows - 1) * GAP + (this._stacked ? STACKED_H : TOOLBAR_H) + PAD + this._barH <= h + 0.5;
    if (fitsX && fitsY) return nothing;
    const v = this._view;
    return html`<div class="where" style="--cols:${cols}" aria-hidden="true">
      ${Array.from({ length: cols * rows }, (_, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        const seen = c >= v.c0 && c <= v.c1 && r >= v.r0 && r <= v.r1;
        return html`<span class=${seen ? "seen" : ""}></span>`;
      })}
    </div>`;
  }

  // ---- tile edit mode ------------------------------------------------------------
  // Tap a tile: its editor. Long press: pick it up, then tap another slot to
  // swap the two (like the panels). Changes go through the room_tiles actions.

  private _editDown(slot: number): void {
    window.clearTimeout(this._pressTimer);
    this._pressed = { slot, long: false };
    this._pressTimer = window.setTimeout(() => {
      if (this._pressed?.slot === slot) {
        this._pressed.long = true;
        this._moveFrom = this._moveFrom === slot ? undefined : slot;
        navigator.vibrate?.(20);
      }
    }, 450);
  }

  private _editUp(): void {
    window.clearTimeout(this._pressTimer);
  }

  /** On the CLICK, not on pointer-up: on touch screens the click comes after
   *  the finger lifts, so an editor opened on pointer-up would get that click
   *  on its backdrop and close at once. */
  private _editTap(slot: number): void {
    const pressed = this._pressed;
    this._pressed = undefined;
    if (pressed?.long) return; // that press picked the tile up
    const from = this._moveFrom;
    if (from !== undefined) {
      this._moveFrom = undefined;
      if (from !== slot) {
        saveQuietly(shared().edit("move_tile", { area: this._current!.id, layout: this._layout, from_slot: from, to_slot: slot }));
      }
      return;
    }
    this._editSlot = slot;
  }

  private _onTilesAsk = (e: CustomEvent<{ areas: string[]; name: string }>) => {
    this._tilesAsk = { area: e.detail.areas[0], name: e.detail.name };
  };

  /** "Open tile editor" on the ask: that area's board, in the tile editor. */
  private _addTileThere(area: string): void {
    this._tilesAsk = undefined;
    this._dialog = undefined;
    this._menu = false;
    this._mapOpen = undefined;
    this._selectArea(area);
    if (!this._editing) this._toggleEditing();
  }

  /** Auto configure: this board, both of this area's, or every area's. */
  private _autoConfigure(scope: "board" | "area" | "all"): void {
    const area = this._current;
    this._autoAsk = undefined;
    if (scope !== "all" && !area) return;
    const data = scope === "board" ? { area: area!.id, layout: this._layout } : scope === "area" ? { area: area!.id } : {};
    saveQuietly(shared().edit("auto_board", data));
  }

  private _renderAsks(): TemplateResult {
    const ask = this._tilesAsk;
    const areaName = ask && (this._doc?.areas.find((a) => a.id === ask.area)?.name ?? ask.area);
    return html`${ask
      ? html`<div class="scrim dim" style="z-index:40"></div>
          <div class="notice" style="z-index:41" role="alertdialog" aria-labelledby="ask-title">
            <div class="menu-title" id="ask-title">${t("panel.add_to_area", { name: ask.name, area: areaName ?? "" })}</div>
            <div class="actions">
              <button class="secondary" @click=${() => (this._tilesAsk = undefined)}>${t("panel.not_now")}</button>
              <button class="primary" @click=${() => this._addTileThere(ask.area)}>${t("panel.open_tile_editor")}</button>
            </div>
          </div>`
      : nothing}
    ${this._autoAsk === "pick"
      ? html`<div class="scrim dim" style="z-index:40"></div>
          <div class="notice" style="z-index:41" role="alertdialog" aria-labelledby="auto-title">
            <div class="menu-title" id="auto-title">${t("panel.auto")}</div>
            <p>${t("panel.auto_intro")}</p>
            <div class="choices">
              <button class="secondary" @click=${() => this._autoConfigure("board")}>${t("panel.auto_board")}</button>
              <button class="secondary" @click=${() => this._autoConfigure("area")}>
                ${t("panel.auto_area", { area: this._current?.short_name ?? "" })}
              </button>
              <button class="secondary" @click=${() => (this._autoAsk = "all")}>${t("panel.auto_all")}</button>
            </div>
            <div class="actions">
              <button class="secondary" @click=${() => (this._autoAsk = undefined)}>${t("common.cancel")}</button>
            </div>
          </div>`
      : this._autoAsk === "all"
      ? html`<div class="scrim dim" style="z-index:40"></div>
          <div class="notice" style="z-index:41" role="alertdialog" aria-labelledby="auto-title">
            <div class="menu-title" id="auto-title">${t("panel.auto_all_title")}</div>
            <p>${t("panel.auto_all_intro")}</p>
            <div class="actions">
              <button class="secondary" @click=${() => (this._autoAsk = undefined)}>${t("common.cancel")}</button>
              <button class="primary" @click=${() => this._autoConfigure("all")}>${t("panel.auto_all_go")}</button>
            </div>
          </div>`
      : nothing}`;
  }

  /** A phone's Back (the app - back.ts): the topmost thing open closes;
   *  else the map, photo or vacuum screen; else tile editing ends. False:
   *  nothing was open (the app then leaves). */
  back(): boolean {
    const root = this.shadowRoot;
    if (!root) return false;
    if (closeTopmost(root) || closeView(root)) return true;
    if (this._editing) {
      this._toggleEditing();
      return true;
    }
    return false;
  }

  private _toggleEditing(): void {
    this._editing = !this._editing;
    this._moveFrom = undefined;
    this._editSlot = undefined;
  }

  // ---- the map ----------------------------------------------------------------

  private get _maps(): MapData[] {
    return (this._doc?.maps as MapData[] | undefined) ?? [];
  }

  /** The maps the map view offers: not one whose rooms ALL belong to areas
   *  hidden in Room Tiles (a starter map of hidden areas) - it's back once
   *  one of them is shown again. The editors list every map. */
  private get _viewMaps(): MapData[] {
    const hidden = new Set((this._doc?.areas ?? []).filter((a) => a.hidden).map((a) => a.id));
    const shown = (m: MapData) => {
      const rooms = m.zones.filter((z) => !z.vacuum);
      return !rooms.length || !rooms.every((z) => z.area && hidden.has(z.area));
    };
    const out = this._maps.filter(shown);
    return out.length ? out : this._maps;
  }

  /** Open the map. From the area picker ("picker"): the map and view left
   *  last time (this browser), and only such a visit saves the view as you
   *  pan / zoom / change maps. From a Map tile ("tile"): the map holding the
   *  board's area, zoomed so the area is in full view - and it never saves
   *  (a stray drag there can't overwrite the saved view). */
  private _openMap(from: "picker" | "tile" = "picker"): void {
    const area = this._current;
    const maps = this._viewMaps;
    const last = maps.find((m) => m.id === load(homeKey(STORE_LAST_MAP)));
    const roomOf = (m: MapData) => (area ? m.zones.find((z) => z.area === area.id && !z.vacuum) : undefined);
    this._mapZone = null;
    this._mapRemember = from === "picker";
    if (from === "tile") {
      // the map used last (this browser), if this area has a room on it -
      // else the first map (in the maps' order) that does; all of the area's
      // rooms on it in view together
      const map = (last && roomOf(last) ? last : undefined) ?? maps.find((m) => roomOf(m));
      if (map) {
        this._mapOpen = map.id;
        this._mapFocus = undefined;
        this._mapFocusArea = area!.id;
        return;
      }
    }
    // the map you had open last, else the one with this area
    this._mapFocus = undefined;
    this._mapFocusArea = undefined;
    const withArea = maps.find((m) => roomOf(m));
    this._mapOpen = (last ?? withArea ?? maps[0])?.id;
  }

  /** Settings menu "Edit map": the map editor on the map holding the current
   *  area (closing it leaves that map open). */
  /** Settings menu "Layer editor": the map (where it was left), placing
   *  markers. */
  private _openLayerEditor(): void {
    if (this._mapEdit) return;
    if (this._editing) this._toggleEditing();
    if (!this._mapOpen) this._openMap(); // the open map stays where it is
    const map = this._maps.find((m) => m.id === this._mapOpen);
    if (map) void this.updateComplete.then(() => this._me.start({ kind: "map", map }));
  }

  /** The Short names dialog - THE place short names change - on an entity. */
  private _openShortNames(entity?: string): void {
    this._shortFocus = entity;
    this._dialog = "short-names";
  }

  private _openMapEditor(): void {
    if (this._mapEdit) return; // placing markers: finish that first
    if (this._editing) this._toggleEditing();
    if (this._mapOpen) this._mapZone = null;
    else this._openMap();
    this._planEdit = this._mapOpen;
  }

  /** A layer button lit: that layer is showing now (several can be). */
  private _layerLit(id: string): boolean {
    return this._mapLayersShown.length ? this._mapLayersShown.includes(id) : id === this._mapLayerId;
  }

  /** Marker editing's "change a layer's zoom setting here": the map editor,
   *  on Map settings (the layers). Unsaved marker edits: ask first. */
  private _openLayerSettings(): void {
    const map = this._mapOpen;
    if (!map) return;
    // back to the Layer Editor afterwards - same map, layer and view
    if (this._mapEdit && !this._returnTo)
      this._returnTo = {
        map,
        layer: this._mapEdit.layer,
        layers: this._mapEdit.layers.map((l) => l.id), // one added meanwhile: back on it
        cam: this.renderRoot.querySelector<RtMap>("rt-map")?.camera(),
      };
    if (this._mapEdit?.undo.length) {
      this._askUnsaved = "layer-settings";
      return;
    }
    this._endMapEdit();
    this._mapZone = null;
    this._planDialog = "settings";
    this._planEdit = map;
  }

  /** Close the map; with unsaved marker edits, ask first (Save / Discard / Keep editing). */
  // ---- the vacuum room queue (vacqueue.ts; the integration runs it) ----------

  /** A vacuum tile: its room queue - the map it cleans on, in queue mode. */
  private _openQueue(entity: string): void {
    const q = queueInfo(this.hass, this._doc, entity);
    if (!q) return;
    // none of its rooms on a map yet: any map - its area buttons still queue
    const map = tileMap(this._maps, q) ?? this._maps[0];
    if (!map) return;
    if (this._editing) this._toggleEditing();
    // from a pop-up tile on a map or a photo: the pop-up goes, and the queue's
    // X goes back there (a photo's screen stays shut meanwhile)
    this._popup = undefined;
    if (!this._vacQueue)
      this._queueBack =
        this._photoArea && this._photoMode === "view"
          ? { photo: { area: this._photoArea, photo: this._photoOpen } }
          : this._mapOpen
            ? { map: this._mapOpen, remember: this._mapRemember }
            : undefined;
    if (this._photoArea && this._photoMode === "view") this._photoArea = undefined;
    this._vacQueue = q.sensor;
    this._mapFocus = undefined;
    this._mapFocusArea = undefined;
    this._mapRemember = false; // a queue visit never moves the map's saved view
    this._mapZone = null;
    this._mapOpen = map.id;
  }

  private _closeQueue(): void {
    const back = this._queueBack;
    this._queueBack = undefined;
    this._vacQueue = undefined;
    if (back?.map && this._maps.some((m) => m.id === back.map)) {
      this._mapOpen = back.map;
      this._mapRemember = !!back.remember;
      return;
    }
    this._mapOpen = undefined;
    if (back?.photo) {
      this._photoMode = "view";
      void this._showPhoto(back.photo.area, back.photo.photo);
    }
  }

  /** What a queue command changes: the queue, the room in progress and what
   *  the vacuum is doing. */
  private _queueNow(q: QueueInfo): string {
    return JSON.stringify([q.queue, q.current, q.cls, this.hass?.states[q.vacuum]?.state]);
  }

  // MIRRORED: firmware/components/room_tiles/map_queue.cpp queue_wait_loop_ - a change here must be made there too.
  /** The queue command still waiting to show (the stopwatch): sent more than
   *  WAIT_SHOW_MS ago, the queue as it was, for at most QUEUE_WAIT_MAX_MS. */
  private _queueWaiting(q: QueueInfo): { area?: string } | undefined {
    const w = this._queueWait;
    if (!w || w.sensor !== q.sensor || w.was !== this._queueNow(q)) return undefined;
    const age = Date.now() - w.since;
    return age >= WAIT_SHOW_MS && age < QUEUE_WAIT_MAX_MS ? { area: w.area } : undefined;
  }

  private _queue(q: QueueInfo, action: string, area?: string, index?: number, start = false, mode?: string): void {
    this._queueWait = { sensor: q.sensor, area, was: this._queueNow(q), since: Date.now() };
    window.setTimeout(() => this.requestUpdate(), WAIT_SHOW_MS + 20);
    window.setTimeout(() => this.requestUpdate(), QUEUE_WAIT_MAX_MS + 20);
    void this.hass?.callService("room_tiles", "vacuum_queue", {
      robot: q.robot,
      action,
      ...(area ? { area } : {}),
      ...(index !== undefined ? { index } : {}),
      ...(start ? { start: true } : {}),
      ...(mode ? { mode } : {}),
    });
  }

  /** A tap on a room in queue mode: queue its area, or take it off. (The
   *  room being cleaned stays - Skip moves on from it.) */
  private _queueTap(q: QueueInfo, area: string): void {
    if (area === q.current) return;
    if (q.queue.includes(area)) this._queue(q, "remove", area);
    else this._queue(q, "add", area, undefined, this._autoStart); // "Start queue automatically": no Start press needed
  }

  /** Every area the vacuum cleans, in the areas' order - the queue's
   *  buttons (rooms on another map, or on none, too). */
  private _queueAreas(q: QueueInfo): string[] {
    const order = new Map((this._doc?.areas ?? []).map((a, i) => [a.id, i]));
    return [...q.cleanable].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || this._areaLabel(a).localeCompare(this._areaLabel(b)));
  }

  private _areaLabel(area: string): string {
    return (
      this._doc?.areas.find((a) => a.id === area)?.short_name ??
      this.hass?.areas?.[area]?.name ??
      // (one of a vacuum's own rooms that has no room: its vacuum zone - Google homes)
      Object.values(this._doc?.vacuums ?? {}).flatMap((v) => v.zones ?? []).find((z) => z.id === area)?.name ??
      area
    );
  }

  /** Queue mode's map toggle: only the maps with rooms the vacuum cleans. */
  private _renderQueueMaps(maps: MapData[], map: MapData | undefined): TemplateResult | typeof nothing {
    if (maps.length < 2) return nothing;
    return html`<div class="navgroup" role="group" aria-label=${t("editor.maps")}>
      <span class="navlabel"><ha-icon icon="mdi:map-outline"></ha-icon></span>
      ${maps.map(
        (m) => html`<button class="floor ${m.id === map?.id ? "on" : ""}" aria-pressed=${m.id === map?.id} @click=${() => {
          this._mapZone = null;
          this._mapOpen = m.id;
        }}>${m.name}</button>`,
      )}
    </div>`;
  }

  /** Queue mode's bar: the status, Start / Pause / Skip / Stop, and the
   *  queue in order (each: move earlier / later, remove). */
  private _renderQueueBar(q: QueueInfo): TemplateResult {
    const st = this.hass?.states[q.sensor];
    const status = vacuumStatus(st);
    const vac = this.hass?.states[q.vacuum]?.state;
    const running = vac === "cleaning";
    const paused = vac === "paused";
    const n = q.queue.length;
    const waiting = this._queueWaiting(q);
    // the queue's own estimates (robot.py RoomTimes): each room's, the whole queue's
    const mins = vacuumQueueMinutes(st);
    const total = vacuumTotal(st);
    const qtime = (m: number | null) => (m ? html`<span class="qtime">${formatMinutes(m)}</span>` : nothing);
    return html`<div class="editbar queuebar">
        <span class="qstatus vac-${status.cls}">${waiting ? html`<span class="qwait">${stopwatch(t("common.waiting"))}</span>` : nothing}${status.text}</span>
        <button class="pill primary" ?disabled=${!n && !paused && !(st?.attributes.alert !== "none" && q.current)} @click=${() => this._queue(q, "start")}>
          <ha-icon icon="mdi:play"></ha-icon> ${paused ? t("queue.resume") : t("queue.start")}
        </button>
        <button class="layout" title=${t("queue.pause")} ?disabled=${!running} @click=${() => this._queue(q, "pause")}><ha-icon icon="mdi:pause"></ha-icon></button>
        <button class="layout" title=${t("queue.skip")} ?disabled=${!q.current} @click=${() => this._queue(q, "skip")}>
          <ha-icon icon="mdi:skip-next"></ha-icon>
        </button>
        <button class="layout" title=${t("queue.stop")} ?disabled=${!q.current && !n && !running && !paused} @click=${() => this._queue(q, "stop")}>
          <ha-icon icon="mdi:stop"></ha-icon>
        </button>
        <span class="qauto">
          <span>${t("queue.auto_start")}</span>
          ${toggle(this._autoStart, (on) => {
            this._autoStart = on;
            save(STORE_QUEUE_AUTOSTART, on ? "1" : "0");
          }, t("queue.auto_start"), this.theme)}
        </span>
        <span class="grow"></span>
        ${host().moreInfo
          ? html`<button class="pill" title=${t("queue.ha_card_tip")} @click=${() => this._moreInfo(q.vacuum)}>${t("queue.ha_card")}</button>`
          : nothing /* (an app: no Home Assistant cards) */}
      </div>
      <div class="context queue-mode" ?hidden=${q.modes.length < 2 /* (no clean modes: it only vacuums - or only mops) */}>
            <span class="tool-name"><ha-icon icon="mdi:spray-bottle"></ha-icon>${t("queue.cleaning")}</span>
            <span class="qchips" role="group" aria-label=${t("queue.cleaning")}>
              ${CLEAN_CHOICES.filter(([m]) => q.modes.includes(m)).map(
                ([m, key, icon]) => html`<button class="qarea qmode ${q.mode === m ? "on" : ""}" aria-pressed=${q.mode === m} @click=${() => q.mode !== m && this._queue(q, "mode", undefined, undefined, false, m)}>
                  <ha-icon icon=${icon}></ha-icon>${t(key)}
                </button>`,
              )}
            </span>
          </div>
      <div class="context queue-areas">
        <span class="tool-name"><ha-icon icon="mdi:floor-plan"></ha-icon>${t("queue.rooms")}</span>
        <span class="qchips">
          ${this._queueAreas(q).map((a) => {
            const k = q.queue.indexOf(a);
            const cur = a === q.current;
            return html`<button
              class="qarea ${roomState(q, a) ?? ""} ${cur ? "current" : ""}"
              aria-pressed=${k >= 0 || cur}
              title=${cur ? t("queue.being_cleaned") : k >= 0 ? t("queue.take_off") : t("queue.add_to")}
              @click=${() => this._queueTap(q, a)}
            >
              ${waiting && waiting.area === a
                ? html`<span class="qwait">${stopwatch(t("common.waiting"))}</span>`
                : cur
                  ? html`<ha-icon icon="mdi:play"></ha-icon>`
                  : k >= 0
                    ? html`<b>${k + 1}</b>`
                    : nothing}${this._areaLabel(a)}
            </button>`;
          })}
        </span>
      </div>
      <div class="context queue-line">
        <span class="tool-name"><ha-icon icon="mdi:format-list-numbered"></ha-icon>${t("queue.queue")}</span>
        ${q.current
          ? html`<span class="qchip current ${roomState(q, q.current) ?? ""}" title=${t("queue.being_cleaned")}><ha-icon icon="mdi:play"></ha-icon>${this._areaLabel(q.current)}${qtime(vacuumLeft(st))}</span>`
          : nothing}
        ${n
          ? html`<span class="qchips">
              ${q.queue.map(
                (a, k) => html`<span class="qchip" title=${q.vacuumed.includes(a) ? t("queue.mop_pass") : nothing}>
                  <b>${k + 1}</b>${q.vacuumed.includes(a) ? html`<ha-icon class="qmop" icon="mdi:water"></ha-icon>` : nothing} ${this._areaLabel(a)}${qtime(mins[k] ?? null)}
                  ${k > 0 ? html`<button class="qmini" title=${t("common.earlier")} @click=${() => this._queue(q, "move", a, k - 1)}><ha-icon icon="mdi:chevron-left"></ha-icon></button>` : nothing}
                  ${k < n - 1 ? html`<button class="qmini" title=${t("common.later")} @click=${() => this._queue(q, "move", a, k + 1)}><ha-icon icon="mdi:chevron-right"></ha-icon></button>` : nothing}
                  <button class="qmini" title=${t("common.remove")} @click=${() => this._queue(q, "remove", a)}><ha-icon icon="mdi:close"></ha-icon></button>
                </span>`,
              )}${q.dock ? html`<span class="hint">${t("queue.mop_at_dock")}</span>` : nothing}
            </span>
            ${total ? html`<span class="qtotal">${t("queue.all_done", { time: formatMinutes(total) })}</span>` : nothing}
            <button class="pill" title=${t("queue.clear_tip")} @click=${() => this._queue(q, "clear")}>${t("queue.clear")}</button>`
          : html`<span class="hint">${q.current ? t("queue.nothing_next") : t("queue.tap_rooms")}</span>`}
      </div>`;
  }

  private _closeMap(): void {
    if (this._mapEdit?.undo.length) {
      this._askUnsaved = "close-map";
      return;
    }
    this._endMapEdit();
    this._mapOpen = undefined;
  }

  /** Cancel (leave marker editing): with changes, ask first - a whole
   *  session is never dropped by one tap (docs/UI.md). */
  private _cancelMapEdit(): void {
    if (this._me.changed) this._askUnsaved = "end-edit";
    else this._endMapEdit();
  }

  private _endMapEdit(): void {
    this._me.end();
    this._mapHelp = false;
    this._askUnsaved = "";
    if (this._photoArea) this._closePhoto();
  }

  /** The Photo Editor's area from where you are: the room the map is
   *  zoomed into, else the area whose tiles are on screen. */
  private _photoEditorArea(): string | undefined {
    if (this._mapOpen && this._mapZone?.area) return this._mapZone.area;
    return this._current?.id;
  }

  /** The Photo Editor on `area` (none: where you are), on `photo` (none:
   *  the last one edited there, else its first). Another editor with
   *  unsaved changes: asked first. `back`: opened from a dialog (Areas) - back to it. */
  private async _openPhotoEditor(area?: string, photo?: string, back?: RoomTilesPanel["_photoBack"]): Promise<void> {
    // from the photo view: on the photo on screen, back to the view after
    const fromView = this._photoArea && this._photoMode === "view" ? { area: this._photoArea, photo: this._photoOpen } : undefined;
    if (!(await this._leaveEditors())) return;
    const where = area ?? fromView?.area ?? this._photoEditorArea();
    if (!where) return;
    photo = photo ?? fromView?.photo;
    if (fromView && !back) back = { view: true };
    this._photoMode = "edit";
    if (this._editing) this._toggleEditing();
    this._photoBack = back;
    this._dialog = undefined;
    this._mapOpen = undefined;
    this._vacQueue = undefined;
    await this._showPhoto(where, photo);
  }

  /** On `area`'s `photo` (none: the last edited there, else its first),
   *  placing its markers. */
  private async _showPhoto(area: string, photo?: string): Promise<void> {
    const list = areaPhotos(this._doc, area);
    const last = load(homeKey(STORE_LAST_PHOTO));
    const p = list.find((x) => x.id === photo) ?? list.find((x) => x.id === last) ?? list[0];
    this._photoArea = area;
    this._photoOpen = p?.id;
    this._photoPick = false;
    if (!p) return;
    save(homeKey(STORE_LAST_PHOTO), p.id);
    if (this._photoMode !== "edit") return; // (the photo view: no editing)
    await this.updateComplete;
    this._me.start({ kind: "photo", photo: p });
  }

  /** The tiles' Photos button: the area's photos (the last one looked at
   *  there, else its first), markers working as on the map. */
  private _openPhotoView(): void {
    const area = this._current?.id;
    if (!area) return;
    if (this._editing) this._toggleEditing();
    this._photoMode = "view";
    this._photoBack = undefined;
    void this._showPhoto(area);
  }

  /** A photo link (on a map or a photo): its photo in the photo view - over
   *  the map, X goes back there; from a photo, the view goes on. */
  private _openLinkedPhoto(id: string): void {
    const p = this._doc?.photos?.find((x) => x.id === id);
    if (!p) return;
    if (this._photoArea && this._photoMode === "view") return this._goPhoto(p.area, p.id);
    this._photoMode = "view";
    this._photoBack = undefined;
    void this._showPhoto(p.area, p.id);
  }

  /** Another photo (the arrows, the picker): unsaved changes asked first. */
  private _goPhoto(area: string, photo?: string): void {
    this._photoPick = false;
    if (area === this._photoArea && (photo ?? this._photoOpen) === this._photoOpen && this._photoOpen) return;
    if (this._me.changed) {
      this._photoGo = { area, photo };
      this._askUnsaved = "go-photo";
      return;
    }
    this._me.end();
    void this._showPhoto(area, photo);
  }

  /** The arrows: the area's next / previous photo, round and round. */
  private _stepPhoto(dir: 1 | -1): void {
    const area = this._photoArea;
    const list = area ? areaPhotos(this._doc, area) : [];
    if (!area || list.length < 2) return;
    const i = list.findIndex((p) => p.id === this._photoOpen);
    this._goPhoto(area, list[(i + dir + list.length) % list.length].id);
  }

  /** After "go-photo"'s Save / Discard: there. */
  private _goAfterPhotoAsk(): void {
    const g = this._photoGo;
    this._photoGo = undefined;
    this._askUnsaved = "";
    if (g) void this._showPhoto(g.area, g.photo);
  }

  /** A picture chosen to add (Add photo): its crop opens. */
  private _choosePhoto(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // (the same file can be chosen again)
    if (file) this._photoAdd = file;
  }

  /** The Photo Editor follows the doc (changed here or on another device):
   *  a photo just added opens once the doc has it; the open photo moved to
   *  another area: the editor goes with it; deleted, or none open while the
   *  area has some: one of the area's opens (none left: "No photos"). */
  private _photoFollow(): void {
    const area = this._photoArea;
    const w = this._photoAwait;
    if (w && (w.area !== area || Date.now() > w.until)) this._photoAwait = undefined;
    if (!area || this._askUnsaved || this._photoAdd) return;
    const list = areaPhotos(this._doc, area);
    const pending = this._photoAwait;
    if (pending && list.some((p) => p.id === pending.photo)) {
      this._photoAwait = undefined;
      if (pending.photo !== this._photoOpen) this._goPhoto(area, pending.photo);
      return;
    }
    if (this._photoOpen && !list.some((p) => p.id === this._photoOpen)) {
      // moved to another area (Photo settings, another device): the editor goes with it
      const moved = this._doc?.photos?.find((p) => p.id === this._photoOpen);
      if (moved) {
        this._photoArea = moved.area;
        return;
      }
      this._me.end(); // (deleted: nothing left to save to)
      void this._showPhoto(area);
      return;
    }
    if (!this._photoOpen && list.length) void this._showPhoto(area);
  }

  /** The Photo Editor closes: back to the dialog it was opened from. */
  private _closePhoto(): void {
    const back = this._photoBack;
    if (back?.view && this._photoArea) {
      // the Photo Editor opened from the photo view: back to it (same photo)
      this._photoBack = undefined;
      this._photoMode = "view";
      this._photoPick = false;
      this._photoSettings = false;
      this._photoAdd = undefined;
      return;
    }
    this._photoArea = undefined;
    this._photoOpen = undefined;
    this._photoBack = undefined;
    this._photoPick = false;
    this._photoAdd = undefined;
    this._photoAwait = undefined;
    this._photoSettings = false;
    if (back?.dialog) this._dialog = back.dialog;
  }

  /** The Photo Editor: an area's photo full screen, placing its markers
   *  (marker-edit.ts - the Layer Editor's editing on the photo's one layer);
   *  the arrows go through the area's photos, the title picks another. */
  private _renderPhotoScreen(): TemplateResult {
    if (this._photoMode === "view") return this._renderPhotoView();
    const area = this._photoArea!;
    const list = areaPhotos(this._doc, area);
    const photo = list.find((p) => p.id === this._photoOpen);
    const ed = photo ? this._mapEdit : undefined;
    const me = this._me;
    const a = this._doc?.areas.find((x) => x.id === area);
    const admin = !!this.hass?.user?.is_admin; // (the picture goes to the house's data: shared().addPhoto)
    // Add photo: a picture from the device; Take photo (touch screens - a
    // phone's or tablet's camera): the camera opens at once
    const addLabel = (cls: string) => {
      const pill = cls.includes("pill");
      const one = (take: boolean) => {
        const label = take ? t("photos.take") : t("photos.add");
        const icon = take ? "mdi:camera" : "mdi:image-plus";
        return photosFull(this._doc)
          ? // (as many as there can be: a note says so - before a picture is chosen)
            html`<button class="${cls}" data-tip=${take ? "take-photo" : "add-photo"} title=${label} @click=${() => (this._photosFull = true)}>
              <ha-icon icon=${icon}></ha-icon>${pill ? label : nothing}
            </button>`
          : html`<label class="${cls}" data-tip=${take ? "take-photo" : "add-photo"} title=${label}>
              <ha-icon icon=${icon}></ha-icon>${pill ? label : nothing}
              ${take
                ? html`<input type="file" accept="image/*" capture="environment" @change=${(e: Event) => this._choosePhoto(e)} />`
                : html`<input type="file" accept="image/jpeg,image/png,image/webp" @change=${(e: Event) => this._choosePhoto(e)} />`}
            </label>`;
      };
      return html`${one(false)}${hasCamera() ? one(true) : nothing}`;
    };
    return html`
      <div class="mapscreen">
        <div class="toolbar">
          ${this._screenButton()}
          <button class="map-title area-name" title=${t("photos.pick")} @click=${() => (this._photoPick = !this._photoPick)}>
            <span class="area-text">${t("photos.editor")}<span class="of-mode"> · ${a?.name ?? area}${photo ? ` · ${photo.name}` : ""}</span></span>
            <ha-icon icon="mdi:menu-down"></ha-icon>
          </button>
          <div class="tools">
            ${admin ? addLabel("layout add-photo") : nothing}
            <button class="layout" title=${t("help.dialog")} @click=${() => (this._mapHelp = true)}>
              ${this._helpIcon()}
            </button>
            ${this._settingsButton()}
            <button class="layout" title=${t("photos.close_editor")} @click=${() => this._cancelMapEdit()}>
              <ha-icon icon="mdi:close"></ha-icon>
            </button>
          </div>
        </div>
        ${photo && ed
          ? me.renderBar(
              { kind: "photo", photo },
              html`<button class="pill" data-tip="photo-settings" @click=${() => (this._photoSettings = true)}>
                <ha-icon icon="mdi:image-edit-outline"></ha-icon>${t("photos.settings")}
              </button>`,
            )
          : nothing}
        ${photo
          ? html`<div class="photo-stage"><div class="photo-frame"><rt-map
              .hass=${this.hass}
              .doc=${this._doc}
              .map=${photoMap(photo)}
              .photo=${photo}
              .remember=${false}
              .theme=${this.theme}
              .editing=${!!ed}
              .editLayer=${ed?.layer}
              .markersOverride=${ed?.draft}
              .names=${me.names}
              .states=${me.states}
              .selectedIds=${me.sel}
              .boxMode=${me.tool === "box"}
              .more=${me.more}
              .crosshair=${me.tool === "add"}
              .placing=${me.tool === "link"}
              @place=${(e: CustomEvent) => me.place(e.detail.x, e.detail.y)}
              @select=${(e: CustomEvent) => (me.sel = e.detail.ids)}
              @stack=${(e: CustomEvent) => (me.stack = e.detail.ids.length ? e.detail.ids : undefined)}
              @markers-moved=${(e: CustomEvent) => me.moved(e.detail.ids, e.detail.dx, e.detail.dy)}
              @popup=${(e: CustomEvent) => this._openPopup(e.detail)}
            ></rt-map>${this._photoArrows(list.length)}</div></div>`
          : html`<div class="photo-empty">
              <ha-icon icon="mdi:image-off-outline"></ha-icon>
              <div>${t("photos.none_in", { area: a?.name ?? area })}</div>
              ${admin ? html`<div class="photo-adds">${addLabel("pill primary add-photo")}</div>` : nothing}
            </div>`}
        ${ed ? me.renderSheet() : nothing}
        ${me.renderPicker()}
        ${this._photoPick ? this._renderPhotoPicker() : nothing}
        ${this._mapHelp ? html`<rt-map-help mode="photo" @close=${() => (this._mapHelp = false)}></rt-map-help>` : nothing}
        ${this._photoSettings && photo
          ? html`<rt-photo-settings
              .hass=${this.hass}
              .doc=${this._doc}
              .photo=${photo.id}
              @close=${() => (this._photoSettings = false)}
              @area=${(e: CustomEvent) => (this._photoArea = e.detail.area)}
              @removed=${() => {
                // (its marker changes go with it)
                this._photoSettings = false;
                me.end();
                void this._showPhoto(area);
              }}
            ></rt-photo-settings>`
          : nothing}
        ${this._photoAdd
          ? html`<rt-photo-crop
              .hass=${this.hass}
              .file=${this._photoAdd}
              .doc=${this._doc}
              .area=${area}
              .defaultName=${freePhotoName(this._doc, a?.short_name ?? a?.name ?? "", list.length + 1)}
              @close=${(e: CustomEvent) => {
                // added: that photo opens once the doc has it (the doc can
                // come before or after the upload's answer)
                const added = e.detail?.photo as string | undefined;
                this._photoAwait = added ? { area, photo: added, until: Date.now() + 30000 } : undefined;
                this._photoAdd = undefined;
              }}
            ></rt-photo-crop>`
          : nothing}
        ${this._photosFull
          ? html`<rt-photos-full .max=${this._doc?.max_photos ?? 0} @close=${() => (this._photosFull = false)}></rt-photos-full>`
          : nothing}
        ${this._askUnsaved
          ? html`<rt-unsaved
              what="photo"
              @keep=${() => {
                this._askUnsaved = "";
                this._photoGo = undefined;
                this._resolveAsk(false);
              }}
              @discard=${() => {
                const then = this._askUnsaved;
                if (then === "go-photo") {
                  me.end();
                  return this._goAfterPhotoAsk();
                }
                if (then === "leave") this._photoBack = undefined; // (another screen opens next)
                this._endMapEdit();
                if (then === "leave") this._resolveAsk(true);
              }}
              @save=${async () => {
                const then = this._askUnsaved;
                this._askUnsaved = "";
                if (!(await me.save())) {
                  this._photoGo = undefined;
                  this._resolveAsk(false);
                  return; // not saved: stay
                }
                if (then === "go-photo") return this._goAfterPhotoAsk();
                if (then === "leave") this._photoBack = undefined;
                this._endMapEdit();
                if (then === "leave") this._resolveAsk(true);
              }}
            ></rt-unsaved>`
          : nothing}
      </div>
    `;
  }

  /** The photo view (the tiles' Photos button): an area's photo full screen,
   *  its markers working as on the map (a tap switches a light, a long press
   *  opens its tile); swipes and the arrows go through the area's photos,
   *  the title picks another; X: back to the tiles. */
  private _renderPhotoView(): TemplateResult {
    const area = this._photoArea!;
    const list = areaPhotos(this._doc, area);
    const photo = list.find((p) => p.id === this._photoOpen);
    const a = this._doc?.areas.find((x) => x.id === area);
    return html`
      <div class="mapscreen">
        <div class="toolbar">
          ${this._screenButton()}
          <button class="map-title area-name" title=${t("photos.pick")} @click=${() => (this._photoPick = !this._photoPick)}>
            <span class="area-text">${a?.short_name ?? a?.name ?? area}${photo ? html`<span class="of-mode"> · ${photo.name}</span>` : nothing}</span>
            <ha-icon icon="mdi:menu-down"></ha-icon>
          </button>
          <div class="tools">
            <button class="layout" title=${t("help.dialog")} @click=${() => (this._mapHelp = true)}>${this._helpIcon()}</button>
            ${this._settingsButton()}
            <button class="layout" title=${t("photos.close_view")} @click=${() => this._closePhoto()}>
              <ha-icon icon="mdi:close"></ha-icon>
            </button>
          </div>
        </div>
        ${photo
          ? html`<div class="photo-stage"><div class="photo-frame"><rt-map
              .hass=${this.hass}
              .doc=${this._doc}
              .map=${photoMap(photo)}
              .photo=${photo}
              .remember=${false}
              .theme=${this.theme}
              @popup=${(e: CustomEvent) => this._openPopup(e.detail)}
              @swipe=${(e: CustomEvent) => this._stepPhoto(e.detail.dir)}
              @go-photo=${(e: CustomEvent) => this._openLinkedPhoto(e.detail.photo)}
            ></rt-map>${this._photoArrows(list.length)}</div></div>`
          : html`<div class="photo-empty">
              <ha-icon icon="mdi:image-off-outline"></ha-icon>
              <div>${t("photos.none_in", { area: a?.name ?? area })}</div>
            </div>`}
        ${this._photoPick ? this._renderPhotoPicker() : nothing}
        ${this._mapHelp ? html`<rt-map-help mode="photo-view" @close=${() => (this._mapHelp = false)}></rt-map-help>` : nothing}
      </div>
    `;
  }

  /** The Photo Editor title's picker: this area's photos (the arrows'
   *  order), then every other area by name with how many photos it has -
   *  there, on its last edited (else first) photo. */
  private _renderPhotoPicker(): TemplateResult {
    const close = () => (this._photoPick = false);
    const here = this._photoArea;
    const areas = this._doc?.areas ?? [];
    const a = areas.find((x) => x.id === here);
    const photos = here ? areaPhotos(this._doc, here) : [];
    const others = areas.filter((x) => x.id !== here);
    return html`
      <div class="scrim" style="z-index:6" @click=${close}></div>
      <div class="picker" style="z-index:7" role="dialog" aria-label=${t("photos.pick")}>
        ${photos.length
          ? html`<div class="pick-head">${a?.name ?? here}</div>
              ${photos.map(
                (p) => html`<button class="pick photo ${p.id === this._photoOpen ? "selected" : ""}" title=${p.name} @click=${() => this._goPhoto(here!, p.id)}>
                  <rt-photo-img .hass=${this.hass} .file=${p.file} .crop=${p.crop} size="thumb"></rt-photo-img>
                  <span>${p.name}</span>
                </button>`,
              )}`
          : nothing}
        ${others.length
          ? html`<div class="pick-head">${t("photos.other_areas")}</div>
              ${others.map((x) => {
                const n = areaPhotos(this._doc, x.id).length;
                return html`<button class="pick" title=${x.name} @click=${() => this._goPhoto(x.id)}>
                  ${x.name}<span class="pick-map">${n ? tn("photos.n_photos", n) : t("photos.no_photos")}</span>
                </button>`;
              })}`
          : nothing}
      </div>
    `;
  }


  private _openPopup(detail: { entity: string; kind: Tile["kind"]; x: number; y: number }): void {
    this._popup = detail;
    this._popupAt = Date.now();
    window.clearTimeout(this._popupTimer);
    this._armPopupTimer(); // idle: close
  }

  /** The map editor, over the map screen. */
  private _renderPlanEditor(): TemplateResult {
    const id = this._planEdit!;
    const map = this._maps.find((m) => m.id === id);
    if (!map) return html`<div class="mapscreen">${this._screen(t("screen.loading_map"), undefined, undefined, true)}</div>`; // just added
    return html`<rt-plan-editor
      .hass=${this.hass}
      .doc=${this._doc}
      .map=${map}
      .theme=${this.theme}
      .openDialog=${this._planDialog}
      .openVacuum=${this._planVacuum}
      .returnAfterSettings=${!!this._returnTo}
      .screenButton=${this._screenButton()}
      .settingsDot=${this._settingsDot()}
      @close=${() => {
        this._planEdit = undefined;
        this._planDialog = undefined;
        this._planVacuum = undefined;
        this._returnFromPlan();
      }}
      @open-map=${(e: CustomEvent) => {
        this._planEdit = e.detail.map;
        this._mapOpen = e.detail.map;
      }}
      @settings-menu=${() => (this._menu = !this._menu)}
      @map-removed=${() => {
        this._returnTo = undefined; // its map is gone
        this._planEdit = undefined;
        this._mapOpen = this._maps.find((m) => m.id !== id)?.id;
      }}
    ></rt-plan-editor>`;
  }

  private _resolveAsk(ok: boolean): void {
    const r = this._afterAsk;
    this._afterAsk = undefined;
    r?.(ok);
  }

  /** Close whichever map editor is open - asking about unsaved changes
   *  (Save changes / Discard / Keep editing) - before another screen opens.
   *  False: Keep editing (stay). */
  private async _leaveEditors(): Promise<boolean> {
    if (this._planEdit) {
      const el = this.renderRoot.querySelector<HTMLElement & { leave(): Promise<boolean> }>("rt-plan-editor");
      if (el && !(await el.leave())) return false;
      this._planEdit = undefined;
      this._planDialog = undefined;
      this._planVacuum = undefined;
      this._returnTo = undefined;
    }
    if (this._mapEdit) {
      if (this._mapEdit.undo.length) {
        const ok = await new Promise<boolean>((resolve) => {
          this._afterAsk = resolve;
          this._askUnsaved = "leave";
        });
        if (!ok) return false;
      }
      this._photoBack = undefined; // (another screen opens: not back to the Photos list)
      this._endMapEdit();
    }
    if (this._photoArea) {
      this._photoBack = undefined;
      this._closePhoto();
    }
    return true;
  }

  /** After "go-room"'s Save / Discard: the room on the other map, still in
   *  the Layer Editor. */
  private _goAfterUnsaved(): void {
    const g = this._goAfterAsk;
    this._goAfterAsk = undefined;
    const next = g && this._maps.find((x) => x.id === g.map);
    if (!g || !next) return;
    this._endMapEdit();
    this._openRoomOn(g.map, g.zone);
    void this.updateComplete.then(() => this._me.start({ kind: "map", map: next }));
  }

  /** Back from the map editor to the Layer Editor it was opened from (its
   *  layer settings link): the same map, layer and view. */
  private _returnFromPlan(): void {
    const r = this._returnTo;
    this._returnTo = undefined;
    if (!r) return;
    const map = this._maps.find((m) => m.id === r.map);
    if (!map) return;
    this._mapOpen = map.id;
    this._mapFocus = undefined;
    this._mapFocusArea = undefined;
    this._mapStartView = r.cam;
    // a layer added there (e.g. from the "+ Add layer" link): edit that one
    const added = (map.layers ?? []).map((l) => l.id).filter((id) => !r.layers.includes(id));
    void this.updateComplete.then(() => {
      this._mapStartView = undefined;
      this._me.start({ kind: "map", map }, added[added.length - 1] ?? r.layer);
    });
  }

  /** The top bar's first button - the same in the tile view and on the map:
   *  Home Assistant's menu, or full screen (covering HA's sidebar). */
  private _screenButton(): TemplateResult | typeof nothing {
    if (host().ownScreen) return nothing; // (an app: nothing of HA's around it)
    if (this._portrait)
      return this.narrow
        ? html`<button class="layout back" title=${t("panel.ha_menu")} @click=${() => this._haMenu()}>
            <ha-icon icon="mdi:menu"></ha-icon>
          </button>`
        : nothing;
    return this._covering
      ? html`<button class="layout back" title=${t("panel.show_ha_menu")} @click=${() => this._haMenu()}>
          <ha-icon icon="mdi:menu"></ha-icon>
        </button>`
      : html`<button class="layout back" title=${t("panel.full_screen")} @click=${() => this._fullScreen()}>
          <ha-icon icon="mdi:fullscreen"></ha-icon>
        </button>`;
  }

  private _renderMapScreen(): TemplateResult {
    // a vacuum's room queue: the maps it cleans on, its view of them
    const q = this._vacQueue ? queueInfo(this.hass, this._doc, this._vacQueue) : undefined;
    // placing markers: on whichever map it is; else the maps people see
    const maps = q ? (queueMaps(this._maps, q).length ? queueMaps(this._maps, q) : this._maps) : this._mapEdit ? this._maps : this._viewMaps;
    const map = maps.find((m) => m.id === this._mapOpen) ?? maps[0];
    const zone = this._mapZone;
    // wide (panels, tablets, desktop): the map / layer groups in the top bar
    const wide = this._box.w >= NAV_IN_TOOLBAR_FROM;
    const nav = q ? this._renderQueueMaps(maps, map) : this._renderMapNav(maps, map);
    return html`
      <div class="mapscreen ${wide ? "wide" : ""}">
        <div class="toolbar">
          ${this._screenButton()}
          ${zone
            ? html`<button class="layout back" title=${t("panel.whole_map")} @click=${() => this.renderRoot.querySelector<RtMap>("rt-map")?.zoomToZone(undefined)}>
                <ha-icon icon="mdi:arrow-left"></ha-icon>
              </button>`
            : nothing}
          ${q
            ? html`<div class="map-title">${q.name} <span class="of-mode">· ${t("help.title.queue")}</span></div>`
            : this._mapEdit
            ? // the whole title picks (a phone cuts it short: the ▼ stays)
              html`<button class="map-title area-name" title=${t("panel.go_to_room")} @click=${() => (this._mapPick = !this._mapPick)}>
                <span class="area-text">${t("help.title.markers")}<span class="of-mode"> · ${this._roomTitle(zone) || map?.name || t("help.title.view")}</span></span>
                <ha-icon icon="mdi:menu-down"></ha-icon>
              </button>`
            : // like the tiles' area name: tap it to go to another room (any map)
              html`<button class="map-title area-name" title=${t("panel.go_to_room")} @click=${() => (this._mapPick = !this._mapPick)}>
                <span class="area-text">${this._roomTitle(zone) || map?.name || t("help.title.view")}</span>
                <ha-icon icon="mdi:menu-down"></ha-icon>
              </button>`}
          ${wide ? html`<div class="navslot in-bar">${this._mapEdit ? nothing : nav}</div>` : nothing}
          <div class="tools">
            ${this._mapEdit
              ? // the same top-right buttons as every screen: Help, Settings
                html`<button class="layout" title=${t("help.dialog")} @click=${() => (this._mapHelp = true)}>
                    ${this._helpIcon()}
                  </button>
                  ${this._settingsButton()}`
              : // the tiles' top-right buttons: Help, Settings (the editors are in its menu)
                html`<button class="layout" title=${t("help.dialog")} @click=${() => (this._mapHelp = true)}>
                    ${this._helpIcon()}
                  </button>
                  ${this._settingsButton()}`}
            <button
              class="layout"
              title=${q ? t("panel.close_queue") : this._mapEdit ? t("panel.close_layers") : t("panel.close_map")}
              @click=${() => (q ? this._closeQueue() : this._mapEdit ? this._cancelMapEdit() : this._closeMap())}
            >
              <ha-icon icon="mdi:close"></ha-icon>
            </button>
          </div>
        </div>
        ${q
          ? html`${!wide && nav !== nothing ? html`<div class="navslot row">${nav}</div>` : nothing}${this._renderQueueBar(q)}`
          : this._mapEdit && map
            ? this._me.renderBar({ kind: "map", map })
            : !wide && nav !== nothing
              ? html`<div class="navslot row">${nav}</div>`
              : nothing}
        <rt-map
          .hass=${this.hass}
          .doc=${this._doc}
          .map=${map ? this._me.editMap(map) : map}
          .focusZone=${this._mapFocus}
          .focusArea=${this._mapFocusArea}
          .remember=${this._mapRemember}
          .startView=${this._mapStartView}
          .theme=${this.theme}
          .editing=${!!this._mapEdit}
          .editLayer=${this._mapEdit?.layer}
          .markersOverride=${this._mapEdit?.draft}
          .names=${this._me.names}
          .states=${this._me.states}
          .queueView=${q ? queueView(q) : undefined}
          @queue-tap=${(e: CustomEvent) => q && this._queueTap(q, e.detail.area)}
          .selectedIds=${this._me.sel}
          .boxMode=${this._me.tool === "box"}
          .more=${this._me.more}
          .crosshair=${this._me.tool === "add"}
          .placing=${this._me.tool === "link"}
          @place=${(e: CustomEvent) => this._me.place(e.detail.x, e.detail.y)}
          @crosshair-area=${(e: CustomEvent) => (this._me.crossArea = e.detail.area)}
          @select=${(e: CustomEvent) => (this._me.sel = e.detail.ids)}
          @stack=${(e: CustomEvent) => (this._me.stack = e.detail.ids.length ? e.detail.ids : undefined)}
          @markers-moved=${(e: CustomEvent) => this._me.moved(e.detail.ids, e.detail.dx, e.detail.dy)}
          @zone=${(e: CustomEvent) => (this._mapZone = e.detail.zone)}
          @layer=${(e: CustomEvent) => {
            this._mapLayerId = e.detail.layer.id;
            this._mapLayersShown = e.detail.shown ?? [e.detail.layer.id];
          }}
          @popup=${(e: CustomEvent) => this._openPopup(e.detail)}
          @layer-settings=${() => this._openLayerSettings()}
          @edit-layer=${(e: CustomEvent) => this._me.setLayer(e.detail.layer)}
          @go-map=${(e: CustomEvent) => {
            if (this._mapEdit || !this._maps.some((m) => m.id === e.detail.to)) return;
            this._mapOpen = e.detail.to;
            this._mapZone = null;
          }}
          @go-photo=${(e: CustomEvent) => !this._mapEdit && this._openLinkedPhoto(e.detail.photo)}
        ></rt-map>
        ${q
          ? html`<div class="qlegend" aria-label=${t("queue.colors")}>
              ${ROOM_STATES.map(([st, label]) => html`<span class="${st}"><i></i>${t(label)}</span>`)}
            </div>`
          : nothing}
        ${this._mapEdit ? this._me.renderSheet() : nothing}
        ${this._mapPick ? this._renderRoomPicker(maps, map, zone) : nothing}
        ${this._mapEdit ? nothing : this._renderNavMenu(maps, map)}
        ${this._me.renderPicker()}
        ${this._mapHelp ? html`<rt-map-help
              mode=${this._vacQueue ? "queue" : this._mapEdit ? "markers" : "view"}
              @close=${() => (this._mapHelp = false)}
              @layer-settings=${() => {
                this._mapHelp = false;
                this._openLayerSettings();
              }}
            ></rt-map-help>` : nothing}
        ${this._askUnsaved
          ? html`<rt-unsaved
              what="map"
              @keep=${() => {
                this._askUnsaved = "";
                this._resolveAsk(false);
              }}
              @discard=${() => {
                const then = this._askUnsaved;
                if (then === "leave") {
                  this._endMapEdit();
                  this._resolveAsk(true);
                  return;
                }
                this._endMapEdit();
                if (then === "close-map") this._mapOpen = undefined;
                if (then === "layer-settings") this._openLayerSettings();
                if (then === "go-room") this._goAfterUnsaved();
              }}
              @save=${async () => {
                const then = this._askUnsaved;
                this._askUnsaved = "";
                await this._me.save();
                if (this._mapEdit) {
                  this._resolveAsk(false);
                  return; // not saved: stay
                }
                if (then === "leave") this._resolveAsk(true);
                if (then === "close-map") this._mapOpen = undefined;
                if (then === "layer-settings") this._openLayerSettings();
                if (then === "go-room") this._goAfterUnsaved();
              }}
            ></rt-unsaved>`
          : nothing}
      </div>
    `;
  }

  /** The groups an entity is in - directly or through another group (a
   *  fixture -> "Art Lights" -> "Living Room Lights") - smallest first. Found
   *  through anything listing members in `entity_id` (light / fan / cover /
   *  switch groups, group.*), but only what can be a TILE is shown. A scene
   *  lists what it sets, but it isn't a group: left out. */
  private _groupsOf(entity: string): string[] {
    const states = this.hass?.states ?? {};
    const members = new Map<string, string[]>();
    for (const [id, st] of Object.entries(states)) {
      const m = st.attributes.entity_id;
      if (Array.isArray(m) && m.length && !id.startsWith("scene.")) members.set(id, m as string[]);
    }
    const found = new Set<string>();
    const queue = [entity];
    while (queue.length) {
      const e = queue.shift()!;
      for (const [g, m] of members) {
        if (g !== entity && !found.has(g) && m.includes(e)) {
          found.add(g);
          queue.push(g);
        }
      }
    }
    // only what can be a tile (a scene / script / plain group isn't one)
    const sources = profileSources(this._doc, this.hass);
    return [...found]
      .filter((g) => canBeTile(this.hass, this._doc, g, sources, true))
      .sort((a, b) => (members.get(a)?.length ?? 0) - (members.get(b)?.length ?? 0));
  }

  /** The scenes that set an entity or one of its groups (`groups`, closest
   *  first) - for the end of its pop-up row: the most specific first (it
   *  directly, then its smallest group...), then by name; at most
   *  POPUP_MAX, with how many more there are. */
  private _scenesOf(entity: string, groups: string[]): { shown: string[]; more: number } {
    const states = this.hass?.states ?? {};
    const sources = profileSources(this._doc, this.hass);
    const rank = (members: string[]): number => {
      if (members.includes(entity)) return 0;
      const i = groups.findIndex((g) => members.includes(g));
      return i < 0 ? -1 : i + 1;
    };
    const all = Object.entries(states)
      .filter(([id, st]) => id.startsWith("scene.") && Array.isArray(st.attributes.entity_id))
      .map(([id, st]) => ({ id, r: rank(st.attributes.entity_id as string[]) }))
      .filter((x) => x.r >= 0 && canBeTile(this.hass, this._doc, x.id, sources, true))
      .sort((a, b) => a.r - b.r || fullName(this.hass, a.id).localeCompare(fullName(this.hass, b.id)))
      .map((x) => x.id);
    return { shown: all.slice(0, POPUP_MAX), more: Math.max(0, all.length - POPUP_MAX) };
  }

  /** A tile kind for an entity: the catalog's, else from HA's state (lights:
   *  colour / dimmable / on-off from their colour modes). */
  private _kindOf(entity: string, fallback: Tile["kind"]): Tile["kind"] {
    const entry = this._catalog(entity);
    if (entry) return entry.kind;
    const st = this.hass?.states[entity];
    if (entity.startsWith("light.")) {
      const modes: string[] = st?.attributes.supported_color_modes ?? [];
      if (modes.some((m) => ["hs", "xy", "rgb", "rgbw", "rgbww", "color_temp"].includes(m))) return "color_light";
      if (modes.includes("brightness")) return "dimmable_light";
      return "onoff_light";
    }
    return fallback;
  }

  /** Where you are: every map and every layer of this one, the current
   *  ones lit - the same pills for both. A tap on a map opens it; on a layer,
   *  zooms to where it starts. Each group only when there's a choice. */
  /** Where you are: every map and every layer of this one, the current
   *  ones lit - the same framed pill groups for both. A tap on a map opens it;
   *  on a layer, zooms to where it starts. Each group only when there's a
   *  choice; a group that doesn't fit collapses to one button that opens its
   *  list (nav-fit.ts). Hidden full + collapsed copies are measured. */
  private _renderMapNav(maps: MapData[], map: MapData | undefined): TemplateResult | typeof nothing {
    const layers = layersOf(map);
    const showMaps = maps.length > 1;
    const showLayers = !!map && layers.length > 1;
    if (!showMaps && !showLayers) return nothing;
    const fit = this._navFit;
    const mapPill = (m: MapData) =>
      html`<button class="floor ${m.id === map?.id ? "on" : ""}" aria-pressed=${m.id === map?.id} @click=${() => this._pickMap(m.id)}>${m.name}</button>`;
    const layerPill = (l: MapLayer) =>
      html`<button class="floor ${this._layerLit(l.id) ? "on" : ""}" aria-pressed=${this._layerLit(l.id)} @click=${() => this._pickLayer(l)}>
        ${l.name}
      </button>`;
    const group = (which: "maps" | "layers", collapsed: boolean, measure = false) => {
      const isMaps = which === "maps";
      const current = isMaps ? map?.name : layers.find((l) => l.id === this._mapLayerId)?.name ?? layers[0]?.name;
      return html`<div
        class="navgroup ${collapsed ? "collapsed" : ""}"
        role=${measure ? "presentation" : "group"}
        aria-label=${isMaps ? t("editor.maps") : t("panel.layers")}
        data-k=${`${which}-${collapsed ? "menu" : "full"}`}
        @click=${collapsed && !measure ? (e: Event) => this._openNav(which, e) : null}
      >
        <span class="navlabel"><ha-icon icon=${isMaps ? "mdi:floor-plan" : "mdi:layers-outline"}></ha-icon>${isMaps ? t("help.title.view") : t("layers.layer")}</span>
        ${collapsed
          ? html`<button class="floor on menu" aria-haspopup="true">
              ${current}<ha-icon icon="mdi:chevron-down"></ha-icon>
            </button>`
          : isMaps
          ? maps.map(mapPill)
          : layers.map(layerPill)}
      </div>`;
    };
    return html`
      ${showMaps ? group("maps", fit.maps) : nothing}
      ${showLayers ? group("layers", fit.layers) : nothing}
      <div class="navmeasure" aria-hidden="true">
        ${showMaps ? html`${group("maps", false, true)}${group("maps", true, true)}` : nothing}
        ${showLayers ? html`${group("layers", false, true)}${group("layers", true, true)}` : nothing}
      </div>
    `;
  }

  /** The map title's picker: the whole map, then this map's rooms (linked
   *  to an HA area or not; not a hidden area's, in the map view) by name -
   *  the same as tapping them on the map. In the Layer Editor (which has no
   *  Map buttons) a Maps row first: another map's markers. */
  private _renderRoomPicker(maps: MapData[], map: MapData | undefined, zone: MapZone | null | undefined): TemplateResult {
    const hiddenAreas = new Set((this._doc?.areas ?? []).filter((a) => a.hidden).map((a) => a.id));
    const rooms = (map?.zones ?? [])
      .filter((z) => !z.vacuum && this._roomTitle(z) && (this._mapEdit || !(z.area && hiddenAreas.has(z.area))))
      .sort((a, b) => this._roomTitle(a).localeCompare(this._roomTitle(b)));
    const close = () => (this._mapPick = false);
    const editing = !!this._mapEdit;
    return html`
      <div class="scrim" style="z-index:6" @click=${close}></div>
      <div class="picker" style="z-index:7" role="dialog" aria-label=${t("panel.go_to_room")}>
        ${editing && maps.length > 1
          ? html`<div class="pick-head">${t("editor.maps")}</div>
              ${maps.map(
                (m) => html`<button class="pick map ${m.id === map?.id ? "selected" : ""}" @click=${() => this._goToMap(m.id)}>
                  <ha-icon icon="mdi:map"></ha-icon> ${m.name}
                </button>`,
              )}
              <div class="pick-head">${t("panel.rooms_on", { name: map?.name ?? "" })}</div>`
          : nothing}
        ${map
          ? html`<button
              class="pick map ${zone ? "" : "selected"}"
              @click=${() => {
                close();
                // placing markers: the whole map stays at the zoom too (the layer stays)
                if (editing) this.renderRoot.querySelector<RtMap>("rt-map")?.centerOnWhole();
                else this.renderRoot.querySelector<RtMap>("rt-map")?.zoomToZone(undefined);
              }}
            >
              <ha-icon icon="mdi:map"></ha-icon> ${editing ? t("panel.whole_map") : map.name}
            </button>`
          : nothing}
        ${rooms.map(
          (z) => html`<button class="pick ${zone?.id === z.id ? "selected" : ""}" title=${this._roomTitle(z)} @click=${() => this._goToRoom(z)}>
            ${this._roomTitle(z)}
          </button>`,
        )}
      </div>
    `;
  }

  /** The Layer Editor's Maps row: that map's markers next (this map's
   *  unsaved changes: Save changes / Discard / Keep editing first). */
  private _goToMap(id: string): void {
    this._mapPick = false;
    if (id === this._mapOpen) return;
    if (this._mapEdit?.undo.length) {
      this._goAfterAsk = { map: id, zone: "" };
      this._askUnsaved = "go-room";
      return;
    }
    this._goAfterAsk = { map: id, zone: "" };
    this._goAfterUnsaved();
  }

  /** A room's name to show: its own, else its area's (a room left
   *  unlabeled on the map). */
  private _roomTitle(z: MapZone | null | undefined): string {
    if (!z) return "";
    return z.name.trim() || (z.area ? this._doc?.areas.find((a) => a.id === z.area)?.name ?? "" : "");
  }

  /** A room on the open map: zoomed into - placing markers, centered at
   *  the same zoom (the layer being edited stays shown). */
  private _goToRoom(z: MapZone): void {
    this._mapPick = false;
    const rtMap = this.renderRoot.querySelector<RtMap>("rt-map");
    if (this._mapEdit) rtMap?.centerOnZone(z.id);
    else rtMap?.zoomToZone(z.id);
  }

  /** Open map `map` zoomed into room `zone` (rt-map: focusZone). */
  private _openRoomOn(map: string, zone: string): void {
    this._navOpen = undefined;
    this._mapFocus = zone || undefined; // "": the map as it opens (its last view)
    this._mapFocusArea = undefined;
    this._mapOpen = map;
    this._mapZone = null;
  }

  private _pickMap(id: string): void {
    this._navOpen = undefined;
    this._mapFocus = undefined;
    this._mapFocusArea = undefined;
    this._mapOpen = id;
    this._mapZone = null;
  }

  private _pickLayer(l: MapLayer): void {
    this._navOpen = undefined;
    this.renderRoot.querySelector<RtMap>("rt-map")?.zoomTo(l.min_zoom);
  }

  /** A collapsed group's list, under its button. */
  private _openNav(which: "maps" | "layers", e: Event): void {
    const b = ((e.currentTarget as HTMLElement).closest(".navgroup") ?? (e.currentTarget as HTMLElement)).getBoundingClientRect();
    const host = this.renderRoot.querySelector(".mapscreen")?.getBoundingClientRect();
    if (!host) return;
    this._navOpen = { which, left: Math.max(8, Math.min(b.left - host.left, host.width - 220)), top: b.bottom - host.top + 6 };
  }

  private _renderNavMenu(maps: MapData[], map: MapData | undefined): TemplateResult | typeof nothing {
    const o = this._navOpen;
    if (!o) return nothing;
    const items =
      o.which === "maps"
        ? maps.map(
            (m) => html`<button class="floor ${m.id === map?.id ? "on" : ""}" aria-pressed=${m.id === map?.id} @click=${() => this._pickMap(m.id)}>${m.name}</button>`,
          )
        : layersOf(map).map(
            (l) => html`<button class="floor ${this._layerLit(l.id) ? "on" : ""}" aria-pressed=${this._layerLit(l.id)} @click=${() => this._pickLayer(l)}>
              ${l.name}
            </button>`,
          );
    return html`<div class="scrim" style="z-index:9" @click=${() => (this._navOpen = undefined)}></div>
      <div class="navlist" style="left:${o.left}px;top:${o.top}px" role="menu" aria-label=${o.which === "maps" ? t("editor.maps") : t("panel.layers")}>${items}</div>`;
  }

  /** After a render: measure the hidden copies, collapse what doesn't fit. */
  private _fitNav(): void {
    const slot = this.renderRoot.querySelector<HTMLElement>(".navslot");
    if (!slot) return;
    const width = (k: string) => slot.querySelector<HTMLElement>(`.navmeasure [data-k="${k}"]`)?.offsetWidth;
    const widths = (g: string) => {
      const full = width(`${g}-full`);
      const menu = width(`${g}-menu`);
      return full !== undefined && menu !== undefined ? { full, menu } : undefined;
    };
    const fit = navFit(slot.clientWidth, 12, widths("maps"), widths("layers"));
    if (fit.maps !== this._navFit.maps || fit.layers !== this._navFit.layers) this._navFit = fit;
  }

  /** The pop-up tile closes after 10 s untouched - not while a dialog opened
   *  from it (a light's color picker) is up: closing that comes back to it. */
  private _armPopupTimer(): void {
    window.clearTimeout(this._popupTimer);
    this._popupTimer = window.setTimeout(() => {
      if (this._colorFor) this._armPopupTimer();
      else this._popup = undefined;
    }, 10000);
  }

  private _renderPopup(): TemplateResult {
    const p = this._popup!;
    // its own tile, then every group it's in (closest first), then the
    // scenes that set it or one of those groups
    const allGroups = this._groupsOf(p.entity);
    const groups = allGroups.slice(0, POPUP_MAX);
    const moreGroups = allGroups.length - groups.length;
    const { shown: scenes, more } = this._scenesOf(p.entity, allGroups);
    const entities = [p.entity, ...groups, ...scenes];
    const tiles: Tile[] = entities.map((e, i) => ({
      kind: this._kindOf(e, i === 0 ? p.kind : e.startsWith("scene.") ? "scene" : "switch"),
      entity: e,
    }));
    const w = Math.min(200, this._box.w * 0.42);
    const h = w / TILE_ASPECT;
    const gap = 10;
    const fit = Math.min(tiles.length, 3, Math.floor((this._box.w - 16 + gap) / (w + gap)) || 1);
    const scrolls = tiles.length > fit || more > 0 || moreGroups > 0;
    // the next tile peeks in when the row scrolls
    const boxW = fit * w + (fit - 1) * gap + (scrolls ? w * 0.35 : 0) + 2 * gap;
    const left = Math.max(8, Math.min(this._box.w - boxW - 8, p.x - (w + 2 * gap) / 2));
    const top = Math.max(8, Math.min(this._box.h - h - 2 * gap - 8, p.y - h - 2 * gap - 24));
    return html`
      <!-- the tap that opened it ends with a click right here: not a close -->
      <div class="scrim" style="z-index:8" @click=${() => Date.now() - this._popupAt > 400 && (this._popup = undefined)}></div>
      <div
        class="popup ${scrolls ? "scrolls" : ""}"
        style="left:${left}px;top:${top}px;width:${boxW}px;--pw:${w}px;--pg:${gap}px"
        @pointerdown=${() => {
          window.clearTimeout(this._popupTimer);
          this._armPopupTimer();
        }}
        @scroll=${() => {
          window.clearTimeout(this._popupTimer);
          this._armPopupTimer();
        }}
      >
        ${tiles.map(
          (tile, i) => html`<div class="popup-item">
              ${this._renderTile(tile)}
              ${i > 0 ? html`<div class="popup-tag">${tile.kind === "scene" ? t("popup.scene") : t("popup.group")}</div>` : nothing}
            </div>
            ${
              // the groups / scenes left out: just how many (any of them can
              // still go on a board or the map)
              i === groups.length && moreGroups
                ? html`<div class="popup-more" role="note">${tn("popup.more_groups", moreGroups)}</div>`
                : nothing
            }`,
        )}
        ${more ? html`<div class="popup-more" role="note">${tn("popup.more_scenes", more)}</div>` : nothing}
      </div>
    `;
  }

  // ---- animations setting ------------------------------------------------------

  private get _motionOn(): boolean {
    return this._motion === "always" || (this._motion === "follow" && !this._reduced);
  }

  private _checkNotice(): void {
    this._notice = this._motion === "follow" && this._reduced && !load(STORE_MOTION_NOTICE);
  }

  /** This device's language: one of LANG_NAMES, or "" for Home Assistant's. */
  private _langOff?: () => void;

  private _setLanguage(code: string): void {
    this._language = code;
    save(STORE_LANGUAGE, code);
  }

  private _themeLink = "";
  private _themeLinkField?: Element; // the link field while it has focus: its help shows
  private _themeLinkBusy = false;
  private _themeLinkMsg?: { text: string; replace?: boolean };

  /** "Add a theme from a link" (administrators: it writes into HA's
   *  config folder): a theme zip or a GitHub repository (user_themes.py). */
  private _themeLinkRow(): TemplateResult {
    const msg = this._themeLinkMsg;
    return html`<div class="setting theme-link">
        <input
          type="url"
          inputmode="url"
          aria-label=${t("theme.add_link")}
          placeholder=${t("theme.link_hint")}
          .value=${this._themeLink}
          @input=${(e: Event) => {
            this._themeLink = (e.target as HTMLInputElement).value;
            this._themeLinkMsg = undefined;
          }}
          @keydown=${(e: KeyboardEvent) => e.key === "Enter" && void this._addThemeLink(false)}
          @focus=${(e: Event) => {
            this._themeLinkField = e.target as Element;
            this.requestUpdate();
          }}
          @blur=${() => {
            this._themeLinkField = undefined;
            this.requestUpdate();
          }}
        />
        <button class="pill" ?disabled=${this._themeLinkBusy || !this._themeLink.trim()} @click=${() => void this._addThemeLink(false)}>
          ${t("theme.add")}
        </button>
      </div>
      ${msg
        ? html`<div class="hint">
            ${msg.text}
            ${msg.replace ? html`<button class="pill" ?disabled=${this._themeLinkBusy} @click=${() => void this._addThemeLink(true)}>${t("theme.replace")}</button>` : nothing}
          </div>`
        : nothing}`;
  }

  /** What to paste in the link field - over it while it has focus, every time. */
  private _themeLinkHelp(): TemplateResult | typeof nothing {
    const field = this._themeLinkField;
    if (!field?.isConnected || !this._menu) return nothing;
    return html`<rt-field-help .anchor=${field}>
      <div class="field-help">
        <div class="title">${t("theme.add_link")}</div>
        <div>${t("theme.help_paste")}</div>
        <ul>
          <li>${t("theme.help_zip")}</li>
          <li>${t("theme.help_github")}</li>
        </ul>
        <div>${th("theme.help_more", { guide: html`<a href=${THEMES_URL} target="_blank" rel="noreferrer">${t("theme.help_guide")}</a>` })}</div>
      </div>
    </rt-field-help>`;
  }

  private async _addThemeLink(replace: boolean): Promise<void> {
    const url = this._themeLink.trim();
    const send = this.hass?.connection.sendMessagePromise;
    if (!url || !send || this._themeLinkBusy) return;
    this._themeLinkBusy = true;
    this.requestUpdate();
    let r: { id?: string; name?: string; error?: string } = {};
    try {
      r = (await send.call(this.hass!.connection, { type: "room_tiles/theme_add", url, replace })) as typeof r;
    } catch {
      r = { error: "download_failed" };
    }
    this._themeLinkBusy = false;
    const name = r.name ?? "";
    if (r.error) {
      const known = ["not_https", "not_found", "too_big", "not_a_theme", "exists", "exists_folder"].includes(r.error);
      this._themeLinkMsg = { text: t(`theme.err.${known ? r.error : "download_failed"}`, { name }), replace: r.error === "exists" };
    } else {
      this._themeLinkMsg = { text: t("theme.added", { name }) };
      this._themeLink = "";
    }
    this.requestUpdate();
  }

  /** Under the Theme setting: installed themes getting ready, or that can't
   *  be used (Repairs has why). */
  private _themeNotes(): TemplateResult | typeof nothing {
    const st = this._doc?.themes;
    if (!st) return nothing;
    const ready = st.building.join(", ");
    const broken = st.problems.map((p) => p.theme.replace(/\.zip$/i, "")).join(", ");
    if (!ready && !broken) return nothing;
    return html`${ready ? html`<div class="hint">${t("theme.getting_ready", { names: ready })}</div>` : nothing}
      ${broken ? html`<div class="hint">${t("theme.cant_use", { names: broken })}</div>` : nothing}`;
  }

  /** The installed themes changed (or arrived): the lists take them; this
   *  device's theme drawn again - or the default, when its theme is gone. */
  private _installedThemes(list: InstalledTheme[]): void {
    setInstalledThemes(list);
    // the saved choice stays: an installed theme that's back is used again
    const saved = load(STORE_THEME) as ThemeName | null;
    if (saved && saved !== this.theme && themeNames().includes(saved)) {
      this.theme = saved;
      return;
    }
    if (!themeNames().includes(this.theme)) {
      this.theme = DEFAULT_THEME;
      return;
    }
    if (isInstalledId(this.theme)) {
      this.setAttribute("style", themeCss(this.theme));
      this._measure();
    }
    this.requestUpdate();
  }

  private _setTheme(name: ThemeName): void {
    this.theme = name;
    save(STORE_THEME, name);
  }

  private _setMotion(mode: MotionMode): void {
    this._motion = mode;
    save(STORE_MOTION, mode);
    if (mode === "follow") forget(STORE_MOTION_NOTICE); // re-arm the notice
    this._checkNotice();
  }

  private _dismissNotice(): void {
    save(STORE_MOTION_NOTICE, "1");
    this._notice = false;
  }

  // ---- helpers ----------------------------------------------------------------

  private get _areas(): Area[] {
    return (this._doc?.areas ?? []).filter((a) => !a.hidden);
  }

  private get _current(): Area | undefined {
    const areas = this._areas;
    return areas.find((a) => a.id === this._area) ?? areas[0];
  }

  private _catalog(entity?: string): CatalogEntry | undefined {
    return entity ? this._doc?.catalog.entries.find((e) => e.entity === entity) : undefined;
  }

  private _name(tile: Tile, stateObj?: HassEntity): string {
    if (tile.name) return tile.name;
    if (tile.kind === "map") return t("help.title.view");
    if (tile.kind === "calendar") return t("calendar.title");
    if (tile.kind === "photo") return this._doc?.photos?.find((p) => p.id === tile.photo)?.name ?? "";
    return this._catalog(tile.entity)?.short_name ?? (tile.entity ? fullName(this.hass, tile.entity) : "");
  }

  private _fullName(tile: Tile, stateObj?: HassEntity): string {
    return tile.entity ? fullName(this.hass, tile.entity) : "";
  }

  private _selectArea(id: string): void {
    this._area = id;
    this._picker = false;
    save(homeKey(STORE_AREA), id);
  }

  private _setLayout(layout: Layout): void {
    const id = this._current?.id;
    if (!id) return;
    this._layouts = { ...this._layouts, [id]: layout };
    save(homeKey(STORE_LAYOUTS), JSON.stringify(this._layouts));
  }

  // ---- actions ----------------------------------------------------------------

  private _call(c?: Call): void {
    if (!c || !this.hass) return;
    const entity = typeof c.data.entity_id === "string" ? c.data.entity_id : "";
    if (c.domain === "lock" && (c.service === "lock" || c.service === "unlock") && wantsCode(this.hass.states[entity], c.service)) {
      const service = c.service;
      // (a remembered PIN - encrypted, pin-store.ts - goes straight with it)
      if (!hasSavedPins(entity)) {
        this._pin = { entity, service, data: c.data };
        return;
      }
      void loadPin(entity).then((saved) => {
        if (saved) void this._sendWithPin(saved, { entity, service, data: c.data, remember: true });
        else this._pin = { entity, service, data: c.data };
      });
      return;
    }
    this.hass.callService(c.domain, c.service, c.data);
  }

  /** The PIN dialog: Lock / Unlock sends the code with the call (and keeps
   *  it on this device when Remember is ticked); a refusal asks again - a
   *  remembered PIN that's refused is forgotten. Cancel puts the tile back.
   *  `saved`: a remembered PIN, sent without the dialog. */
  private async _sendWithPin(code: string, saved?: PinAsk): Promise<void> {
    const ask = saved ?? this._pin;
    if (!ask || !code || ask.busy || !this.hass) return;
    if (!saved) this._pin = { ...ask, busy: true, wrong: false };
    this._hold(ask.entity, { on: ask.service === "lock" }, settleMs("lock", false, 0));
    try {
      await this.hass.callService("lock", ask.service, { ...ask.data, code }, undefined, false);
      this._pin = undefined;
      if (!saved) await savePin(ask.entity, ask.remember ? code : null).catch(() => {}); // (can't seal it: just not remembered)
    } catch {
      this._dropPending(ask.entity);
      if (saved) await savePin(ask.entity, null);
      this._pin = { ...ask, busy: false, wrong: true, remember: !!ask.remember };
    }
  }

  private _cancelPin(): void {
    if (this._pin) this._dropPending(this._pin.entity);
    this._pin = undefined;
  }

  private _dropPending(entity: string): void {
    const { [entity]: _gone, ...rest } = this._pending;
    this._pending = rest;
  }

  // MIRRORED: firmware/components/room_tiles/board_edit.cpp open_pin_ (+ board.cpp pin_send_) - a change here must be made there too.
  private _renderPin() {
    const ask = this._pin;
    if (!ask) return nothing;
    const st = this.hass?.states[ask.entity];
    const name = String(st?.attributes.friendly_name ?? ask.entity);
    const digits = /\\d/.test(String(st?.attributes.code_format ?? "")); // (a digits-only code: the number pad)
    const submit = () => void this._sendWithPin((this.renderRoot.querySelector("#rt-pin") as HTMLInputElement | null)?.value ?? "");
    const locking = ask.service === "lock";
    return html`<div class="scrim dim" style="z-index:40"></div>
      <div class="notice pin" style="z-index:41" role="dialog" aria-labelledby="pin-title">
        <div class="menu-title" id="pin-title">${t(locking ? "lock.pin_title_lock" : "lock.pin_title", { name })}</div>
        <input
          id="rt-pin"
          type="password"
          autocomplete="off"
          inputmode=${digits ? "numeric" : "text"}
          aria-label=${t("lock.pin")}
          placeholder=${t("lock.pin")}
          ?disabled=${ask.busy}
          @keydown=${(e: KeyboardEvent) => e.key === "Enter" && submit()}
        />
        ${ask.wrong ? html`<div class="hint warn" role="alert">${t(locking ? "lock.pin_wrong_lock" : "lock.pin_wrong")}</div>` : nothing}
        ${canSavePins()
          ? html`<label class="remember">
              <input type="checkbox" .checked=${!!ask.remember} @change=${(e: Event) => (this._pin = { ...ask, remember: (e.target as HTMLInputElement).checked })} />
              ${t("lock.remember")}
            </label>`
          : nothing}
        <div class="actions">
          <button class="secondary" @click=${() => this._cancelPin()}>${t("common.cancel")}</button>
          <button class="primary" ?disabled=${ask.busy} @click=${submit}>${t(locking ? "lock.lock" : "lock.unlock")}</button>
        </div>
      </div>`;
  }

  /** A tap on a finished unit (done / switch over) of a Room Tiles appliance
   *  empties it; any other tap opens the more-info dialog as before. */
  private _applianceTap(entity: string, index: number, e: Event): void {
    const st = this.hass?.states[entity];
    const id = st?.attributes.appliance as string | undefined;
    const unit = (st?.attributes.units as { id: string; phase: string }[] | undefined)?.[index];
    if (!id || !unit || !["done", "waiting"].includes(unit.phase)) return;
    e.stopPropagation();
    saveQuietly(shared().edit("clear_appliance", { appliance: id, unit: unit.id }));
  }

  private _moreInfo(entity?: string): void {
    if (!entity) return;
    host().moreInfo?.(this, entity);
  }

  private _hold(entity: string, p: Omit<Pending, "until" | "since">, ms: number): void {
    const now = Date.now();
    ms = Math.max(ms, host().holdMs ?? 0);
    this._pending = { ...this._pending, [entity]: { ...this._pending[entity], ...p, since: now, until: now + ms } };
    window.clearTimeout(this._pendingTimer);
    this._pendingTimer = window.setTimeout(() => this._expirePending(), Math.min(ms, ...Object.values(this._pending).map((x) => x.until - now)) + 50);
    // (the stopwatch, when it's still waiting then)
    window.setTimeout(() => this.requestUpdate(), WAIT_SHOW_MS + 20);
  }

  private _expirePending(): void {
    const now = Date.now();
    const kept = Object.fromEntries(Object.entries(this._pending).filter(([, p]) => p.until > now));
    this._pending = kept;
    const next = Math.min(...Object.values(kept).map((p) => p.until));
    if (Number.isFinite(next)) this._pendingTimer = window.setTimeout(() => this._expirePending(), next - now + 50);
  }

  /** The row / switch value to show: the user's pending change until HA
   *  confirms it (or its settle window runs out), else HA's. `waiting`: still
   *  not confirmed after WAIT_SHOW_MS (the tile's stopwatch). */
  private _shown(tile: Tile, stateObj?: HassEntity): { row: number; on: boolean; waiting?: boolean } {
    const ha = { row: rollerRow(tile.kind, stateObj, this._celsius), on: switchOn(tile.kind, stateObj) };
    const p = tile.entity ? this._pending[tile.entity] : undefined;
    const now = Date.now();
    if (!p || p.until <= now) return ha;
    const confirmed = (p.row === undefined || p.row === ha.row) && (p.on === undefined || p.on === ha.on);
    if (confirmed) return ha;
    return { row: p.row ?? ha.row, on: p.on ?? ha.on, waiting: now - p.since >= WAIT_SHOW_MS };
  }

  private _onSwitch(tile: Tile, on: boolean): void {
    if (!tile.entity) return;
    this._hold(tile.entity, { on }, settleMs(tile.kind, false, 0));
    this._call(switchCall(tile.kind, tile.entity, on, this.hass?.states[tile.entity]));
  }

  /** Auto thermostats: the band the roller is on while rolling (its labels
   *  follow), kept until HA shows that band (or a few seconds pass). */
  private _bandPreview: Record<string, { mid: number; until: number }> = {};

  private _onRolling(tile: Tile, row: number): void {
    if (tile.kind !== "climate" || !tile.entity || !climateRange(this.hass?.states[tile.entity])) return;
    const s = tempScale(tile.kind, this.hass?.states[tile.entity], this._celsius);
    if (s) this._bandPreview = { ...this._bandPreview, [tile.entity]: { mid: scaleValue(s, row), until: Date.now() + 6000 } };
  }

  /** The band an auto thermostat's tile shows: the one being rolled to,
   *  else HA's. */
  private _bandShown(entity: string, stateObj?: HassEntity): { low: number; high: number } | undefined {
    const now = climateBand(stateObj);
    const p = this._bandPreview[entity];
    if (!now || !p || Date.now() > p.until) return now;
    const s = tempScale("climate", stateObj, this._celsius)!;
    if (scaleRow(s, (now.low + now.high) / 2) === scaleRow(s, p.mid)) return now; // HA has it
    return climateBand(stateObj, p.mid);
  }

  private _onRoller(tile: Tile, row: number): void {
    if (!tile.entity) return;
    const spec = rollerSpec(tile.kind, this.hass?.states[tile.entity], this._celsius);
    // the row decides on / off too (Off / Closed / Unlocked rows)
    const last = spec ? spec.options.length - 1 : 0;
    const on =
      tile.kind === "lock"
        ? row === 1
        : tile.kind === "cover"
          ? row !== last
          : tile.kind === "climate" || tile.kind === "water" // a temperature: the bottom row isn't "off"
            ? undefined
            : row !== last;
    this._hold(tile.entity, { row, ...(on === undefined ? {} : { on }) }, settleMs(tile.kind, true, row));
    this._call(rollerCall(tile.kind, tile.entity, row, this.hass?.states[tile.entity], this._celsius));
  }

  /** A music button (the tile's, the dialog's): sent, and play / pause shown
   *  at once until HA has it. */
  private _musicPress(entity: string, what: MusicButton): void {
    if (what === "play" || what === "pause" || what === "stop") this._hold(entity, { on: what === "play" }, settleMs("music", false, 0));
    // (skipping starts a paused player: a pause HA already has isn't waited for again)
    else if (this._pending[entity]?.on === musicPlaying(this.hass?.states[entity])) {
      const { [entity]: _done, ...rest } = this._pending;
      this._pending = rest;
    }
    this._call({ domain: "media_player", service: MUSIC_SERVICE[what], data: { entity_id: entity } });
  }

  private _areaLights(area: Area): string[] {
    return this._doc?.area_lights?.[area.id] ?? [];
  }

  private _toggleAreaLights(area: Area): void {
    // the integration decides on / off for the whole set (any on -> all off)
    this.hass?.callService("room_tiles", "area_lights", { area: area.id, action: "toggle" });
  }

  // ---- rendering --------------------------------------------------------------

  /** A whole-page message with the Room Tiles icon: loading, not running,
   *  updated, no areas. */
  private _screen(text: string, sub?: string, action?: TemplateResult, busy = false): TemplateResult {
    return html`<div class="screen ${busy ? "busy" : ""}" role="status">
      ${brandIcon(88)}
      <div class="screen-text">${text}</div>
      ${sub ? html`<div class="screen-sub">${sub}</div>` : nothing}
      ${action ?? nothing}
    </div>`;
  }

  /** No room to show: none chosen - Choose rooms; a home with no rooms at
   *  all (a new Google home): nothing to choose, its rooms are made in the
   *  smart home's own app. The app's links always lead away. */
  private _renderNoRooms(): TemplateResult {
    const none = !Object.keys(this.hass?.areas ?? {}).length;
    return this._screen(
      t(none ? "screen.no_rooms_yet" : "screen.no_areas"),
      none ? t("screen.no_rooms_yet_sub", { home: homeName() }) : undefined,
      html`<div class="screen-links">
        ${none ? nothing : html`<button class="screen-btn primary" @click=${() => (this._dialog = "areas")}>${t("screen.choose_areas")}</button>`}
        ${this._hostLinks()}
      </div>`,
    );
  }

  /** The page's own links (an app: Homes, Sync, Sign out) as buttons - a
   *  screen with no tiles and no top bar still has a way to another home. */
  private _hostLinks(): TemplateResult[] {
    const links = (host().menu?.() ?? []).filter((r) => "run" in r) as { icon: string; label: string; run(): void }[];
    return links.map((r) => html`<button class="screen-btn secondary" @click=${() => r.run()}><ha-icon icon=${r.icon}></ha-icon>${r.label}</button>`);
  }

  protected render(): TemplateResult {
    if (!languageReady()) return html``; // (its first language loading: a blink, never English)
    if (this._error === UPDATED)
      return this._screen(t("screen.updated"), undefined, html`<button class="screen-btn primary" @click=${() => void reloadFresh()}>${t("screen.reload")}</button>`);
    if (this._error === HA_TOO_OLD) return this._screen(t("screen.update_ha"));
    if (this._error) return this._screen(t("screen.not_running"), t("screen.not_running_sub"));
    if (!this._doc) return this._screen(t("screen.loading"), undefined, undefined, true);
    const area = this._current;
    if (!area) {
      return html`${this._renderNoRooms()}
        ${this._dialog === "areas"
          ? html`<rt-area-settings .hass=${this.hass} .doc=${this._doc} @close=${() => (this._dialog = undefined)}></rt-area-settings>`
          : nothing}`;
    }
    const grid = area.tiles[this._layout];
    const slotCols = LAYOUT_COLUMNS[this._layout];
    const slotRows = Math.ceil(grid.length / slotCols);
    // as drawn: turned in portrait (_turned) - columns become rows
    const turned = this._turned;
    const cols = turned ? slotRows : slotCols;
    const rows = turned ? slotCols : slotRows;
    const tileW = this._tileWidth(cols, rows);
    this._grid = { tileW, cols, rows };
    const lights = this._areaLights(area);
    const lightsOn = lights.some((e) => this.hass?.states[e]?.state === "on");

    return html`
      ${this._updateBar()}
      <div class="toolbar ${this._stacked ? "stacked" : ""}">
        ${this._screenButton()}
        <!-- like the panels: the area's name opens the area picker -->
        <button class="area-name" title=${area.name} @click=${() => (this._picker = true)}>
          <span class="area-text">${area.short_name}</span>
          <ha-icon icon="mdi:menu-down"></ha-icon>
        </button>
        ${this._editing
          ? nothing
          : // like the panels: more tiles (5x2 <-> 6x3, lit on 6x3), then the map
            html`<button
                class="layout head-btn ${this._layout === "6x3" ? "on" : ""} ${hasArt(this.theme, "bar_grid") ? "art" : ""}"
                data-tip="grid"
                title=${this._layout === "6x3" ? t("panel.fewer_tiles") : t("panel.more_tiles")}
                @click=${() => this._setLayout(this._layout === "6x3" ? "5x2" : "6x3")}
              >
                ${hasArt(this.theme, "bar_grid")
                  ? html`<img class="bar-art" alt="" src=${this._art("bar_grid")} />`
                  : html`<ha-icon icon="mdi:grid"></ha-icon>`}
              </button>
              <button class="layout head-btn" data-tip="map" title=${t("help.title.view")} @click=${() => this._openMap("tile")}>
                ${hasArt(this.theme, "bar_map")
                  ? html`<img class="bar-art" alt="" src=${this._art("bar_map")} />`
                  : html`<ha-icon icon="mdi:floor-plan"></ha-icon>`}
              </button>
              ${areaPhotos(this._doc, area.id).length
                ? // the area's room photos
                  html`<button class="layout head-btn" data-tip="photos" title=${t("photos.view")} @click=${() => this._openPhotoView()}>
                    ${hasArt(this.theme, "bar_photos")
                      ? html`<img class="bar-art" alt="" src=${this._art("bar_photos")} />`
                      : html`<ha-icon icon="mdi:image-multiple-outline"></ha-icon>`}
                  </button>`
                : nothing}
              <!-- MIRRORED: firmware/components/room_tiles/board.cpp paint_clock (the panels' top-bar time) - a change here must be made there too. -->
              <!-- the time, centred between the buttons - hidden whole when it doesn't fit (_fitClock) -->
              <div class="bar-clock"><span>${this._clockText()}</span></div>`}
        <div class="tools">
          ${this._editing
            ? html`<button class="layout" data-tip="auto" title=${t("panel.auto")} @click=${() => (this._autoAsk = "pick")}>
                  <ha-icon icon="mdi:auto-fix"></ha-icon>
                </button>
                <button class="done" title=${t("panel.done_editing")} @click=${() => this._toggleEditing()}>
                <ha-icon icon="mdi:check"></ha-icon> ${t("common.done")}
              </button>`
            : lights.length
            ? html`<button
                class="lights ${lightsOn ? "on" : ""}"
                title=${t("panel.area_lights", { area: area.short_name, n: lights.length })}
                @click=${() => this._toggleAreaLights(area)}
              >
                ${hasArt(this.theme, "bar_area_lights")
                  ? // (the theme's own picture: lit / dark like the glyph's colour)
                    html`<img class="bar-art" alt="" src=${this._art(iconArt("bar_area_lights", lightsOn, this.theme))} />`
                  : html`<ha-icon icon=${lightsOn ? "mdi:lightbulb-group" : "mdi:lightbulb-group-outline"}></ha-icon>`}
              </button>`
            : nothing}
          <button class="layout" data-tip="help" title=${t("help.dialog")} @click=${() => (this._help = this._editing ? "tile-edit" : "tiles")}>
            ${this._helpIcon()}
          </button>
          ${this._settingsButton()}
        </div>
      </div>
      ${this._editing && this._moveFrom !== undefined
        ? // moving a tile: what happens next (the how-to is on the Help page)
          html`<div class="move-hint" role="status">${th("panel.move_hint", { now: html`<b>${t("panel.move_now")}</b>` })}</div>`
        : nothing}
      ${this._picker ? this._renderPicker(area) : nothing}
      ${this._notice ? this._renderNotice() : nothing}
      ${this._renderAsks()}
      ${this._renderIndicator(cols, rows, tileW)}
      ${this._mapOpen ? (this._planEdit ? this._renderPlanEditor() : this._renderMapScreen()) : nothing}
      ${this._photoArea ? this._renderPhotoScreen() : nothing}
      ${this._syncWait()}
      ${this._menu ? this._renderMenu() : nothing}
      ${this._help ? html`<rt-map-help mode=${this._help} @close=${() => (this._help = undefined)}></rt-map-help>` : nothing}
      ${this._editSlot !== undefined
        ? html`<rt-tile-editor
            .hass=${this.hass}
            .doc=${this._doc}
            .area=${area}
            .layout=${this._layout}
            .slotIndex=${this._editSlot}
            @close=${() => (this._editSlot = undefined)}
            @edit-short-name=${(e: CustomEvent) => this._openShortNames(e.detail.entity)}
          ></rt-tile-editor>`
        : nothing}
      ${this._dialog === "areas"
        ? html`<rt-area-settings
            .hass=${this.hass}
            .doc=${this._doc}
            @close=${() => (this._dialog = undefined)}
            @area-lights=${(e: CustomEvent) => (this._areaLightsFor = e.detail.area)}
            @area-photos=${(e: CustomEvent) => void this._openPhotoEditor(e.detail.area, undefined, { dialog: this._dialog })}
          ></rt-area-settings>`
        : nothing}
      ${this._renderPin()}
      ${this._dialog === "panels"
        ? html`<rt-panels
            .hass=${this.hass}
            .doc=${this._doc}
            .theme=${this.theme}
            @close=${() => {
              this._dialog = undefined;
              this._remoteOn = false;
            }}
            @remote=${(e: CustomEvent<boolean>) => (this._remoteOn = e.detail)}
          ></rt-panels>`
        : nothing}
      ${this._dialog === "appliances"
        ? html`<rt-appliances
            .hass=${this.hass}
            .doc=${this._doc}
            @close=${() => (this._dialog = undefined)}
            @draw-vacuum-areas=${(e: CustomEvent<{ vacuum: string }>) => {
              // the robot editor's "Draw": the map editor, in that vacuum's view
              this._dialog = undefined;
              this._planVacuum = e.detail.vacuum;
              this._openMapEditor();
            }}
          ></rt-appliances>`
        : nothing}
      ${this._dialog === "home-idle" ? this._renderHomeIdle() : nothing}
      ${this._dialog === "backup" ? html`<rt-backup .doc=${this._doc} @close=${() => (this._dialog = undefined)}></rt-backup>` : nothing}
      ${this._weather
        ? html`<rt-weather
            .hass=${this.hass}
            .entity=${this._weather.entity}
            .name=${this._weather.name}
            .theme=${this.theme}
            .hour12=${this._hour12()}
            @close=${() => (this._weather = undefined)}
          ></rt-weather>`
        : nothing}
      ${this._music
        ? html`<rt-music
            .hass=${this.hass}
            .entity=${this._music.entity}
            .name=${this._music.name}
            .playing=${this._shown({ kind: "music", entity: this._music.entity }, this.hass?.states[this._music.entity]).on}
            @music=${(e: CustomEvent) => this._musicPress(this._music!.entity, e.detail.what)}
            @close=${() => (this._music = undefined)}
          ></rt-music>`
        : nothing}
      ${this._calendar
        ? html`<rt-calendar
            .hass=${this.hass}
            .calendars=${this._calendar.calendars}
            .showNames=${this._calendar.showNames}
            .name=${this._calendar.name}
            .theme=${this.theme}
            .hour12=${this._hour12()}
            @close=${() => (this._calendar = undefined)}
          ></rt-calendar>`
        : nothing}
      ${this._dialog === "feedback"
        ? html`<rt-feedback .hass=${this.hass} .doc=${this._doc} @close=${() => (this._dialog = undefined)}></rt-feedback>`
        : nothing}
      ${this._dialog === "report-test"
        ? // (a developer build: the report flow with a sample full of what must not go out)
          html`<rt-report .hass=${this.hass} kind="test" about="Grandma's Dryer" @close=${() => (this._dialog = undefined)}></rt-report>`
        : nothing}
      ${this._dialog === "short-names"
        ? html`<rt-short-names
            .hass=${this.hass}
            .doc=${this._doc}
            .theme=${this.theme}
            .focusEntity=${this._shortFocus}
            @close=${() => {
              this._dialog = undefined;
              this._shortFocus = undefined;
            }}
          ></rt-short-names>`
        : nothing}
      ${this._areaLightsFor
        ? html`<rt-area-lights
            .hass=${this.hass}
            .doc=${this._doc}
            .area=${this._areaLightsFor}
            @close=${() => (this._areaLightsFor = undefined)}
          ></rt-area-lights>`
        : nothing}
      ${this._popup ? this._renderPopup() : nothing}
      ${this._colorFor
        ? html`<rt-color-picker
            .hass=${this.hass}
            .entity=${this._colorFor.entity}
            .name=${this._colorFor.name}
            style="--rt-temp-track:url(${this._art("temp_track")})"
            @close=${() => (this._colorFor = undefined)}
            @hold=${(e: CustomEvent) => {
              const { entity, colour, until } = e.detail;
              if (colour) this._swatchHold = { ...this._swatchHold, [entity]: { colour, until } };
              else {
                const rest = { ...this._swatchHold };
                delete rest[entity];
                this._swatchHold = rest;
              }
              this.requestUpdate();
            }}
          ></rt-color-picker>`
        : nothing}
      <div
        class="grid-wrap ${this._portrait ? "portrait" : "landscape"} ${this._modalOpen() ? "locked" : ""}"
        @scroll=${() => this._updateView()}
      >
        <div class="grid" style="--cols:${cols};--tile-w:${tileW}px">
          ${tileW
            ? grid.map(
                (tile, i) => html`<div
                  class="cell ${this._editing ? "editing" : ""} ${this._moveFrom === i ? "picked" : ""}"
                  style=${turned ? `grid-column:${Math.floor(i / slotCols) + 1};grid-row:${(i % slotCols) + 1}` : ""}
                >
                  ${this._renderTile(tile)}
                  ${this._editing
                    ? html`<div
                        class="edit-overlay"
                        @pointerdown=${() => this._editDown(i)}
                        @pointerup=${() => this._editUp()}
                        @pointercancel=${() => this._editUp()}
                        @click=${() => this._editTap(i)}
                        @contextmenu=${(e: Event) => {
                          // right-click = long press (docs/UI.md): pick the tile up / put it back
                          e.preventDefault();
                          window.clearTimeout(this._pressTimer);
                          this._pressed = { slot: i, long: true };
                          this._moveFrom = this._moveFrom === i ? undefined : i;
                        }}
                      >
                        ${!tile || tile.kind === "blank" ? html`<ha-icon icon="mdi:plus"></ha-icon>` : nothing}
                      </div>`
                    : nothing}
                </div>`,
              )
            : nothing}
        </div>
      </div>
      <rt-tips></rt-tips>
      ${this._idleOpen ? this._renderIdle() : nothing}
      <rt-idle
        .settings=${this._idle}
        .connection=${this.hass?.connection}
        .theme=${this.theme}
        .base=${staticBase()}
        .hour12=${this._hour12()}
        .timeZone=${this.hass?.locale?.time_zone === "server" ? this.hass?.config?.time_zone : undefined}
        .lights=${this._idleLights}
        .animating=${this._idleAnimating}
        .page=${this._idlePage}
        .hold=${this._idleOpen || (this._remoteOn && this._dialog === "panels")}
      ></rt-idle>
      ${this._themeLinkHelp()}
    `;
  }

  /** The Appliances row's dot: lit whenever ANYTHING on the Appliances page
   *  isn't set up yet (docs/UI.md) - a new kind of device there must be
   *  counted here too - an appliance asks what a state means, or a vacuum
   *  set up reports a room that isn't matched to one of Room Tiles' yet. */
  private _appliancesBadge(): boolean {
    const d = this._doc;
    return (
      (d?.appliance_found ?? []).length + (d?.pool_found ?? []).length + (d?.robot_found ?? []).length > 0 ||
      (d?.robots ?? []).some((r) => d?.vacuums?.[r.vacuum]?.unmapped) ||
      (feature("appliances") !== "none" &&
        Object.values(this.hass?.states ?? {}).some(
        (st) => st.attributes.appliance !== undefined && ((st.attributes.questions as unknown[] | undefined)?.length ?? 0) > 0,
        ))
    );
  }

  private _shortNamesBadge(): boolean {
    return (this._doc?.catalog.entries ?? []).some((e) => e.review);
  }

  /** Any row in the Settings menu has a dot - every menu badge counts here. */
  /** Panels: an update waiting for Install (with "Update panels
   *  automatically" on, the panels take it themselves - nothing to do) */
  private _panelsBadge(): boolean {
    if (this._doc?.settings.auto_update_panels !== false) return false;
    return !!this._doc?.panel_firmware?.panels.some((p) => p.status === "available");
  }

  private _settingsDot(): boolean {
    return this._appliancesBadge() || this._shortNamesBadge() || this._panelsBadge();
  }

  // MIRRORED: firmware/components/room_tiles/board.cpp gear_dot + board_edit.cpp settings line
  // (the panel's dot: devices found to set up) - a change here must be made there too.
  /** Settings (the gear), on every screen: lit with a dot when its menu
   *  has one. */
  /** The top bars' Help button's picture: the theme's own (bar_help), else
   *  the icon. MIRRORED: firmware/components/room_tiles/board.cpp (the Help button) - a change here must be made there too. */
  private _helpIcon(): TemplateResult {
    return hasArt(this.theme, "bar_help")
      ? html`<img class="bar-art" alt="" src=${this._art("bar_help")} />`
      : html`<ha-icon icon="mdi:help-circle-outline"></ha-icon>`;
  }

  private _settingsButton(): TemplateResult {
    const dot = this._settingsDot();
    return html`<button class="layout gear" title=${t("common.settings")} @click=${() => (this._menu = !this._menu)}>
      ${hasArt(this.theme, "icon_settings")
        ? html`<img class="bar-art gear-art" alt="" src=${this._art("icon_settings")} />`
        : html`<ha-icon icon="mdi:cog"></ha-icon>`}
      ${dot ? html`<span class="gear-dot" aria-label=${t("common.needs_attention")}></span>` : nothing}
    </button>`;
  }

  // ---- when idle (idle.ts: a panel's screen states on this device) ----------

  /** 12-hour with AM / PM from the user's Home Assistant profile (undefined: the language's way) */
  private _hour12(): boolean | undefined {
    const f = this.hass?.locale?.time_format;
    return f === "12" ? true : f === "24" ? false : undefined;
  }

  /** The followed room's lights: this device's room, else the room shown. */
  private _idleLights = (): Lights => {
    const area = this._areas.find((a) => a.id === (this._idle.room || this._area));
    const lights = area ? this._areaLights(area) : [];
    const states = lights.map((e) => this.hass?.states[e]?.state);
    if (!states.length || states.some((s) => s === undefined || s === "unavailable" || s === "unknown")) return "unknown";
    return states.includes("on") ? "on" : "off";
  };

  /** The idle page's data now (idle-page.ts): this device's layout, the
   *  whole home's weather and calendars. */
  private _idlePage = (): IdlePageData => idlePageData(this.hass, this._doc?.settings, this._idle, (w) => clockWeather(this.hass, w));

  /** A tile in view animates (a running appliance). */
  private _idleAnimating = (): boolean => !!this.shadowRoot?.querySelector(".appl-anim");

  private _setIdle(change: Partial<IdleSettings>): void {
    this._idle = { ...this._idle, ...change };
    saveIdle(this._idle);
  }

  /** The menu's When idle row - always there; in the app dimmed (and not
   *  opened) until Keep the screen on is on, as the settings apply only then. */
  private _idleRow(open: (fn: () => void) => () => void): TemplateResult {
    const off = !!host().screen && !host().screen!.idleOk();
    return html`<div class="idle-rest ${off ? "off" : ""}" ?inert=${off} aria-disabled=${off ? "true" : "false"}>
      ${navRow("mdi:clock-outline", t("panel.idle"), open(() => (this._idleOpen = true)))}
    </div>`;
  }

  /** The whole home's idle page choices (When idle > For the whole home). */
  private _setHomeIdle(change: { idle_weather?: string; idle_calendars?: string[]; idle_times_only?: boolean; home_temperature?: string }): void {
    saveQuietly(shared().edit("set_settings", change));
  }

  // MIRRORED: firmware/components/room_tiles/board_edit.cpp open_idle_page_ (the panel's When idle page) - the same groups, settings, words and ranges.
  // Every row always there, whatever is picked (nothing appears or disappears
  // while setting it) - one that doesn't apply is dimmed: with Go idle after
  // at Never everything but Show now; the Clock group unless Show is Clock;
  // Second hand for a digital clock; Clock size until something is beside
  // the clock (and while Small, the face shows Digital - the one picked is
  // kept for Big); the weather rows in a home without weather.
  private _renderIdle(): TemplateResult {
    const s = this._idle;
    const close = () => (this._idleOpen = false);
    const slider = (value: number, min: number, max: number, set: (v: number) => void, label: string) =>
      html`<input type="range" min=${min} max=${max} .value=${String(value)} aria-label=${label} @input=${(e: Event) => set(+(e.target as HTMLInputElement).value)} />`;
    const seg = <T extends string>(choices: [T, string][], value: T, set: (v: T) => void, label: string) =>
      html`<div class="segmented" role="radiogroup" aria-label=${label}>
        ${choices.map(([v, word]) => html`<button role="radio" aria-checked=${v === value ? "true" : "false"} class=${v === value ? "on" : ""} @click=${() => set(v)}>${word}</button>`)}
      </div>`;
    const dim = (off: boolean) => ({ cls: off ? "off" : "", inert: off, aria: off ? "true" : "false" });
    const never = s.sleepS === 0;
    const show: "off" | "tiles" | "clock" = s.mode === "off" || s.mode === "tiles" ? s.mode : "clock";
    const page = this._idlePage();
    const layout = page.layout;
    const hasWeather = !!homeWeather(this.hass, this._doc?.settings);
    const beside = (s.weather === "beside" && hasWeather) || s.calendar;
    const clockOff = dim(show !== "clock");
    const secondsOff = dim(layout.face === "digital");
    const smallOff = dim(!beside);
    const faceOff = dim(layout.small);
    const weatherOff = dim(!hasWeather);
    const animOff = dim(show === "tiles");
    const roomOff = dim(!s.lightsOff);
    const row = (d: ReturnType<typeof dim>, label: string, control: TemplateResult, extra = "") =>
      html`<div class="setting ${extra} ${d.cls}" ?inert=${d.inert} aria-disabled=${d.aria}><span class="label">${label}</span>${control}</div>`;
    const on = dim(false);
    return html`
      <div class="scrim" style="z-index:40"></div>
      <div class="notice idle-settings" style="z-index:41" role="dialog" aria-labelledby="idle-title">
        <!-- (the X and Done both just close: every choice is saved as it's made) -->
        <div class="head"><div class="menu-title" id="idle-title">${t("panel.idle")}</div><button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${close}><ha-icon icon="mdi:close"></ha-icon></button></div>
        <div class="idle-group">${t("idle.when")}</div>
        <div class="setting" data-tip="idle-sleep">
          <span class="label">${t("panel.sleep")}: ${never ? t("panel.sleep_never") : t("panel.seconds", { n: s.sleepS })}</span>
          ${slider(s.sleepS / SLEEP_STEP_S, 0, SLEEP_MAX_S / SLEEP_STEP_S, (v) => this._setIdle({ sleepS: v * SLEEP_STEP_S }), t("panel.sleep"))}
        </div>
        <!-- (Never: the rest stays in view, dimmed - they apply once it goes idle) -->
        <div class="idle-rest ${never ? "off" : ""}" ?inert=${never} aria-disabled=${never ? "true" : "false"}>
          <div class="idle-group">${t("idle.show")}</div>
          ${row(on, "", seg<"off" | "tiles" | "clock">([["off", t("panel.idle_off")], ["tiles", t("idle.tiles_dimmed")], ["clock", t("idle.clock")]], show, (v) => this._setIdle({ mode: v === "clock" ? s.face : v }), t("idle.show")), "idle-show")}
          <div class="idle-clock-group ${clockOff.cls}" ?inert=${clockOff.inert} aria-disabled=${clockOff.aria}>
            <div class="idle-group">${t("idle.clock")}</div>
            ${row(faceOff, t("idle.face"), seg<ClockFaceName>([["digital", t("idle.digital")], ["analog", t("idle.analog")], ["theme", t("idle.theme")]], layout.small ? "digital" : s.face, (v) => this._setIdle({ face: v, mode: v }), t("idle.face")))}
            ${row(secondsOff, t("panel.idle_seconds"), toggle(s.seconds, (v) => this._setIdle({ seconds: v }), t("panel.idle_seconds"), this.theme))}
            ${row(smallOff, t("idle.clock_size"), seg<"big" | "small">([["big", t("idle.big")], ["small", t("idle.small")]], s.small && beside ? "small" : "big", (v) => this._setIdle({ small: v === "small" }), t("idle.clock_size")))}
            ${row(weatherOff, t("idle.weather"), seg<IdleWeather>([["off", t("common.off")], ["clock", t("idle.on_clock")], ["beside", t("idle.beside")]], hasWeather ? s.weather : "off", (v) => this._setIdle(besideChange(s, { weather: v }, hasWeather)), t("idle.weather")), "idle-weather")}
            ${row(on, t("idle.calendar"), seg<"off" | "beside">([["off", t("common.off")], ["beside", t("idle.beside")]], s.calendar ? "beside" : "off", (v) => this._setIdle(besideChange(s, { calendar: v === "beside" }, hasWeather)), t("idle.calendar")), "idle-calendar")}
          </div>
          <div class="idle-group">${t("idle.screen")}</div>
          ${host().screen ? row(on, t("panel.brightness"), slider(s.brightness, 10, 100, (v) => this._setIdle({ brightness: v }), t("panel.brightness"))) : nothing}
          ${row(on, t("idle.brightness"), slider(s.idleBrightness, 10, 100, (v) => this._setIdle({ idleBrightness: v }), t("idle.brightness")))}
          ${row(animOff, t("idle.appliances_keep"), toggle(s.animKeep, (v) => this._setIdle({ animKeep: v }), t("idle.appliances_keep"), this.theme))}
          ${row(on, t("idle.room_dark"), toggle(s.lightsOff, (v) => this._setIdle({ lightsOff: v }), t("idle.room_dark"), this.theme))}
          <!-- (the switch's room, under it: an arrow from the switch's line, no words; dimmed while the switch is off) -->
          <div class="setting idle-sub ${roomOff.cls}" ?inert=${roomOff.inert} aria-disabled=${roomOff.aria}>
            <span class="label"></span>
            <ha-icon class="idle-arrow" icon="mdi:subdirectory-arrow-right" aria-hidden="true"></ha-icon>
            <select aria-label=${t("panel.idle_room_of")} @change=${(e: Event) => this._setIdle({ room: (e.target as HTMLSelectElement).value })}>
              ${this._areas.map((a) => html`<option value=${a.id} ?selected=${(s.room || this._area) === a.id}>${a.name}</option>`)}
            </select>
          </div>
        </div>
        <!-- Show now beside Done: always in view, whatever the dialog's scroll -->
        <!-- MIRRORED: firmware board_edit.cpp Show now - the idle screen over this dialog; the next touch: back to it -->
        <div class="actions">
          <button class="show-now" data-tip="idle-now" @click=${() => this.shadowRoot?.querySelector<RtIdle>("rt-idle")?.showNow()}>${t("idle.show_now")}</button>
          <button class="primary" @click=${close}>${t("common.done")}</button>
        </div>
      </div>
    `;
  }

  /** No weather in the home: Weather and calendars says so (the menu row's
   *  dot) - only where the home has Home weather (Home Assistant homes). */
  private _noWeather(): boolean {
    return !!this.hass?.states[HOME_WEATHER] && !weatherList(this.hass).length;
  }

  // MIRRORED: firmware/components/room_tiles/board_edit.cpp open_idle_page_ (its read-out of these: Home weather, calendars).
  /** The whole home's (menu: Weather and calendars): Home weather - its
   *  forecast and a sensor outside's temperature, for the Home weather tile
   *  and every panel's and dashboard's idle page - and the idle page's
   *  calendars. Every row always there; Forecast from dimmed in a home
   *  without weather (the note under it says so, with Add weather for an
   *  admin - HA's own page for its weather service). */
  private _renderHomeIdle(): TemplateResult {
    const close = () => (this._dialog = undefined);
    const weathers = weatherList(this.hass);
    const sensors = outdoorSensors(this.hass, this._doc);
    const calendars = calendarList(this.hass);
    const home = this._doc?.settings;
    const forecast = idleWeather(this.hass, home);
    const outside = home?.home_temperature ?? "";
    const picked = home?.idle_calendars ?? [];
    const dim = (off: boolean) => ({ cls: off ? "off" : "", inert: off, aria: off ? "true" : "false" });
    const weatherOff = dim(!weathers.length);
    const canAdd = !!this.hass?.user?.is_admin && !!host().openHaPage;
    return html`
      <div class="scrim" style="z-index:40"></div>
      <div class="notice idle-settings home-idle" style="z-index:41" role="dialog" aria-labelledby="home-idle-title">
        <div class="head"><div class="menu-title" id="home-idle-title">${t("menu.home_idle")}</div><button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${close}><ha-icon icon="mdi:close"></ha-icon></button></div>
        <!-- the whole home's: every panel and dashboard shows these -->
        <div class="idle-group">${t("weather.home_weather")}</div>
        <div class="setting ${weatherOff.cls}" ?inert=${weatherOff.inert} aria-disabled=${weatherOff.aria}>
          <span class="label">${t("idle.forecast_from")}</span>
          <select aria-label=${t("idle.forecast_from")} @change=${(e: Event) => this._setHomeIdle({ idle_weather: (e.target as HTMLSelectElement).value })}>
            ${weathers.length
              ? weathers.map(([id, name]) => html`<option value=${id} ?selected=${forecast === id}>${name}</option>`)
              : html`<option value="">${t("panel.idle_weather_none")}</option>`}
          </select>
        </div>
        <div class="setting" data-tip="home-temperature">
          <span class="label">${t("idle.temperature_from")}</span>
          <select class="home-temperature" aria-label=${t("idle.temperature_from")} @change=${(e: Event) => this._setHomeIdle({ home_temperature: (e.target as HTMLSelectElement).value })}>
            <option value="" ?selected=${!outside}>${t("idle.the_forecast")}</option>
            ${sensors.map(([id, label]) => html`<option value=${id} ?selected=${outside === id}>${label}</option>`)}
            ${outside && !sensors.some(([id]) => id === outside) ? html`<option value=${outside} selected>${outside}</option>` : nothing}
          </select>
        </div>
        <div class="home-weather-note">
          ${weathers.length
            ? t("idle.home_weather_note")
            : html`<span>${t("idle.no_weather_note")}</span>
                ${canAdd ? html`<button class="add-weather" @click=${() => host().openHaPage?.(ADD_WEATHER_PATH)}>${t("idle.add_weather")}</button>` : nothing}`}
        </div>
        <div class="idle-group">${t("idle.home_calendars_group")}</div>
        <div class="setting idle-cals" data-tip="idle-calendars">
          <span class="label">${t("idle.calendars")}</span>
          <div class="cal-picks">
            ${calendars.length
              ? calendars.map(
                  ([id, name]) => html`<label class="cal-pick">
                    <input
                      type="checkbox"
                      .checked=${picked.includes(id)}
                      @change=${(e: Event) => {
                        const on = (e.target as HTMLInputElement).checked;
                        this._setHomeIdle({ idle_calendars: on ? [...picked, id] : picked.filter((c) => c !== id) });
                      }}
                    />
                    ${picked.includes(id)
                      ? html`<span class="cal-dot" style="background:${CALENDAR_COLORS[picked.indexOf(id) % CALENDAR_COLORS.length]}"></span>`
                      : nothing}
                    <span>${name}</span>
                  </label>`,
                )
              : html`<span class="cal-none">${t("idle.no_calendars")}</span>`}
          </div>
        </div>
        <div class="idle-group">${t("panel.idle")}</div>
        <div class="setting">
          <span class="label">${t("idle.times_only")}</span>
          ${toggle(!!home?.idle_times_only, (v) => this._setHomeIdle({ idle_times_only: v }), t("idle.times_only"), this.theme)}
        </div>
        <div class="actions"><button class="primary" @click=${close}>${t("common.done")}</button></div>
      </div>
    `;
  }

  private _renderMenu(): TemplateResult {
    // (the host's own rows; When idle goes right after the one it needs - the app's Keep the screen on)
    const hostRows = host().menu?.() ?? [];
    const open = (fn: () => void) => () => {
      this._menu = false;
      fn();
    };
    // an editor from the menu: the editor that's open closes first (its
    // unsaved changes: Save changes / Discard / Keep editing)
    const leaving = (fn: () => void, here: boolean) => () => {
      this._menu = false;
      if (here) return; // that editor is the one open
      void this._leaveEditors().then((ok) => ok && fn());
    };
    return html`
      <!-- over the map screen too (it opens from there) -->
      <div class="scrim" style="z-index:6" @click=${() => (this._menu = false)}></div>
      <div class="menu" style="z-index:7" role="dialog" aria-label=${t("common.settings")}>
        <div class="group">
        <div class="group-head">${brandIcon(22)}${t("help.title.tiles")}</div>
        ${navRow(
          "mdi:view-grid-outline",
          t("menu.tile_editor"),
          leaving(() => {
            this._mapOpen = undefined; // from the map: back to the tiles
            if (!this._editing) this._toggleEditing();
          }, this._editing && !this._mapOpen),
        )}
        ${navRow("mdi:layers-edit", t("menu.layer_editor"), leaving(() => this._openLayerEditor(), !!this._mapEdit))}
        ${navRow("mdi:pencil-ruler", t("menu.map_editor"), leaving(() => this._openMapEditor(), !!this._planEdit))}
        ${navRow("mdi:image-edit-outline", t("menu.photo_editor"), leaving(() => void this._openPhotoEditor(), !!this._photoArea))}
        ${navRow("mdi:floor-plan", t("areas.title"), open(() => (this._dialog = "areas")))}
        ${(["appliances", "pool", "robots"] as const).some((f) => feature(f) !== "none")
          ? navRow("mdi:washing-machine", t("appliances.title"), open(() => (this._dialog = "appliances")), this._appliancesBadge())
          : nothing}
        ${navRow(
          "mdi:form-textbox",
          t("short.title"),
          open(() => (this._dialog = "short-names")),
          this._shortNamesBadge(),
        )}
        ${navRow("mdi:weather-partly-cloudy", t("menu.home_idle"), open(() => (this._dialog = "home-idle")), this._noWeather())}
        ${this._doc?.dev_build
          ? // (a developer build only - DEV_BUILD)
            navRow("mdi:bug-check-outline", t("report.test"), open(() => (this._dialog = "report-test")))
          : nothing}
        ${this._doc?.panel_firmware?.panels.length
          ? navRow(
              "mdi:tablet",
              t("panels.title"),
              open(() => (this._dialog = "panels")),
              this._panelsBadge(),
            )
          : nothing}
        ${shared().status().canExport || shared().status().canImport
          ? navRow("mdi:backup-restore", t("backup.title"), open(() => (this._dialog = "backup")))
          : nothing}
        ${navRow("mdi:message-text-outline", t("feedback.title"), open(() => (this._dialog = "feedback")))}
        </div>
        <div class="group">
        <div class="group-head"><ha-icon icon="mdi:tablet-cellphone"></ha-icon>${t("menu.this_device")}</div>
        <div class="setting">
          <span class="label">${t("menu.animations")}</span>
          <select aria-label=${t("menu.animations")} @change=${(e: Event) => this._setMotion((e.target as HTMLSelectElement).value as MotionMode)}>
            ${(
              [
                ["follow", t("menu.motion_follow")],
                ["always", t("menu.motion_always")],
                ["never", t("menu.motion_never")],
              ] as [MotionMode, string][]
            ).map(([mode, label]) => html`<option value=${mode} ?selected=${this._motion === mode}>${label}</option>`)}
          </select>
        </div>
        ${this._motion === "follow" && this._reduced
          ? html`<div class="hint">${t("menu.reduced")}</div>`
          : nothing}
        <!-- MIRRORED: firmware/components/room_tiles/board_edit.cpp open_settings_ / open_theme_list_ (the Theme row) - a change here must be made there too. -->
        <div class="setting">
          <span class="label">${t("menu.theme")}</span>
          <select aria-label=${t("menu.theme")} @change=${(e: Event) => this._setTheme((e.target as HTMLSelectElement).value as ThemeName)}>
            ${themeNames().map(
              (name) =>
                html`<option value=${name} ?selected=${this.theme === name}>
                  ${name === DEFAULT_THEME ? t("theme.default", { name: themeName(name) }) : themeName(name)}
                </option>`,
            )}
          </select>
        </div>
        ${this._themeNotes()}
        ${this.hass?.user?.is_admin && feature("theme_links") !== "none" ? this._themeLinkRow() : nothing}
        ${host().ownScreen
          ? nothing
          : html`<div class="setting">
              <span class="label">${t("menu.cover")}</span>
              ${toggle(this._cover, (on) => this._setCover(on), t("menu.cover"), this.theme)}
            </div>`}
        <div class="setting">
          <span class="label">${t("menu.turn")}</span>
          ${toggle(this._turn, (on) => this._setTurn(on), t("menu.turn"), this.theme)}
        </div>
        <div class="setting">
          <span class="label">${t("menu.language")}</span>
          <select aria-label=${t("menu.language")} @change=${(e: Event) => this._setLanguage((e.target as HTMLSelectElement).value)}>
            <option value="" ?selected=${!this._language}>${t("menu.language_home", { home: homeName() })}</option>
            ${Object.entries(LANG_NAMES).map(([code, name]) => html`<option value=${code} ?selected=${this._language === code}>${name}</option>`)}
          </select>
        </div>
        ${hostRows.some((r) => "idleAfter" in r && r.idleAfter) ? nothing : this._idleRow(open)}
        <div class="setting">
          <span class="label">${t("menu.tips")}</span>
          ${toggle(tips().on, (on) => ((tips().on = on), this.requestUpdate()), t("menu.tips"), this.theme)}
        </div>
        ${tips().on && tips().anySeen
          ? html`<div class="setting">
              <span class="label">${t("menu.tips_seen")}</span>
              <button class="pill" @click=${() => (tips().reset(), this.requestUpdate())}>${t("menu.tips_again")}</button>
            </div>`
          : nothing}
        ${hasSavedPins()
          ? html`<div class="setting">
              <span class="label">${t("lock.saved_pins")}</span>
              <button class="pill" @click=${() => (forgetPins(), this.requestUpdate())}>${t("lock.forget")}</button>
            </div>`
          : nothing}
        ${hostRows.map((row) =>
          "run" in row
            ? navRow(row.icon, row.label, open(() => row.run()))
            : html`<div class="setting">
                  <span class="label">${row.label}</span>
                  ${toggle(row.on, (on) => (row.set(on), this.requestUpdate()), row.label, this.theme)}
                </div>
                ${row.idleAfter ? this._idleRow(open) : nothing}`,
        )}
        </div>
        ${this._doc?.version ? html`<div class="about">${brandIcon(16)}${t("menu.about", { version: this._doc.version })}</div>` : nothing}
        <div class="policies">
          ${[{ label: t("menu.privacy"), url: PRIVACY_URL }, ...(host().policies?.() ?? [])].map(
            (p) => html`<a href=${p.url} target="_blank" rel="noreferrer">${p.label}</a>`,
          )}
        </div>
      </div>
    `;
  }

  private _renderNotice(): TemplateResult {
    return html`
      <div class="scrim dim"></div>
      <div class="notice" role="alertdialog" aria-labelledby="motion-title">
        <div class="menu-title" id="motion-title">${t("motion.title")}</div>
        <p>${t("motion.intro")}</p>
        <ul>
          <li><b>Windows:</b> ${t("motion.windows")}</li>
          <li><b>macOS:</b> ${t("motion.macos")}</li>
          <li><b>iPhone / iPad:</b> ${t("motion.ios")}</li>
          <li><b>Android:</b> ${t("motion.android")}</li>
        </ul>
        <p>
          <b>${t("motion.only_q")}</b>
          ${th("motion.only", { always: html`<b>${t("motion.always_btn")}</b>`, setting: html`<b>${t("menu.motion_always")}</b>` })}
        </p>
        <div class="actions">
          <button class="secondary" @click=${() => this._dismissNotice()}>${t("motion.keep")}</button>
          <button class="primary" @click=${() => { this._setMotion("always"); this._dismissNotice(); }}>${t("motion.always_btn")}</button>
        </div>
      </div>
    `;
  }

  private _renderPicker(current: Area): TemplateResult {
    return html`
      <div class="scrim" @click=${() => (this._picker = false)}></div>
      <div class="picker" role="dialog" aria-label=${t("panel.choose_area")}>
        ${this._maps.length
          ? html`<button
              class="pick map"
              title=${t("panel.map_tip")}
              @click=${() => {
                this._picker = false;
                this._openMap();
              }}
            >
              <ha-icon icon="mdi:map"></ha-icon> ${t("help.title.view")}
            </button>`
          : nothing}
        ${this._areas.map(
          (a) => html`<button
            class="pick ${a.id === current.id ? "selected" : ""}"
            title=${a.name}
            @click=${() => this._selectArea(a.id)}
          >
            ${a.short_name}
          </button>`,
        )}
      </div>
    `;
  }

  private _art(name: string): string {
    return assetUrl(staticBase(), `ui/${name}.png`, this.theme);
  }

  // MIRRORED: firmware/components/room_tiles/board_calendar.cpp build_calendar_ / paint_calendar_ - a change here must be made there too.
  // the date (its day big, the weekday and month beside it), the moon, the
  // day's holidays, the calendars' next event and today's others
  // (calendar.ts tileEvents: they take the tide's place, then sunrise /
  // sunset's), the next tide and sunrise / sunset - each in its own place,
  // empty without it (the events: up into the holiday line's place on a day
  // without one); a tap: the week (rt-calendar)
  private _renderCalendar(tile: Tile, name: string): TemplateResult {
    const calendars = tile.calendars ?? [];
    const v = calendarView(this.hass, calendars, new Date());
    const day = v.days.find((d) => d.date === v.today);
    const te = tileEvents(calendars.length ? v.events : [], v.now);
    const ev = te.main;
    const tide = te.tide ? nextTide(v.tides, v.now) : undefined;
    const dot = (e: { cal: number }) => html`<span class="cal-dot" style="background:${CALENDAR_COLORS[e.cal % CALENDAR_COLORS.length]}"></span>`;
    const hol = holidayNames(day);
    const showNames = tile.show_names !== false;
    const moon = moonArt(day?.moon ?? -1);
    return html`<div class="tile kind-calendar" title=${name} style="--up:${hol ? 0 : 26}"
      @click=${() => (this._calendar = { calendars, showNames, name })}>
      <div class="name">${name}</div>
      <div class="cal-day">${Number(v.today.slice(8, 10))}</div>
      <div class="cal-wd">${t("calendar.weekdays").split(",")[weekdayOf(v.today)] ?? ""}</div>
      <div class="cal-mon">${t("clock.months").split(",")[Number(v.today.slice(5, 7)) - 1] ?? ""}</div>
      ${moon ? html`<img class="cal-moon" alt=${moonWord(day!.moon)} title=${moonWord(day!.moon)} src=${this._art(moon)} />` : nothing}
      <div class="cal-hol">${hol}</div>
      ${calendars.length
        ? ev
          ? html`<div class="cal-ev">${dot(ev)}<span>${eventName(ev, showNames)}</span></div>
              <div class="cal-when">${whenText(ev, v.now, this._hour12())}</div>
              ${te.extras.map(
                (e, i) => html`<div class="cal-x" style="--i:${i}">
                  ${dot(e)}${extraTime(e, v.now, this._hour12()) ? html`<span class="t">${extraTime(e, v.now, this._hour12())}</span>` : nothing}<span>${eventName(e, showNames)}</span>
                </div>`,
              )}
              ${te.more ? html`<div class="cal-x more" style="--i:${te.extras.length}">${t("calendar.more", { n: String(te.more) })}</div>` : nothing}`
          : html`<div class="cal-ev none">${t("calendar.nothing")}</div>`
        : nothing}
      ${tide
        ? html`<div class="cal-row cal-tide"><img alt="" src=${this._art(tide.high ? "tide_high" : "tide_low")} /><span>${timeLabel(tide.at.slice(11), this._hour12())}</span></div>`
        : nothing}
      ${te.sun && (day?.rise || day?.set)
        ? html`<div class="cal-row cal-sun">
            ${day.rise ? html`<img alt="" src=${this._art("sunrise")} /><span>${timeLabel(day.rise, this._hour12(), false)}</span>` : nothing}
            ${day.set ? html`<img alt="" src=${this._art("sunset")} /><span>${timeLabel(day.set, this._hour12(), false)}</span>` : nothing}
          </div>`
        : nothing}
    </div>`;
  }

  private _renderTile(tile: Tile | null): TemplateResult {
    if (!tile || tile.kind === "blank") return html`<div class="tile blank"></div>`;
    // MIRRORED: firmware/components/room_tiles/board.cpp build_tile_ (tv.off_word) - a change here must be made there too.
    // disabled in HA, or a script that needs an input: its name and why,
    // dimmed - no controls (kept for when it can be used again)
    const off = offWord(this._doc, tile.entity);
    if (off) {
      const name = this._name(tile);
      return html`<div class="tile disabled" title=${`${this._fullName(tile)} · ${off}`}>
        <div class="name">${name}</div>
        <div class="state-center">${off}</div>
      </div>`;
    }
    const stateObj = tile.entity ? this.hass?.states[tile.entity] : undefined;
    const unavailable = !!tile.entity && (!stateObj || stateObj.state === "unavailable");
    const name = this._name(tile, stateObj);
    const full = this._fullName(tile, stateObj);

    if (tile.kind === "appliance") {
      return html`<div class="tile kind-appliance ${unavailable ? "unavailable" : ""}" title=${full} @click=${() => this._moreInfo(tile.entity)}>
        <div class="name">${name}</div>
        <div class="appliance-body">${renderAppliance(parseUnits(localTile(stateObj?.attributes)), this.theme, (i, e) => this._applianceTap(tile.entity!, i, e))}</div>
        ${unavailable ? this._goneWord(stateObj) : nothing}
      </div>`;
    }
    if (tile.kind === "vacuum") {
      // MIRRORED: firmware/components/room_tiles/board_kinds.cpp build_vacuum_ / draw_vacuum_map_ - a change here must be made there too.
      // a vacuum with a room queue: its map, the queue on it; a tap opens the queue
      const q = queueInfo(this.hass, this._doc, tile.entity);
      const m = q ? tileMap(this._maps, q) : undefined;
      if (q) {
        const status = vacuumStatus(stateObj);
        const icon = tileIcon(tile.kind, tile.entity ?? undefined, this.hass);
        const why = m ? undefined : queueProblem(this.hass, this._doc, this._maps, tile.entity);
        return html`<div class="tile kind-vacuum queue ${unavailable ? "unavailable" : ""}" title=${full} @click=${() => this._openQueue(tile.entity!)}>
          <div class="name">${name}</div>
          ${m
            ? html`<rt-tile-map class="tile-map-box" .map=${m} .q=${q}></rt-tile-map>`
            : html`<div class="vac-note"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${why}</span></div>`}
          <div class="vac-line vac-${status.cls}">${status.text}</div>
          ${icon ? html`<img class="icon lit" alt="" src=${this._art(iconArt(icon, markerActive("vacuum", stateObj), this.theme))} />` : nothing}
        </div>`;
      }
    }
    if (tile.kind === "photo") {
      // a Photo tile: the photo's name, its picture (the tile's shape of its
      // frame - photos.py view_box); a tap opens it in the photo view
      const p = this._doc?.photos?.find((x) => x.id === tile.photo);
      return html`<div class="tile kind-photo" title=${p?.name ?? ""} @click=${() => tile.photo && this._openLinkedPhoto(tile.photo)}>
        <div class="name">${name}</div>
        ${hasArt(this.theme, "tile_photo")
          ? html`<img class="map-icon map-art" alt="" src=${this._art("tile_photo")} />`
          : nothing /* (the theme's picture while the photo loads - the photo covers it) */}
        ${p ? html`<rt-photo-img class="tile-photo-box" .hass=${this.hass} .file=${p.file} .crop=${p.crop} size="tile"></rt-photo-img>` : nothing}
      </div>`;
    }
    if (tile.kind === "weather") {
      // MIRRORED: firmware/components/room_tiles/board_weather.cpp build_weather_ - a change here must be made there too.
      // the weather now (its icon, temperature, word) and today's high / low
      // from Room Tiles' sensor for it (weather.ts); a tap: the forecast.
      // Home weather in a home without weather or a sensor outside: Add
      // weather (an admin's tap: Weather and calendars, which says why)
      const now = parseNow(this.hass?.states[helperEntity(tile.entity ?? "")]?.attributes.now);
      const add = tile.entity === HOME_WEATHER && !now.icon && !now.temp && this._noWeather();
      const tap = () => {
        if (add) {
          if (this.hass?.user?.is_admin) this._dialog = "home-idle";
        } else if (tile.entity) this._weather = { entity: tile.entity, name: full };
      };
      return html`<div class="tile kind-weather ${unavailable ? "unavailable" : ""}" title=${full} @click=${tap}>
        <div class="name">${name}</div>
        ${now.icon ? html`<img class="wx-icon" alt="" src=${this._art(weatherArt(now.icon))} />` : nothing}
        <div class="wx-temp">${add ? nothing : degrees(now.temp)}</div>
        <div class="wx-cond">${add ? t("idle.add_weather") : conditionWord(now.icon)}</div>
        <div class="wx-hl">${highLow(now)}</div>
        ${unavailable ? this._goneWord(stateObj) : nothing}
      </div>`;
    }
    if (tile.kind === "calendar") return this._renderCalendar(tile, name);
    if (tile.kind === "music") return this._renderMusic(tile, stateObj, name, full, unavailable);
    if (tile.kind === "map") {
      return html`<div class="tile kind-map" title=${t("help.title.view")} @click=${() => this._openMap("tile")}>
        <div class="name">${name}</div>
        ${hasArt(this.theme, "tile_map")
          ? html`<img class="map-icon map-art" alt="" src=${this._art("tile_map")} />`
          : html`<ha-icon class="map-icon" icon="mdi:floor-plan"></ha-icon>`}
      </div>`;
    }

    const shown = this._shown(tile, stateObj);
    const track = switchTrack(tile.kind, stateObj);
    const spec = rollerSpec(tile.kind, stateObj, this._celsius);
    const geo = ROLLER_GEOMETRY[tile.kind];
    const icon = tileIcon(tile.kind, tile.entity ?? undefined, this.hass);
    // water: Room Tiles' own pool / spa sensors are controlled; a hand-made
    // sensor following the old tile contract stays read-only
    // a pool / spa switching between pool and spa (minutes) or offline: its
    // controls dimmed and locked - a change made then could settle long after
    // the user has gone (user, 2026-11-12); the temperature + status stay
    const busy = tile.kind === "water" && ["switching", "offline"].includes(stateObj?.state ?? "");
    const readOnly = unavailable || busy || (tile.kind === "water" && !isPoolSensor(stateObj));
    const thermo = tile.kind === "climate" || tile.kind === "water";
    const run = tile.kind === "scene" || tile.kind === "script";
    return html`
      <div
        class="tile kind-${tile.kind} ${shown.on ? "on" : ""} ${unavailable ? "unavailable" : ""} ${busy ? "busy" : ""}"
        style=${spec ? `--rt-roller-color:var(--rt-${spec.color.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())})` : ""}
        title=${full}
        @click=${() => this._moreInfo(detailsEntity(tile.kind, tile.entity, stateObj))}
      >
        <div class="name">${name}</div>
        ${track
          ? html`<rt-switch
              class="sw"
              .w=${track.w}
              .trackOff=${this._art(track.off)}
              .trackOn=${this._art(track.on)}
              .knob=${this._art("knob_switch")}
              .offWord=${t(track.offWord)}
              .onWord=${t(track.onWord)}
              .tone=${track.tone}
              .checked=${shown.on}
              .label=${t("panel.on_off", { name })}
              ?disabled=${readOnly}
              @change=${(e: CustomEvent) => this._onSwitch(tile, e.detail.checked)}
            ></rt-switch>`
          : nothing}
        ${tile.kind === "color_light" && geo
          ? this._renderSwatch(tile, stateObj, name, geo, readOnly)
          : spec && geo && !busy
          ? html`${thermo
                ? (() => {
                    // auto: the band's low and high, small, either side under the big middle
                    const band = tile.kind === "climate" && climateRange(stateObj) ? this._bandShown(tile.entity!, stateObj) : undefined;
                    return band
                      ? html`<div class="band" style="--x:${geo.x};--rw:${geo.w}">
                          <span>${num(band.low, 1)}</span><span>${num(band.high, 1)}</span>
                        </div>`
                      : nothing;
                  })()
                : html`<div class="prefix" style="--x:${geo.x};--rw:${geo.w}">${spec.prefix}</div>`}
              <rt-roller
                class="roller"
                style="--x:${geo.x};--rw:${geo.w};--rt-roller-selected-size:calc(${geo.font} * var(--u))"
                .options=${spec.options}
                .selected=${tile.kind === "water" ? waterRow(stateObj, this._celsius) : shown.row}
                .label=${`${name} ${spec.prefix}`}
                ?disabled=${readOnly}
                @change=${(e: CustomEvent) => this._onRoller(tile, e.detail.row)}
                @rolling=${(e: CustomEvent) => this._onRolling(tile, e.detail.row)}
              ></rt-roller>`
          : nothing}
        ${thermo ? this._renderThermo(tile, stateObj) : nothing}
        ${tile.kind === "water" && spec ? this._renderHeater(tile, stateObj, name, readOnly) : nothing}
        ${run ? this._renderRun(tile, stateObj, name, unavailable) : nothing}
        ${unavailable && (spec || track || thermo || run) ? this._goneWord(stateObj) : nothing}
        ${!spec && !track && !thermo && !run
          ? tile.kind === "vacuum"
            ? html`<div class="state-center vac-${vacuumStatus(stateObj).cls}">${vacuumStatus(stateObj).text}</div>
                ${(() => {
                  // no room queue: why, on the tile (its settings say it too)
                  const why = queueProblem(this.hass, this._doc, this._maps, tile.entity);
                  return why ? html`<div class="vac-note"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${why}</span></div>` : nothing;
                })()}`
            : html`<div class="state-center">${this._stateText(tile, stateObj)}</div>`
          : nothing}
        ${icon
          ? // a thermostat's / scene's / script's icon is the same in every state (its switch / roller / button show it)
            // (a theme may have its own picture for "off": iconArt)
            html`<img class="icon ${shown.on || tile.kind === "climate" || run ? "lit" : ""}" alt="" src=${this._art(
              iconArt(icon, iconOn(tile.kind, stateObj, shown.on, run && (this._runFlash[tile.entity ?? ""] ?? 0) > Date.now()), this.theme),
            )} />`
          : nothing}
        ${shown.waiting ? html`<span class="tile-wait">${stopwatch(t("common.waiting"))}</span>` : nothing}
      </div>
    `;
  }

  /** A media player: its title and artist (scrolling when they don't fit),
   *  play / pause and skip; a tap elsewhere: its volume (music.ts). */
  // MIRRORED: firmware/components/room_tiles/board_music.cpp build_music_ - a change here must be made there too.
  private _renderMusic(tile: Tile, stateObj: HassEntity | undefined, name: string, full: string, unavailable: boolean): TemplateResult {
    const entity = tile.entity ?? "";
    const shown = this._shown(tile, stateObj);
    const v = musicView(stateObj, !unavailable && shown.on);
    const press = (what: MusicButton) => this._musicPress(entity, what);
    return html`<div
      class="tile kind-music ${v.playing ? "on" : ""} ${unavailable ? "unavailable" : ""}"
      title=${[full, v.title, v.artist].filter(Boolean).join(" · ")}
      @click=${() => entity && stateObj && (this._music = { entity, name: full })}
    >
      <div class="name">${name}</div>
      ${v.title
        ? html`<rt-now-playing class="mus-text" .song=${v.title} .by=${v.artist} .moving=${v.playing && this._motionOn}></rt-now-playing>`
        : unavailable
          ? nothing
          : html`<div class="mus-none">${t("music.nothing")}</div>`}
      <img class="icon ${v.playing ? "lit" : ""}" alt="" src=${this._art(iconArt("icon_music", v.playing, this.theme))} />
      ${musicButton(v.button, name, !unavailable && v.canPress, "main", press)}
      ${musicButton("next", name, !unavailable && v.canNext, "side", press)}
      ${unavailable ? this._goneWord(stateObj) : nothing}
      ${shown.waiting ? html`<span class="tile-wait">${stopwatch(t("common.waiting"))}</span>` : nothing}
    </div>`;
  }

  /** Scene / script: one big play button - a tap turns the scene on / runs
   *  the script. Lit while a script runs; a scene (no state of its own)
   *  lights for a moment to say it went. */
  private _renderRun(tile: Tile, stateObj: HassEntity | undefined, name: string, disabled: boolean): TemplateResult {
    const entity = tile.entity ?? "";
    const flashing = (this._runFlash[entity] ?? 0) > Date.now();
    const lit = flashing || (tile.kind === "script" && stateObj?.state === "on");
    const what = tile.kind === "scene" ? t("panel.turn_on") : t("panel.run");
    return html`<button
      class="run ${lit ? "lit" : ""}"
      aria-label=${t("panel.what_name", { what, name })}
      title=${what}
      ?disabled=${disabled}
      @click=${(e: Event) => {
        e.stopPropagation();
        const until = Date.now() + RUN_FLASH_MS;
        this._runFlash = { ...this._runFlash, [entity]: until }; // (reactive: lights now)
        window.setTimeout(() => this.requestUpdate(), RUN_FLASH_MS + 50);
        this.hass?.callService(tile.kind, "turn_on", { entity_id: entity });
      }}
    >
      ${hasArt(this.theme, "run_gift")
        ? html`<img class="run-art" alt="" src=${this._art("run_gift")} />`
        : html`<ha-icon icon="mdi:play"></ha-icon>`}
    </button>`;
  }

  /** Pool / spa: the heater button, bottom right under the roller - a flame
   *  (heat) or snowflake (chill), lit while on, gray while off (showing the
   *  mode a tap turns back on). One tap on / off; the combined tile's acts on
   *  the active body. Only with a heater (= with the roller). */
  private _renderHeater(tile: Tile, stateObj: HassEntity | undefined, name: string, readOnly: boolean): TemplateResult | typeof nothing {
    const a = stateObj?.attributes;
    if (!a || a.has_heater === false) return nothing;
    const entity = tile.entity ?? "";
    const heater = String(a.heater ?? "off");
    const held = this._heaterHold[entity];
    const holding = held && held.until > Date.now();
    // MIRRORED: firmware/components/room_tiles/board_kinds.cpp paint_heater_ (heater_pending) - a change here must be made there too.
    // the tap just made (held), else what was asked and isn't there yet
    // (heater_pending: up to 5 minutes - controllers can take that), else HA's
    const pending = String(a.heater_pending ?? "");
    const actual = ["heat", "heating", "cool", "cooling"].includes(heater);
    const on = holding ? held.on : pending ? pending === "on" : actual;
    const waiting = pending !== "" || (holding && held.on !== actual);
    const cool = ["cool", "cooling"].includes(heater) || (!["heat", "heating"].includes(heater) && a.heater_next === "cool");
    const locked = readOnly || ["switching", "offline"].includes(stateObj?.state ?? "");
    const what = cool ? "chiller" : "heater"; // (panel.<what>_on / _off)
    return html`<button
      class="heater ${on ? (cool ? "cool" : "heat") : ""} ${waiting ? "waiting" : ""}"
      aria-label=${t(`panel.${what}_state_${on ? "on" : "off"}`, { name })}
      title=${t(`panel.${what}_turn_${on ? "off" : "on"}`)}
      aria-pressed=${on ? "true" : "false"}
      ?disabled=${locked}
      @click=${(e: Event) => {
        e.stopPropagation();
        const until = Date.now() + settleMs("water", false, 0);
        this._heaterHold = { ...this._heaterHold, [entity]: { on: !on, until } };
        window.setTimeout(() => this.requestUpdate(), until - Date.now() + 50);
        this.hass?.callService("room_tiles", "pool_set_heater", { entity, heater: !on });
      }}
    >
      ${waiting ? html`<span class="heater-wait">${stopwatch(t("common.waiting"))}</span>` : html`<ha-icon icon=${cool ? "mdi:snowflake" : "mdi:fire"}></ha-icon>`}
    </button>`;
  }

  /** Colour lights: the panels' swatch where the brightness roller would be;
   *  it opens the colour picker. Keeps the last colour while the light is off. */
  private _renderSwatch(
    tile: Tile,
    stateObj: HassEntity | undefined,
    name: string,
    geo: { x: number; w: number },
    disabled: boolean,
  ): TemplateResult {
    const entity = tile.entity ?? "";
    const held = this._swatchHold[entity];
    const holding = held && held.until > Date.now();
    const now = holding ? held.colour : lightSwatch(stateObj);
    if (now) this._lastSwatch[entity] = now;
    const colour = now ?? this._lastSwatch[entity];
    const on = stateObj?.state === "on";
    return html`<button
      class="swatch ${on ? "" : "off"}"
      style="--x:${geo.x};--sw:${colour ?? "transparent"}"
      aria-label=${t("color.dialog", { name })}
      ?disabled=${disabled}
      @click=${(e: Event) => {
        e.stopPropagation();
        this._colorFor = { entity, name };
      }}
    >
      <img alt="" src=${this._art("swatch_ring")} />
    </button>`;
  }

  /** Thermostat / pool layout: current temperature left of the roller, status under it. */
  private _renderThermo(tile: Tile, stateObj?: HassEntity): TemplateResult {
    let temp: unknown;
    let status = "";
    let tone = "";
    if (tile.kind === "water") {
      const f = localTile(stateObj?.attributes).split("|"); // title|temp|status|look|target|heater (this device's language)
      temp = f[1];
      // switching / offline: no roller - the full status line has its room
      const busy = ["switching", "offline"].includes(stateObj?.state ?? "");
      status = busy ? localText(stateObj?.attributes.status_word, stateObj?.attributes.status ?? f[2]) : (f[2] ?? "");
      tone = f[3] === "heating" ? "heat" : f[3] === "cooling" ? "cool" : "";
      // not circulating: its last reading, dimmed
      if (stateObj?.attributes.temperature_read) tone += " stale";
    } else {
      temp = stateObj?.attributes.current_temperature;
      const action = String(stateObj?.attributes.hvac_action ?? stateObj?.state ?? "");
      status = thermostatStatus(stateObj, this.hass?.states[thermostatSensor(tile.entity ?? "")]);
      tone = action === "heating" ? "heat" : action === "cooling" || climateCooling(stateObj) ? "cool" : "";
    }
    const t = temp === undefined || temp === null || temp === "" ? "--" : `${Math.round(Number(temp))}°`;
    // MIRRORED: firmware/components/room_tiles/board_kinds.cpp paint_thermo_ (timed) - a change here must be made there too.
    // a thermostat's time left is a second line: both move up, clear of the thermometer
    const timed = tile.kind === "climate" && status.includes("\n") ? "timed" : "";
    return html`<div class="thermo-temp ${tone} ${timed}">${t}</div>
      <div class="thermo-status ${timed}">${status}</div>`;
  }

  /** The home's temperatures are in Celsius (its unit system). */
  private get _celsius(): boolean {
    return isCelsius(this.hass);
  }

  // MIRRORED: firmware/components/room_tiles/board.cpp refresh_tile_ (gone word) - a change here must be made there too.
  /** Over a dimmed tile with controls that can't be used: why - "Not found"
   *  (gone from the home: removed, renamed, moved to another home) or
   *  "Unavailable" (there, not answering). A tile showing a state as text
   *  says it there instead (_stateText). */
  private _goneWord(stateObj?: HassEntity): TemplateResult {
    return html`<div class="gone">${t(stateObj ? "panel.unavailable" : "panel.not_found")}</div>`;
  }

  private _stateText(tile: Tile, stateObj?: HassEntity): string {
    if (tile.kind === "map") return "";
    if (!stateObj) return t("panel.not_found");
    const a = stateObj.attributes;
    // HA's own word for a state, in its language (falls back to the raw state)
    const word = (): string => this.hass?.formatEntityState?.(stateObj) ?? stateObj.state;
    switch (tile.kind) {
      case "dimmable_light":
      case "color_light":
        return stateObj.state === "on" && a.brightness ? pct(Math.round((a.brightness / 255) * 100)) : word();
      case "fan":
        return stateObj.state === "on" && a.percentage ? pct(a.percentage) : word();
      case "cover":
        return a.current_position !== undefined && stateObj.state !== "closed"
          ? pct(a.current_position)
          : word();
      case "climate":
        return a.current_temperature !== undefined
          ? `${num(Number(a.current_temperature))}° → ${a.temperature == null ? "--" : num(Number(a.temperature))}°`
          : word();
      case "appliance":
      case "water":
      case "vacuum":
        return word();
      default:
        return word();
    }
  }

  static styles = [noSelectStyles, groupStyles, applianceStyles, rowStyles, touchNoteStyles, stopwatchStyles, css`
    /* colours only from the --rt-* theme variables (theme.ts) */
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      /* the screen below where this page starts (a phone's status bar in the
         HA app - --rt-top, measured): never taller than what shows, or its
         bottom - the last row, the position indicator - is off screen */
      height: calc(100vh - var(--rt-top, 0px)); /* (a WebView before 108) */
      height: calc(100dvh - var(--rt-top, 0px));
      overflow: hidden;
      background: var(--rt-page);
      color: var(--rt-text);
      font-family: Roboto, "Noto Sans", sans-serif;
      --rt-tile-on: var(--rt-light);
    }
    /* loading / not running / no areas: the Room Tiles icon, centred */
    .screen {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      padding: 32px 16px;
      text-align: center;
    }
    .screen-text {
      font-size: 1.15rem;
      color: var(--rt-text);
    }
    .screen-sub {
      font-size: 0.9rem;
      color: var(--rt-text-secondary);
      max-width: 360px;
    }
    .screen-btn {
      margin-top: 6px;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 1rem;
      border: 1px solid var(--rt-accent);
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      cursor: pointer;
    }
    .screen-links {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px;
    }
    .screen-btn.secondary {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 48px;
      background: none;
      color: var(--rt-text);
      border-color: var(--rt-tile-border);
      --mdc-icon-size: 20px;
    }
    /* loading: the icon breathes (not with reduced motion) */
    .screen.busy .brand {
      animation: rt-breathe 1.6s ease-in-out infinite;
    }
    @keyframes rt-breathe {
      50% {
        opacity: 0.45;
        transform: scale(0.94);
      }
    }
    :host([data-motion="off"]) .screen.busy .brand {
      animation: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .screen.busy .brand {
        animation: none;
      }
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 16px;
    }
    .toolbar {
      position: relative;
    }
    /* every button: the page's font and text colour, not the browser's */
    button {
      font: inherit;
      color: inherit;
      cursor: pointer;
    }
    .area-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .done {
      display: flex;
      align-items: center;
      gap: 4px;
      border: none;
      border-radius: 8px;
      padding: 0 12px;
      height: 36px;
      font-weight: 700;
      background: var(--rt-light);
      color: var(--rt-on-bright);
    }
    .area-name {
      display: flex;
      align-items: center;
      gap: 2px;
      border: none;
      background: none;
      font-size: 1.6rem;
      font-weight: 700;
      padding: 4px 4px;
      flex: 0 1 auto;
      min-width: 0;
      justify-content: flex-start;
      white-space: nowrap;
    }
    .head-btn {
      flex: none;
    }
    /* a narrow screen held upright (_stacked): the room's name across the
       whole first row (after the menu button), the buttons in the row under it */
    .toolbar.stacked {
      flex-wrap: wrap;
      row-gap: 4px;
      padding-bottom: 4px;
    }
    .toolbar.stacked .area-name {
      flex: 1 1 calc(100% - 64px);
    }
    .head-btn.on {
      color: var(--rt-light);
    }
    .scrim {
      position: fixed;
      inset: 0;
      /* above the tiles' edit overlays (3): a tap beside an open menu or
         picker closes it - it never reaches a tile behind */
      z-index: 4;
    }
    .scrim.dim {
      background: var(--rt-page);
      opacity: 0.6;
    }
    .menu,
    .notice {
      position: absolute;
      z-index: 5; /* above the scrim and the tiles' edit overlays */
      background: var(--rt-dialog);
      border: 1px solid var(--rt-tile-border);
      border-radius: 16px;
      padding: 16px;
    }
    .menu .setting > select,
    .idle-settings .setting > select {
      flex: 0 1 auto; /* (a long choice shortens itself - never its row's name) */
      min-width: 0;
      max-width: 60%;
      text-overflow: ellipsis;
    }
    .menu select,
    .idle-settings select {
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      padding: 6px 8px;
    }
    .menu .hint {
      font-size: 0.82rem;
      color: var(--rt-text-secondary);
      margin-top: -4px;
    }
    .menu .theme-link {
      gap: 8px;
    }
    .menu .theme-link input {
      flex: 1;
      min-width: 0;
      font: inherit;
      font-size: 0.9rem;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      padding: 6px 8px;
    }
    .menu .hint .pill {
      margin-left: 6px;
    }
    .menu {
      top: 60px;
      right: 16px;
      width: min(320px, calc(100% - 32px));
      /* a short window: the menu scrolls (every row reachable) */
      max-height: calc(100% - 110px); /* (60 above, its padding + border, 16 below) */
      overflow-y: auto;
      overscroll-behavior: contain;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .menu > * {
      flex-shrink: 0; /* (scrolls instead of squeezing its rows) */
    }
    /* the menu's last line: which Room Tiles this is */
    .about {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font-size: 0.8rem;
      color: var(--rt-text-secondary);
    }
    /* under it: privacy (Room Tiles', and a smart home's own terms) */
    .policies {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 4px 16px;
      font-size: 0.8rem;
    }
    .policies a {
      color: var(--rt-text-secondary);
      padding: 6px 2px; /* (a finger-sized tap) */
    }
    .notice {
      top: 80px;
      left: 50%;
      transform: translateX(-50%);
      width: min(520px, calc(100% - 32px));
      line-height: 1.4;
    }
    .notice ul {
      padding-left: 20px;
      color: var(--rt-text-secondary);
    }
    .menu-title {
      font-weight: 700;
      font-size: 1.05rem;
    }
    /* the theme link field's help (rt-field-help) */
    .field-help {
      font-size: 0.95rem;
    }
    .field-help .title {
      font-weight: 600;
      margin-bottom: 4px;
    }
    .field-help ul {
      margin: 4px 0 6px;
      padding-inline-start: 20px;
    }
    .field-help a {
      color: var(--rt-accent);
      font-weight: 600;
    }
    .hint {
      font-size: 0.85rem;
      color: var(--rt-text-secondary);
    }
    .notice.pin .remember {
      display: flex;
      align-items: center;
      gap: 10px;
      min-height: 48px; /* (a 7" panel's finger) */
      margin-bottom: 4px;
      cursor: pointer;
    }
    .notice.pin .remember input {
      width: 22px;
      height: 22px;
      margin: 0;
      accent-color: var(--rt-accent);
    }
    .notice.pin .warn {
      color: var(--rt-light); /* (as ui.ts .warn) */
      margin-bottom: 8px;
    }
    .notice.pin input {
      display: block;
      box-sizing: border-box;
      width: 100%;
      margin: 12px 0;
      padding: 10px 12px;
      min-height: 48px; /* (a 7" panel's finger) */
      font: inherit;
      font-size: 1.2rem;
      letter-spacing: 0.2em;
      color: var(--rt-text);
      background: var(--rt-tile);
      border: 1px solid var(--rt-tile-border);
      border-radius: 10px;
    }
    /* the When idle dialog: its settings while Go idle after is Never */
    /* a short window: the When idle dialog stops 16 px above the bottom and
       scrolls; Done stays in view at its foot */
    .idle-settings {
      box-sizing: border-box;
      max-height: calc(100% - 96px); /* (80 above, 16 below) */
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    .idle-settings .head {
      display: flex;
      align-items: center;
    }
    .idle-settings .head .menu-title {
      flex: 1;
    }
    /* MIRRORED: ui.ts dialogStyles .x - the other dialogs' X */
    .idle-settings .x {
      border: none;
      background: none;
      color: inherit;
      padding: 4px;
      --mdc-icon-size: 26px;
    }
    .idle-settings > .actions {
      position: sticky;
      bottom: -16px; /* (over the dialog's bottom padding) */
      margin: 0 -16px -16px;
      padding: 12px 16px 16px;
      background: var(--rt-dialog);
      border-top: 1px solid var(--rt-tile-border);
    }
    .idle-settings input[type="range"] {
      accent-color: var(--rt-accent);
    }
    .idle-rest.off,
    .idle-clock-group.off,
    .idle-settings .setting.off {
      opacity: 0.45;
    }
    /* (dimmed once: a dimmed row inside a dimmed group) */
    .idle-rest.off .off,
    .idle-clock-group.off .off {
      opacity: 1;
    }
    /* the When idle dialog's groups: When, Show, Clock, Screen, For the whole home */
    .idle-group {
      margin: 14px 0 2px;
      font-size: 0.8rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--rt-text-secondary);
    }
    .idle-settings .segmented {
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    /* (Show: the group's heading names it - its choices from the left) */
    .idle-show .label {
      display: none;
    }
    .idle-show .segmented {
      justify-content: flex-start;
    }
    .idle-settings .segmented button {
      min-height: 40px;
      font: inherit;
      color: var(--rt-text);
    }
    .idle-settings .segmented button.on {
      color: var(--rt-on-accent);
    }
    .show-now {
      min-height: 40px;
      padding: 6px 16px;
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
    }
    .idle-cals {
      align-items: flex-start;
    }
    /* Weather and calendars: what Home weather is for, or (no weather) why to add one */
    .home-weather-note {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
      margin: 2px 0 6px;
      font-size: 0.9rem;
      color: var(--rt-text-secondary);
    }
    .add-weather {
      min-height: 40px;
      padding: 6px 16px;
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      cursor: pointer;
    }
    .cal-picks {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 6px;
      max-width: 60%;
      /* many calendars: the list scrolls by itself (about 6 in view) - in
         its own box, so it's clear a swipe on it scrolls the list. (No
         overscroll containment: a list too short to scroll - or scrolled to
         its end - passes the scroll on to the dialog) */
      max-height: 260px;
      overflow-y: auto;
      box-sizing: border-box;
      padding: 4px 12px;
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
    }
    .cal-pick {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 36px;
    }
    .cal-pick input {
      width: 20px;
      height: 20px;
      accent-color: var(--rt-accent);
    }
    .cal-none {
      color: var(--rt-text-secondary);
    }
    .cal-pick .cal-dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      flex: none;
    }
    /* the room under Screen off when the following room lights are off: an arrow from that line into it */
    .idle-sub {
      gap: 4px;
    }
    .idle-arrow {
      --mdc-icon-size: 24px;
      color: var(--rt-text-secondary);
      transform: translateY(-7px);
    }
    .idle-rest.off .idle-sub.off {
      opacity: 1;
    }
    .actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
      flex-wrap: wrap;
    }
    /* a confirm's options, one per line (Auto configure) */
    .choices {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 12px;
    }
    .actions button,
    .choices button {
      border-radius: 10px;
      padding: 8px 14px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
    }
    .actions .primary {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    .picker {
      position: absolute;
      z-index: 5;
      top: 60px;
      left: 16px;
      right: 16px;
      max-width: 900px;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 8px;
      padding: 12px;
      border-radius: 16px;
      background: var(--rt-dialog);
      border: 1px solid var(--rt-tile-border);
      /* many areas / a small screen: it stops at the bottom and scrolls */
      max-height: calc(100% - 76px);
      overflow-y: auto;
      overscroll-behavior: contain;
      box-sizing: border-box;
    }
    .pick {
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      border-radius: 12px;
      padding: 14px 8px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pick.map {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      --mdc-icon-size: 20px;
    }
    .pick.selected {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    .tools {
      display: flex;
      gap: 6px;
      flex: none;
      margin-left: auto;
    }
    /* the time: the room between the left and right buttons, centred in it */
    .bar-clock {
      flex: 1 1 0;
      min-width: 0;
      overflow: hidden;
      display: flex;
      justify-content: center;
      font-size: 1.25rem;
      font-variant-numeric: tabular-nums;
      color: var(--rt-text);
    }
    .bar-clock span {
      white-space: nowrap;
      flex: none;
    }
    .lights,
    .layout {
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      border-radius: 8px;
      min-width: 40px;
      height: 36px;
    }
    .lights.on {
      color: var(--rt-light);
    }
    /* a theme's own top-bar picture: one box for every button - the
       builders fit each into it (assets/theme_format.py BAR_BOX_WEB, at 2x)
       MIRRORED: assets/theme_format.py BAR_BOX_WEB - a change here must be made there too. */
    .lights .bar-art,
    .layout .bar-art {
      display: block;
      width: 24px;
      height: 20px;
    }
    /* its own grid picture can't be lit like the icon: on 6x3 its border is */
    .head-btn.on.art {
      border-color: var(--rt-light);
    }
    /* landscape + "full screen": cover HA's sidebar and header */
    :host([data-cover]) {
      position: fixed;
      inset: 0;
      height: auto; /* (the whole screen: inset) */
      z-index: 10;
    }
    .grid-wrap {
      flex: 1;
      min-height: 0;
      overflow: auto;
      scrollbar-width: none;
      overscroll-behavior: contain;
    }
    .grid-wrap::-webkit-scrollbar {
      display: none;
    }
    /* a dialog / menu open over the tiles: they stay where they are */
    .grid-wrap.locked {
      overflow: hidden;
      touch-action: none;
    }
    .grid-wrap.portrait {
      /* panning both ways, always coming to rest on whole tiles */
      scroll-snap-type: both proximity;
      scroll-padding: ${GAP}px ${PAD}px;
    }
    .grid-wrap.portrait .grid {
      /* narrower than the screen (a large tablet): in the middle */
      margin-inline: auto;
    }
    .grid-wrap.portrait .cell {
      scroll-snap-align: start;
    }
    .cell {
      position: relative;
      min-width: 0;
    }
    .cell.editing .tile {
      border-style: dashed;
      border-color: var(--rt-light);
    }
    .cell.picked .tile {
      border-color: var(--rt-accent);
      border-width: 3px;
      opacity: 0.8;
    }
    .edit-overlay {
      position: absolute;
      inset: 0;
      z-index: 3;
      /* its own layer, above the tiles' animation layers (Safari) */
      transform: translateZ(0);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      --mdc-icon-size: 40px;
      color: var(--rt-light);
      user-select: none;
      -webkit-touch-callout: none;
    }
    .outdated {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 8px 16px;
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      font-weight: 700;
    }
    .outdated button {
      border: 1px solid var(--rt-text);
      background: none;
      border-radius: 8px;
      padding: 4px 12px;
    }
    /* tile edit mode's instruction line */
    .menu .setting.off {
      opacity: 0.45;
    }
    .move-hint {
      /* over the board, not above it: the tiles don't move when it shows */
      position: fixed;
      left: calc(var(--rt-left, 0px) + var(--rt-width, 100vw) / 2); /* this page's middle */
      bottom: calc(16px + env(safe-area-inset-bottom, 0px)); /* (above a phone's home bar) */
      transform: translateX(-50%);
      z-index: 4;
      max-width: calc(100% - 32px);
      box-shadow: 0 8px 30px var(--rt-page);
      padding: 8px 12px;
      border-radius: 10px;
      text-align: center;
      font-size: 0.95rem;
      background: var(--rt-dialog);
      border: 1px dashed var(--rt-light);
      color: var(--rt-text);
    }
    /* marker editing's tools + the line under them (the map editor's look) */
    .modes {
      display: flex;
      gap: 2px;
      padding: 2px;
      border-radius: 12px;
      background: var(--rt-button);
    }
    .mode {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 34px;
      border-radius: 10px;
      border: none;
      background: none;
      --mdc-icon-size: 22px;
    }
    .mode.on {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
    }
    .nudges {
      display: inline-flex;
      gap: 4px;
    }
    /* (.nudges .nudge: over the tiles' .icon rule - the buttons are
       "icon" buttons too, never placed like a tile's icon) */
    .nudges .nudge {
      position: static;
      touch-action: none;
      width: 40px;
      height: 36px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 8px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      color: var(--rt-text);
      --mdc-icon-size: 20px;
    }
    .context .stack {
      /* one line: many items scroll sideways, the label stays */
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1 1 0;
      min-width: 0;
    }
    .context .stack-items {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      overscroll-behavior-x: contain; /* a swipe past its end: not the browser's swipe-back */
      min-width: 0;
      padding-bottom: 2px;
      scrollbar-width: thin;
    }
    .context .stack-items .pill {
      flex: none;
      white-space: nowrap;
    }
    .context .stack-label {
      color: var(--rt-text-secondary);
      font-size: 0.9rem;
    }
    .context .stack .pill.on {
      border-color: var(--rt-accent);
      color: var(--rt-accent);
    }
    .context.ask {
      color: var(--rt-light);
      --mdc-icon-size: 18px;
    }
    .context.ask .hint {
      color: var(--rt-text);
    }
    .context[hidden] {
      display: none;
    }
    .context {
      flex: none;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      min-height: 32px;
      padding: 0 16px 6px;
    }
    .context .hint {
      flex: 1 1 200px;
    }
    .tool-name {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 700;
      white-space: nowrap;
      --mdc-icon-size: 20px;
    }
    .tool-name ha-icon {
      color: var(--rt-accent);
    }
    .area-at {
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 10px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-panel-dark);
      white-space: nowrap;
    }
    .grid-wrap.landscape {
      /* a board too big for the screen (a phone held sideways): scrolling, resting on whole tiles */
      scroll-snap-type: both proximity;
      scroll-padding: ${GAP}px ${PAD}px;
    }
    .grid-wrap.landscape .grid {
      /* in the middle; one wider than the screen starts at its left edge */
      margin-inline: auto;
    }
    .grid-wrap.landscape .cell {
      scroll-snap-align: start;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(var(--cols), var(--tile-w));
      gap: ${GAP}px;
      padding: 4px ${PAD}px ${PAD}px;
      width: max-content;
      height: max-content;
    }
    .mapscreen {
      position: absolute;
      inset: 0;
      z-index: 5;
      display: flex;
      flex-direction: column;
      background: var(--rt-page);
      /* the map pans itself; a drag anywhere here (also on a dialog over
         it, e.g. Help) must not scroll the page behind - which looks like
         the map moving. Scrolling lists inside dialogs still scroll. */
      touch-action: none;
      overscroll-behavior: none;
    }
    .mapscreen rt-map {
      flex: 1;
      min-height: 0;
    }
    .area-name.static {
      cursor: default;
      gap: 10px;
    }
    .layout.gear {
      position: relative;
    }
    .gear-dot {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--rt-light);
      pointer-events: none;
    }
    .layout.labelled {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px;
      font-size: 0.9rem;
      white-space: nowrap;
    }
    /* the map screen's title: one line of text (an editor's name first, the
       map's / room's lighter) - never squeezed into the buttons beside it */
    .map-title {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 1.6rem;
      font-weight: 700;
      padding: 4px;
    }
    .map-title.area-name {
      /* the button version (the map view): the area name's look, one line */
      color: var(--rt-text);
      cursor: pointer;
    }
    .pick-head {
      grid-column: 1 / -1;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--rt-text-secondary);
      padding: 4px 4px 0;
    }
    .pick-map {
      display: block;
      font-size: 0.75rem;
      color: var(--rt-text-secondary);
    }
    /* the Photo Editor (room photos) */
    .add-photo input {
      display: none;
    }
    label.add-photo {
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .photo-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      padding: 24px;
      text-align: center;
      color: var(--rt-text-secondary);
      --mdc-icon-size: 48px;
    }
    .photo-empty .pill {
      --mdc-icon-size: 20px;
    }
    .photo-adds {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 10px;
    }
    /* a photo: shown in the panels' shape (photos.ts PHOTO_ASPECT) - bars
       around it in a window of another shape; a phone upright: the whole
       screen (rt-map moves along the photo) */
    .photo-stage {
      flex: 1;
      min-height: 0;
      position: relative;
      container-type: size;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--rt-map-bg);
    }
    .photo-frame {
      position: relative;
      width: 100%;
      height: 100%;
    }
    @container (orientation: landscape) {
      .photo-frame {
        width: min(100cqw, calc(100cqh * 1024 / 552));
        height: min(100cqh, calc(100cqw * 552 / 1024));
      }
    }
    .photo-frame rt-map {
      position: absolute;
      inset: 0;
    }
    .photo-arrow {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      z-index: 1;
      width: 56px;
      height: 56px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-dialog); /* (a WebView before 111: solid) */
      background: color-mix(in srgb, var(--rt-dialog) 80%, transparent);
      color: var(--rt-text);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      --mdc-icon-size: 36px;
    }
    .photo-art {
      width: 36px;
      height: 36px;
    }
    .photo-arrow.prev {
      left: 12px;
    }
    .photo-arrow.next {
      right: 12px;
    }
    .pick.photo {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 6px;
    }
    .pick.photo span {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pick.photo rt-photo-img {
      display: block;
      width: 100%;
    }
    .map-title .of-mode {
      font-weight: 400;
      color: var(--rt-text-secondary);
    }
    .layout.back {
      flex: none;
    }
    .navslot {
      position: relative;
      overflow: hidden; /* the hidden measuring copies stay inside */
      display: flex;
      align-items: center;
      gap: 8px 12px;
      min-width: 0;
    }
    .navslot.row {
      flex: none;
      padding: 0 16px 8px;
    }
    .navslot.in-bar {
      /* the top bar's middle: whatever the title and the buttons leave */
      flex: 1 1 0;
      justify-content: center;
    }
    .wide .map-title {
      flex: 0 1 auto;
      max-width: 40%;
    }
    .navmeasure {
      /* natural widths: never squeezed to the slot (max-content, no shrink) */
      position: absolute;
      left: 0;
      top: 0;
      width: max-content;
      visibility: hidden;
      pointer-events: none;
      display: flex;
      gap: 12px;
      white-space: nowrap;
    }
    .navmeasure .navgroup {
      flex: none;
      overflow: visible;
      max-width: none;
    }
    .navgroup.collapsed {
      cursor: pointer;
    }
    .navgroup .floor {
      white-space: nowrap;
    }
    .floor.menu {
      display: flex;
      align-items: center;
      gap: 2px;
      --mdc-icon-size: 18px;
    }
    .navlist {
      position: absolute;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 6px;
      min-width: 160px;
      max-width: 220px;
      max-height: 60%;
      overflow-y: auto;
      padding: 8px;
      border: 1px solid var(--rt-tile-border);
      border-radius: 14px;
      background: var(--rt-panel-dark);
      box-shadow: 0 8px 30px var(--rt-page);
    }
    .navlist .floor {
      text-align: left;
    }
    .navgroup {
      /* the framed-group look (ui.ts groupStyles), laid out in a line */
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      max-width: 100%;
      overflow-x: auto;
      overscroll-behavior-x: contain; /* a swipe past its end: not the browser's swipe-back */
      scrollbar-width: none;
      padding: 4px 6px 4px 10px;
      border: 1px solid var(--rt-tile-border);
      border-radius: 14px;
      background: var(--rt-panel-dark);
    }
    .navlabel {
      flex: none;
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 500;
      padding-right: 8px;
      margin-right: 2px;
      border-right: 1px solid var(--rt-tile-border);
      --mdc-icon-size: 20px;
    }
    .navlabel ha-icon {
      color: var(--rt-accent);
    }
    .floor {
      flex: none;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      border-radius: 16px;
      padding: 6px 12px;
    }
    .floor.on {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    .editbar {
      flex: none;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 16px 6px;
      flex-wrap: wrap;
    }
    .viewchoice {
      display: inline-flex;
      flex: none;
      align-items: center;
      gap: 4px;
      font-size: 0.85rem;
      color: var(--rt-text-secondary);
    }
    /* its own width (the bar's 50% cap is for the layer list) */
    .editbar .viewchoice .zoomin {
      width: 4.5em;
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      padding: 6px 6px;
    }
    .editbar .viewchoice select {
      max-width: none;
      flex: none;
    }
    .editbar select {
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      padding: 6px 8px;
      max-width: 50%;
    }
    .editbar .grow {
      flex: 1;
    }
    .pill {
      border-radius: 10px;
      padding: 7px 12px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
    }
    .pill.primary {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    button:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .sheet {
      position: absolute;
      z-index: 9;
      left: 50%;
      bottom: calc(16px + env(safe-area-inset-bottom, 0px));
      transform: translate(calc(-50% + var(--sheet-dx, 0px)), var(--sheet-dy, 0px));
      width: min(380px, calc(100% - 24px));
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px 14px;
      border-radius: 16px;
      background: var(--rt-dialog);
      border: 1px solid var(--rt-tile-border);
      box-sizing: border-box;
    }
    .sheet-foot .pill.on {
      border-color: var(--rt-accent);
      color: var(--rt-accent);
    }
    .sheet-foot {
      display: flex;
      gap: 8px;
      justify-content: space-between;
      margin-top: 4px;
    }
    .sheet-head {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      cursor: grab;
      touch-action: none;
    }
    .grip {
      --mdc-icon-size: 20px;
      color: var(--rt-text-secondary);
      margin: 1px 0 0 -4px;
      flex: none;
    }
    .sheet-head > div {
      flex: 1;
      min-width: 0;
    }
    .sheet-title {
      font-weight: 700;
    }
    .sheet select {
      font: inherit;
      color: var(--rt-text);
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      border-radius: 8px;
      padding: 6px 8px;
    }
    .danger {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px;
      border-radius: 10px;
      border: 1px solid var(--rt-heat-strong);
      background: none;
      color: var(--rt-heat-strong);
      --mdc-icon-size: 18px;
    }
    .popup {
      position: absolute;
      z-index: 9;
      display: flex;
      gap: var(--pg);
      padding: var(--pg);
      border-radius: 14px;
      background: var(--rt-dialog);
      border: 1px solid var(--rt-tile-border);
      box-shadow: 0 8px 30px var(--rt-page);
      overflow-x: auto;
      /* a swipe past either end stays here: never the page's scroll or the
         browser's swipe-back (which left the map and closed this) */
      overscroll-behavior: contain;
      scrollbar-width: none;
      box-sizing: border-box;
    }
    .popup::-webkit-scrollbar {
      display: none;
    }
    .popup.scrolls {
      scroll-snap-type: x mandatory;
      scroll-padding: var(--pg);
    }
    .popup-item {
      position: relative;
      flex: none;
      width: var(--pw);
      scroll-snap-align: start;
    }
    .popup-item .tile {
      width: 100%;
    }
    .popup-more {
      flex: none;
      align-self: center;
      padding: 10px 14px;
      border-radius: 12px;
      border: 1px dashed var(--rt-tile-border);
      color: var(--rt-text-secondary);
      font-size: 0.9rem;
      white-space: nowrap;
      scroll-snap-align: end;
    }
    .popup-tag {
      position: absolute;
      top: 4px;
      right: 6px;
      font-size: 0.7rem;
      padding: 1px 6px;
      border-radius: 8px;
      background: var(--rt-button);
      color: var(--rt-text-secondary);
      pointer-events: none;
    }
    /* portrait: which part of the area is on screen - floating at the bottom */
    .where {
      position: absolute;
      left: 50%;
      bottom: calc(14px + env(safe-area-inset-bottom, 0px)); /* (above a phone's home bar) */
      transform: translateX(-50%);
      z-index: 2;
      padding: 6px 8px;
      border-radius: 10px;
      background: var(--rt-dialog);
      opacity: 0.85;
      pointer-events: none;
      display: grid;
      grid-template-columns: repeat(var(--cols), 7px);
      gap: 3px;
      flex: none;
    }
    .where span {
      width: 7px;
      height: 9px;
      border-radius: 2px;
      background: var(--rt-button);
    }
    .where span.seen {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
    }
    /* A tile is the panel's 198 x 254 design (tile.yaml), scaled to its
       width: --u = one design pixel. */
    .tile {
      position: relative;
      aspect-ratio: 198 / 254;
      container-type: inline-size;
      border-radius: 8px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-tile);
      min-width: 0;
      overflow: hidden;
      cursor: pointer;
    }
    .tile > * {
      --u: calc(100cqw / 198);
    }
    .tile.blank {
      background: transparent;
      border-color: transparent;
      cursor: default;
    }
    /* (dimmed - but not the word that says why) */
    .tile.unavailable > :not(.gone) {
      opacity: 0.45;
    }
    .gone {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      max-width: calc(100% - 16px);
      box-sizing: border-box;
      padding: calc(5 * var(--u)) calc(12 * var(--u));
      border-radius: 999px;
      background: var(--rt-dialog);
      border: 1px solid var(--rt-tile-border);
      color: var(--rt-text);
      font-size: calc(17 * var(--u));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
    }
    .tile.disabled {
      cursor: default;
      color: var(--rt-text-secondary);
    }
    /* switching / offline: the controls dimmed, no roller - the reading and
       the full status across the tile */
    .tile.busy .name,
    .tile.busy .sw,
    .tile.busy .heater,
    .tile.busy .icon {
      opacity: 0.45;
    }
    .tile.busy .thermo-temp,
    .tile.busy .thermo-status {
      left: calc(12 * var(--u));
      right: calc(12 * var(--u));
      width: auto;
    }
    .name {
      position: absolute;
      top: calc(12 * var(--u));
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      font-size: calc(22 * var(--u));
      line-height: calc(26 * var(--u));
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--rt-text);
    }
    .sw {
      position: absolute;
      top: calc(58 * var(--u));
      left: 50%;
      transform: translateX(-50%);
    }
    .roller {
      position: absolute;
      top: calc(114 * var(--u));
      left: calc(50% + (var(--x) - var(--rw) / 2) * var(--u));
      width: calc(var(--rw) * var(--u));
    }
    .prefix {
      position: absolute;
      top: calc(162 * var(--u));
      right: calc(50% - (var(--x) - var(--rw) / 2 - 6) * var(--u));
      transform: translateY(-50%);
      font-size: calc(16 * var(--u));
      font-weight: 300;
      color: var(--rt-roller-color);
      white-space: nowrap;
    }
    .swatch {
      position: absolute;
      top: calc(128 * var(--u));
      left: calc(50% + (var(--x) - 30) * var(--u));
      width: calc(60 * var(--u));
      height: calc(60 * var(--u));
      padding: 0;
      border: none;
      border-radius: 50%;
      background: var(--sw);
    }
    .swatch.off {
      opacity: 0.45;
    }
    .swatch img {
      width: 100%;
      height: 100%;
      display: block;
    }
    .icon {
      position: absolute;
      left: calc(5 * var(--u));
      bottom: calc(10 * var(--u));
      width: calc(60 * var(--u));
      height: calc(60 * var(--u));
    }
    /* pool / spa heater button: bottom right, under the roller */
    .heater {
      position: absolute;
      right: calc(14 * var(--u));
      bottom: calc(10 * var(--u));
      width: calc(44 * var(--u));
      height: calc(44 * var(--u));
      padding: 0;
      border-radius: 50%;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      color: var(--rt-text-secondary);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      --mdc-icon-size: calc(28 * var(--u));
    }
    /* the rollers' strong red / blue (user, 2026-11-12: the soft ones read grayish) */
    .heater.heat {
      color: var(--rt-heat-strong);
      border-color: var(--rt-heat-strong);
    }
    .heater.cool {
      color: var(--rt-cool-strong);
      border-color: var(--rt-cool-strong);
    }
    /* a tap still on its way: the small stopwatch over the tile's middle (as
       the panels' "a change on its way"); never takes the tile's taps */
    .tile-wait {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      width: calc(40 * var(--u));
      color: var(--rt-accent);
      pointer-events: none;
    }
    .heater-wait {
      width: calc(26 * var(--u));
    }
    /* asked for, not there yet: a stopwatch (the panels' look), ring in the asked colour */
    .heater.waiting {
      color: var(--rt-accent);
    }
    .heater:disabled {
      opacity: 0.45;
      cursor: default;
    }
    /* scene / script: one big play button in the middle */
    .run {
      position: absolute;
      left: 50%;
      top: calc(128 * var(--u));
      transform: translate(-50%, -50%);
      width: calc(96 * var(--u));
      height: calc(96 * var(--u));
      padding: 0;
      border-radius: 50%;
      border: calc(4 * var(--u)) solid var(--run);
      background: var(--rt-button);
      color: var(--run);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 0.15s, color 0.15s;
      --mdc-icon-size: calc(52 * var(--u));
    }
    .kind-scene .run {
      --run: var(--rt-scene);
    }
    .kind-script .run {
      --run: var(--rt-script);
    }
    .run.lit {
      background: var(--run);
      color: var(--rt-on-accent);
    }
    .run:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .band {
      position: absolute;
      top: calc(162 * var(--u));
      left: calc(50% + (var(--x) - var(--rw) / 2) * var(--u));
      width: calc(var(--rw) * var(--u));
      display: flex;
      justify-content: space-between;
      font-size: calc(16 * var(--u));
      color: var(--rt-text-secondary);
      pointer-events: none;
    }
    /* MIRRORED: firmware board_calendar (build_calendar_: its places) */
    .cal-day {
      position: absolute;
      left: calc(8 * var(--u));
      top: calc(44 * var(--u));
      width: calc(52 * var(--u));
      text-align: center;
      font-size: calc(44 * var(--u));
      line-height: calc(52 * var(--u));
      font-weight: 700;
      color: var(--rt-text);
    }
    .cal-wd,
    .cal-mon {
      position: absolute;
      left: calc(64 * var(--u));
      width: calc(88 * var(--u));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: calc(16 * var(--u));
      line-height: calc(20 * var(--u));
    }
    .cal-wd {
      top: calc(50 * var(--u));
      color: var(--rt-text);
    }
    .cal-mon {
      top: calc(72 * var(--u));
      color: var(--rt-text-secondary);
    }
    .cal-moon {
      position: absolute;
      left: calc(156 * var(--u));
      top: calc(50 * var(--u));
      width: calc(32 * var(--u));
      height: calc(32 * var(--u));
    }
    .cal-hol,
    .cal-ev,
    .cal-when {
      position: absolute;
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: calc(16 * var(--u));
      line-height: calc(20 * var(--u));
    }
    .cal-hol {
      top: calc(102 * var(--u));
      text-align: center;
      color: var(--rt-accent);
    }
    .cal-hol.small {
      font-size: calc(12 * var(--u));
    }
    .cal-ev {
      top: calc((128 - var(--up)) * var(--u));
      color: var(--rt-text);
    }
    .cal-ev.none {
      text-align: center;
      color: var(--rt-text-secondary);
    }
    .cal-dot {
      display: inline-block;
      width: calc(10 * var(--u));
      height: calc(10 * var(--u));
      border-radius: 50%;
      margin-right: calc(6 * var(--u));
      vertical-align: calc(1 * var(--u));
    }
    /* today's other events: a row each from under the first one's time */
    .cal-x {
      position: absolute;
      top: calc((174 + var(--i) * 22 - var(--up)) * var(--u));
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: calc(16 * var(--u));
      line-height: calc(20 * var(--u));
      color: var(--rt-text);
    }
    .cal-x .t {
      color: var(--rt-text-secondary);
      margin-right: calc(6 * var(--u));
    }
    .cal-x.more {
      left: calc(24 * var(--u));
      color: var(--rt-text-secondary);
    }
    .cal-when {
      top: calc((150 - var(--up)) * var(--u));
      left: calc(24 * var(--u));
      color: var(--rt-text-secondary);
    }
    .cal-row {
      position: absolute;
      left: calc(4 * var(--u));
      right: calc(4 * var(--u));
      display: flex;
      justify-content: center;
      align-items: center;
      gap: calc(2 * var(--u));
      white-space: nowrap;
      font-size: calc(16 * var(--u));
      color: var(--rt-text-secondary);
    }
    .cal-row img {
      width: calc(28 * var(--u));
      height: calc(28 * var(--u));
    }
    .cal-sun span:first-of-type {
      margin-right: calc(10 * var(--u));
    }
    .cal-tide {
      top: calc(180 * var(--u));
    }
    .cal-sun {
      top: calc(214 * var(--u));
    }
    /* MIRRORED: firmware board_music (build_music_: its places) */
    .mus-text {
      position: absolute;
      top: calc(60 * var(--u));
      left: calc(12 * var(--u));
      right: calc(12 * var(--u));
    }
    .mus-none {
      position: absolute;
      top: calc(74 * var(--u));
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      text-align: center;
      font-size: calc(19 * var(--u));
      line-height: calc(24 * var(--u));
      color: var(--rt-text-secondary);
    }
    .mus {
      position: absolute;
      right: calc(8 * var(--u));
      bottom: calc(18 * var(--u));
      width: calc(52 * var(--u));
      height: calc(52 * var(--u));
      padding: 0;
      border: none;
      border-radius: 50%;
      background: var(--rt-button);
      color: var(--rt-text);
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      --mdc-icon-size: calc(30 * var(--u));
    }
    .mus.main {
      right: calc(67 * var(--u));
      bottom: calc(10 * var(--u));
      width: calc(68 * var(--u));
      height: calc(68 * var(--u));
      border: calc(3 * var(--u)) solid var(--rt-music);
      color: var(--rt-music);
      --mdc-icon-size: calc(40 * var(--u));
    }
    .on .mus.main {
      background: var(--rt-music);
      color: var(--rt-on-music);
    }
    .mus:disabled {
      opacity: 0.4;
      cursor: default;
    }
    /* MIRRORED: firmware board_weather (build_weather_: its places) */
    .wx-icon {
      position: absolute;
      left: calc(10 * var(--u));
      top: calc(56 * var(--u));
      width: calc(80 * var(--u));
      height: calc(80 * var(--u));
    }
    .wx-temp {
      position: absolute;
      top: calc(70 * var(--u));
      left: calc(96 * var(--u));
      right: calc(8 * var(--u));
      text-align: center;
      font-size: calc(44 * var(--u));
      font-weight: 700;
      color: var(--rt-text);
    }
    .wx-cond,
    .wx-hl {
      position: absolute;
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      text-align: center;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: calc(16 * var(--u));
      line-height: calc(20 * var(--u));
    }
    .wx-cond {
      top: calc(150 * var(--u));
      color: var(--rt-text);
    }
    .wx-hl {
      top: calc(180 * var(--u));
      color: var(--rt-text-secondary);
    }
    .thermo-temp {
      position: absolute;
      top: calc(98 * var(--u));
      left: calc(12 * var(--u));
      width: calc(92 * var(--u));
      text-align: center;
      font-size: calc(44 * var(--u));
      font-weight: 700;
      color: var(--rt-text);
    }
    .thermo-temp.heat {
      color: var(--rt-heat-strong);
    }
    .thermo-temp.cool {
      color: var(--rt-cool-strong);
    }
    .thermo-temp.stale {
      opacity: 0.45;
    }
    .thermo-status {
      position: absolute;
      top: calc(152 * var(--u));
      left: calc(12 * var(--u));
      width: calc(92 * var(--u));
      text-align: center;
      font-size: calc(16 * var(--u));
      line-height: calc(20 * var(--u));
      color: var(--rt-text-secondary);
      white-space: pre-line; /* (the time left: a line of its own) */
    }
    .thermo-temp.timed {
      top: calc(84 * var(--u));
    }
    .thermo-status.timed {
      top: calc(134 * var(--u));
    }
    .thermo-status::first-letter {
      text-transform: uppercase;
    }
    .arrange {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 2px 0 4px;
      --mdc-icon-size: 18px;
    }
    .arrange-note {
      flex-basis: 100%;
      font-size: 12px;
      color: var(--rt-text-secondary);
    }
    .arrange-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      color: var(--rt-text);
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 0.85rem;
    }
    /* vacuum tile: its own wording (no Title Case); "needs you" amber, a fault red */
    .state-center[class*="vac-"] {
      text-transform: none;
    }
    .state-center.vac-attention {
      color: var(--rt-vac-attention);
    }
    .state-center.vac-error {
      color: var(--rt-vac-error);
    }
    .state-center.vac-cleaning,
    .state-center.vac-returning {
      color: var(--rt-text);
    }
    /* a vacuum with a room queue: its map (the queue on it), the status
       beside the icon */
    .tile-photo-box {
      position: absolute;
      top: calc(44 * var(--u));
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      bottom: calc(8 * var(--u));
      aspect-ratio: auto;
    }
    .tile-map-box {
      position: absolute;
      top: calc(44 * var(--u));
      left: calc(8 * var(--u));
      right: calc(8 * var(--u));
      height: calc(138 * var(--u));
    }
    .vac-note {
      position: absolute;
      top: calc(138 * var(--u));
      left: calc(10 * var(--u));
      right: calc(10 * var(--u));
      display: flex;
      gap: calc(4 * var(--u));
      align-items: flex-start;
      justify-content: center;
      text-align: left;
      font-size: calc(13 * var(--u));
      line-height: calc(16 * var(--u));
      color: var(--rt-light);
      --mdc-icon-size: calc(16 * var(--u));
    }
    .vac-line {
      position: absolute;
      left: calc(70 * var(--u));
      right: calc(8 * var(--u));
      bottom: calc(14 * var(--u));
      height: calc(44 * var(--u));
      display: flex;
      align-items: center;
      font-size: calc(15 * var(--u));
      line-height: calc(19 * var(--u));
      color: var(--rt-text-secondary);
      overflow: hidden;
    }
    .queuebar .qauto {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.85rem;
      color: var(--rt-text-secondary);
      margin-left: 6px;
    }
    .sync-wait {
      position: fixed;
      left: 50%;
      bottom: 16px;
      transform: translateX(-50%);
      z-index: 90;
      display: flex;
      padding: 8px;
      border-radius: 50%;
      background: var(--rt-dialog);
      box-shadow: 0 2px 8px var(--rt-page);
      pointer-events: none;
    }
    .sync-wait .rt-stopwatch {
      width: 28px;
    }
    .qwait {
      display: inline-flex;
      width: 18px;
      margin-right: 6px;
      vertical-align: middle;
    }
    .qwait .rt-stopwatch {
      width: 100%;
    }
    .queuebar .qstatus {
      font-size: 0.95rem;
      color: var(--rt-text-secondary);
      margin-right: 6px;
    }
    /* the status in the queue's colours (the panels') */
    .vac-cleaning.vac-line,
    .qstatus.vac-cleaning {
      color: var(--rt-vac-cleaning);
    }
    .vac-paused.vac-line,
    .qstatus.vac-paused {
      color: var(--rt-vac-paused);
    }
    .vac-attention.vac-line,
    .qstatus.vac-attention {
      color: var(--rt-vac-attention);
    }
    .vac-error.vac-line,
    .qstatus.vac-error {
      color: var(--rt-vac-error);
    }
    .queue-line .qchips {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      overscroll-behavior-x: contain; /* a swipe past its end: not the browser's swipe-back */
      min-width: 0;
      flex: 0 1 auto;
      scrollbar-width: thin;
    }
    .qchip {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 4px 3px 10px;
      border-radius: 999px;
      background: var(--rt-button);
      border: 1px solid var(--rt-tile-border);
      font-size: 0.9rem;
      white-space: nowrap;
      --mdc-icon-size: 16px;
    }
    .qchip.current {
      border-color: var(--q);
      color: var(--q);
      padding-right: 10px;
    }
    .qarea {
      flex: none;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid var(--rt-tile-border);
      background: var(--rt-button);
      color: var(--rt-text);
      font-size: 0.9rem;
      white-space: nowrap;
      cursor: pointer;
      --mdc-icon-size: 16px;
    }
    /* the queue's estimates: a room's time on its chip, the whole queue's after them */
    .qtime {
      margin-left: 6px;
      color: var(--rt-text-secondary);
      font-variant-numeric: tabular-nums;
    }
    .qtotal {
      color: var(--rt-text-secondary);
      white-space: nowrap;
      align-self: center;
    }
    /* the queue's colours (vacqueue.ts ROOM_STATES - the panels' key) */
    .queued {
      --q: var(--rt-vac-queued);
    }
    .starting {
      --q: var(--rt-vac-starting);
    }
    .cleaning {
      --q: var(--rt-vac-cleaning);
    }
    .paused {
      --q: var(--rt-vac-paused);
    }
    .attention {
      --q: var(--rt-vac-attention);
    }
    .error {
      --q: var(--rt-vac-error);
    }
    .qmode.on {
      background: var(--rt-accent);
      color: var(--rt-on-accent);
      border-color: var(--rt-accent);
    }
    .qmop {
      color: var(--rt-vac-queued);
    }
    .qarea.queued {
      background: var(--q);
      border-color: var(--q);
    }
    .qarea.current {
      border-color: var(--q);
      color: var(--q);
    }
    .qlegend {
      position: absolute;
      left: 8px;
      bottom: calc(8px + env(safe-area-inset-bottom, 0px));
      display: flex;
      flex-wrap: wrap;
      gap: 4px 10px;
      max-width: calc(100% - 16px);
      padding: 4px 10px;
      border-radius: 10px;
      background: var(--rt-dialog);
      font-size: 0.75rem;
      color: var(--rt-text-secondary);
      pointer-events: none;
    }
    .qlegend span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .qlegend i {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      background: var(--q);
    }
    .queue-areas .qchips,
    .queue-mode .qchips {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      overscroll-behavior-x: contain; /* a swipe past its end: not the browser's swipe-back */
      min-width: 0;
      flex: 1 1 0;
      scrollbar-width: thin;
    }
    .qmini {
      border: none;
      background: none;
      color: var(--rt-text-secondary);
      padding: 2px;
      cursor: pointer;
      display: inline-flex;
    }
    .state-center {
      position: absolute;
      top: calc(110 * var(--u));
      left: 0;
      right: 0;
      text-align: center;
      font-size: calc(16 * var(--u));
      color: var(--rt-text-secondary);
      text-transform: capitalize;
    }
    /* (the units inside: applianceStyles in appliance, sized with the tile) */
    .appliance-body {
      position: absolute;
      top: calc(50 * var(--u));
      left: calc(12 * var(--u));
      right: calc(12 * var(--u));
      bottom: calc(4 * var(--u));
    }
    .map-art {
      top: calc(98 * var(--u));
      width: calc(76 * var(--u));
      height: calc(58 * var(--u));
    }
    .run-art {
      width: calc(60 * var(--u));
      height: calc(60 * var(--u));
    }
    .map-icon {
      position: absolute;
      top: calc(90 * var(--u));
      left: 50%;
      transform: translateX(-50%);
      --mdc-icon-size: calc(80 * var(--u));
      color: var(--rt-accent);
    }
    /* Compact tiles: a tile drawn small on THIS screen (its real width - a
       phone's 6x3, a phone held sideways) reads like the panels' small
       tiles: its words a step larger for its size, the roller's word beside
       it left out (the icon says what it is), the thermostat's band too.
       Two steps: small, and very small. (Last in the styles: it overrides
       the tiles' own rules.) */
    @container (max-width: 140px) {
      .name {
        top: calc(10 * var(--u));
        left: calc(5 * var(--u));
        right: calc(5 * var(--u));
        font-size: calc(26 * var(--u));
        line-height: calc(30 * var(--u));
      }
      .prefix,
      .band {
        display: none;
      }
      .thermo-temp,
      .thermo-status {
        left: calc(8 * var(--u)); /* (its larger words: clear of the roller) */
      }
      .thermo-status,
      .state-center {
        font-size: calc(19 * var(--u));
        line-height: calc(23 * var(--u));
      }
      .vac-line {
        font-size: calc(18 * var(--u));
        line-height: calc(21 * var(--u));
      }
      .vac-note {
        font-size: calc(16 * var(--u));
        line-height: calc(19 * var(--u));
      }
    }
    @container (max-width: 100px) {
      .name {
        font-size: calc(28 * var(--u));
        line-height: calc(32 * var(--u));
      }
      .thermo-status,
      .state-center {
        font-size: calc(22 * var(--u));
        line-height: calc(26 * var(--u));
      }
      .thermo-status.timed {
        top: calc(130 * var(--u));
        line-height: calc(24 * var(--u));
      }
      .vac-line {
        font-size: calc(21 * var(--u));
        line-height: calc(24 * var(--u));
      }
    }
  `];
}

if (!customElements.get("room-tiles-panel")) {
  customElements.define("room-tiles-panel", RoomTilesPanel);
}
