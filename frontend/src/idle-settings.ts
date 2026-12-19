// This device's idle settings - the panel's gear, on a tablet or a browser
// (docs/GUIDE.md "Panel settings"; core/screen-policy.ts decides what they mean).
// Each device its own (localStorage), as each panel keeps its own.

/** When idle: as the panel's (room_tiles.h IdleMode) */
export type IdleMode = "off" | "digital" | "analog" | "theme" | "tiles";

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
  /** "Weather on the clock": the weather's icon and temperature on the clock */
  weather: boolean;
  /** the weather entity it shows ("" or one that's gone: the home's first) */
  weatherFrom: string;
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
    weather: false,
    weatherFrom: "",
    brightness: 100,
  };
}

const MODES: IdleMode[] = ["off", "digital", "analog", "theme", "tiles"];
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
  return {
    sleepS: Math.min(SLEEP_MAX_S, Math.max(0, sleep)),
    mode: MODES.includes(v.mode as IdleMode) ? (v.mode as IdleMode) : d.mode,
    idleBrightness: pct(v.idleBrightness, d.idleBrightness),
    animKeep: typeof v.animKeep === "boolean" ? v.animKeep : d.animKeep,
    seconds: typeof v.seconds === "boolean" ? v.seconds : d.seconds,
    lightsOff: typeof v.lightsOff === "boolean" ? v.lightsOff : d.lightsOff,
    room: typeof v.room === "string" ? v.room : d.room,
    weather: typeof v.weather === "boolean" ? v.weather : d.weather,
    weatherFrom: typeof v.weatherFrom === "string" ? v.weatherFrom : d.weatherFrom,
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
