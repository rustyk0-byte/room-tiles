// This device's idle settings - the panel's gear, on a tablet or a browser
// (docs/GUIDE.md "Panel settings"; core/screen-policy.ts decides what they mean).
// Each device its own (localStorage), as each panel keeps its own.

/** When idle: as the panel's (room_tiles.h IdleMode) - Show: Screen off,
 *  Tiles, or Clock (the face picked: digital, analog, theme) */
export type IdleMode = "off" | "digital" | "analog" | "theme" | "tiles";
export type ClockFaceName = "digital" | "analog" | "theme";
/** Weather: none, small on the clock, or its own part beside it */
export type IdleWeather = "off" | "clock" | "beside";

export interface IdleSettings {
  /** Go idle after, seconds: 0 = never; 5-90 in 5 s steps (the panel's slider) */
  sleepS: number;
  mode: IdleMode;
  /** the screen's brightness while idle, 10-100 % (dimmed tiles, the clock) */
  idleBrightness: number;
  /** "Animations keep tiles visible" */
  animKeep: boolean;
  /** a second hand on the analog / theme clock */
  seconds: boolean;
  /** "Screen off when the following room lights are off" */
  lightsOff: boolean;
  /** the room whose lights that follows (this device's room; "" = the room
   *  shown when idle starts) */
  room: string;
  /** the clock's face, kept while Show is Screen off or Tiles (mode: the one in use) */
  face: ClockFaceName;
  /** Clock size: big, or a line on top (with something beside it) */
  small: boolean;
  /** the weather: off, on the clock, or beside it (the whole home's weather) */
  weather: IdleWeather;
  /** the calendar beside the clock (the whole home's calendars) */
  calendar: boolean;
  /** Screen brightness, 10-100 % (only where the page can set it: the app) */
  brightness: number;
}

export const SLEEP_MAX_S = 90;
export const SLEEP_STEP_S = 5;

const STORE = "room-tiles:idle";

/** A new device's: all off - Go idle after Never (the settings are for
 *  tablets kept on as a dashboard all day; they're switched on there). */
export function defaults(): IdleSettings {
  return {
    sleepS: 0,
    mode: "digital",
    idleBrightness: 40,
    animKeep: false,
    seconds: false,
    lightsOff: false,
    room: "",
    face: "digital",
    small: false,
    weather: "off",
    calendar: false,
    brightness: 100,
  };
}

const MODES: IdleMode[] = ["off", "digital", "analog", "theme", "tiles"];
const FACES: ClockFaceName[] = ["digital", "analog", "theme"];
const WEATHERS: IdleWeather[] = ["off", "clock", "beside"];
const pct = (v: unknown, d: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(10, Math.round(v))) : d;

/** What's kept, checked (anything odd: the default). */
export function loadIdle(): IdleSettings {
  const d = defaults();
  let v: Partial<IdleSettings> = {};
  try {
    v = JSON.parse(localStorage.getItem(STORE) ?? "{}") ?? {};
  } catch {
    v = {};
  }
  const sleep = typeof v.sleepS === "number" ? Math.round(v.sleepS / SLEEP_STEP_S) * SLEEP_STEP_S : d.sleepS;
  const mode = MODES.includes(v.mode as IdleMode) ? (v.mode as IdleMode) : d.mode;
  return {
    sleepS: Math.min(SLEEP_MAX_S, Math.max(0, sleep)),
    mode,
    idleBrightness: pct(v.idleBrightness, d.idleBrightness),
    animKeep: typeof v.animKeep === "boolean" ? v.animKeep : d.animKeep,
    seconds: typeof v.seconds === "boolean" ? v.seconds : d.seconds,
    lightsOff: typeof v.lightsOff === "boolean" ? v.lightsOff : d.lightsOff,
    room: typeof v.room === "string" ? v.room : d.room,
    // (the face: the clock's in use, else the one kept)
    face: FACES.includes(mode as ClockFaceName) ? (mode as ClockFaceName) : FACES.includes(v.face as ClockFaceName) ? (v.face as ClockFaceName) : d.face,
    small: typeof v.small === "boolean" ? v.small : d.small,
    weather: WEATHERS.includes(v.weather as IdleWeather) ? (v.weather as IdleWeather) : d.weather,
    calendar: typeof v.calendar === "boolean" ? v.calendar : d.calendar,
    brightness: pct(v.brightness, d.brightness),
  };
}

export function saveIdle(s: IdleSettings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // (a browser that keeps nothing: this visit only)
  }
}
