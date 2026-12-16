// The calendar tile's days worked out on the device - for homes without Home
// Assistant (Google homes: the app), where no sensor sends them. The same
// text as Room Tiles' sensor.room_tiles_calendar "days" (no sunrise / sunset:
// no place is known there): "2026-12-16,3,christmas+...,,;..." - the date,
// the moon's phase (MOON_PHASES index), the holidays (name keys, "+" between).
// MIRRORED: custom_components/room_tiles/calendar_tile.py (easter, rule_date, holidays_on, phase_time, moon_phase, days_text) - a change here must be made there too.
// tests/vectors/calendar.json (written from the Python) checks both agree.

import HOLIDAYS from "../../../custom_components/room_tiles/holidays.json";

export const DAYS = 8; // today and the next 7
export const MOON_PHASES = [
  "new_moon",
  "waxing_crescent",
  "first_quarter",
  "waxing_gibbous",
  "full_moon",
  "waning_gibbous",
  "last_quarter",
  "waning_crescent",
] as const;
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

type Rules = Record<string, [string, string][]>;
const RULES: Rules = (HOLIDAYS as unknown as { countries: Rules }).countries;

// ---- dates (plain calendar days, no time zone) ------------------------------------

/** A day as days since 1970-01-01 (UTC arithmetic: no time zone involved). */
function dayNum(y: number, m: number, d: number): number {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}
function ymd(n: number): [number, number, number] {
  const t = new Date(n * 86400000);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}
/** Python's date.weekday(): Monday 0 ... Sunday 6. */
function weekday(n: number): number {
  return (new Date(n * 86400000).getUTCDay() + 6) % 7;
}
export function isoDay(n: number): string {
  const [y, m, d] = ymd(n);
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function parseIsoDay(s: string): number {
  const [y, m, d] = s.split("-").map(Number);
  return dayNum(y, m, d);
}
const mod = (a: number, b: number) => ((a % b) + b) % b;

// ---- holidays -----------------------------------------------------------------------

/** Western Easter Sunday (the Gregorian computus). */
export function easter(year: number): number {
  const a = year % 19,
    b = Math.floor(year / 100),
    c = year % 100;
  const d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dayNum(year, month, day);
}

/** A rule's day in `year` (holidays.json "_about" has the rules). */
export function ruleDate(rule: string, year: number): number {
  if (rule.startsWith("easter")) return easter(year) + Number(rule.slice(6));
  const parts = rule.split(/\s+/);
  if (parts.length === 1) {
    const [m, d] = parts[0].split("-").map(Number);
    return dayNum(year, m, d);
  }
  if (parts.length === 2) {
    // "MM-DD wd<" / "MM-DD wd>"
    const [m, d] = parts[0].split("-").map(Number);
    const base = dayNum(year, m, d);
    const wd = WEEKDAYS.indexOf(parts[1].slice(0, 3));
    return parts[1][3] === "<" ? base - mod(weekday(base) - wd, 7) : base + mod(wd - weekday(base), 7);
  }
  const month = Number(parts[0]),
    wd = WEEKDAYS.indexOf(parts[1]),
    n = Number(parts[2]);
  if (n > 0) {
    const first = dayNum(year, month, 1);
    return first + mod(wd - weekday(first), 7) + 7 * (n - 1);
  }
  const last = dayNum(year + (month === 12 ? 1 : 0), (month % 12) + 1, 1) - 1;
  return last - mod(weekday(last) - wd, 7);
}

/** The holidays (their name keys) on a day in `country` ([]: none, or a
 *  country without rules). */
export function holidaysOn(country: string | undefined, day: number, rules: Rules = RULES): string[] {
  const year = ymd(day)[0];
  return (rules[(country ?? "").toUpperCase()] ?? []).filter(([, rule]) => ruleDate(rule, year) === day).map(([key]) => key);
}

// ---- the moon -----------------------------------------------------------------------

const JD_UNIX = 2440587.5; // (the Julian day of 1970-01-01 00:00 UTC)
const jd = (ms: number) => ms / 86400000 + JD_UNIX;

/** The Julian day (TT; within a few minutes) of the principal phase at
 *  lunation `k` (Meeus ch. 49): an integer a new moon, +.25 first quarter,
 *  +.5 full moon, +.75 last quarter. */
export function phaseTime(k: number): number {
  const T = k / 1236.85;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T ** 2 - 0.00000015 * T ** 3 + 0.00000000073 * T ** 4;
  const r = (v: number) => (v * Math.PI) / 180;
  const E = 1 - 0.002516 * T - 0.0000074 * T ** 2;
  const M = r(2.5534 + 29.1053567 * k - 0.0000014 * T ** 2 - 0.00000011 * T ** 3);
  const Mp = r(201.5643 + 385.81693528 * k + 0.0107582 * T ** 2 + 0.00001238 * T ** 3 - 0.000000058 * T ** 4);
  const F = r(160.7108 + 390.67050284 * k - 0.0016118 * T ** 2 - 0.00000227 * T ** 3 + 0.000000011 * T ** 4);
  const O = r(124.7746 - 1.56375588 * k + 0.0020672 * T ** 2 + 0.00000215 * T ** 3);
  const s = Math.sin,
    c = Math.cos;
  const q = mod(Math.round((k - Math.floor(k)) * 4), 4);
  if (q === 0 || q === 2) {
    const a =
      q === 0
        ? [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208]
        : [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209];
    jde +=
      a[0] * s(Mp) + a[1] * E * s(M) + a[2] * s(2 * Mp) + a[3] * s(2 * F) + a[4] * E * s(Mp - M) +
      a[5] * E * s(Mp + M) + a[6] * E * E * s(2 * M) - 0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) +
      0.00056 * E * s(2 * Mp + M) - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) +
      0.00038 * E * s(M - 2 * F) - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(O);
  } else {
    jde +=
      -0.62801 * s(Mp) + 0.17172 * E * s(M) - 0.01183 * E * s(Mp + M) + 0.00862 * s(2 * Mp) +
      0.00804 * s(2 * F) + 0.00454 * E * s(Mp - M) + 0.00204 * E * E * s(2 * M) - 0.0018 * s(Mp - 2 * F) -
      0.0007 * s(Mp + 2 * F) - 0.0004 * s(3 * Mp) - 0.00034 * E * s(2 * Mp - M) + 0.00032 * E * s(M + 2 * F) +
      0.00032 * E * s(M - 2 * F) - 0.00028 * E * E * s(Mp + 2 * M) + 0.00027 * E * s(2 * Mp + M) -
      0.00017 * s(O);
    const w = 0.00306 - 0.00038 * E * c(M) + 0.00026 * c(Mp) - 0.00002 * c(Mp - M) + 0.00002 * c(Mp + M) + 0.00002 * c(2 * F);
    jde += q === 1 ? w : -w;
  }
  return jde;
}

/** The moon's phase for a day (`start` - `end`, ms: the day in the home's
 *  time zone): a principal phase when it falls in the day, else the one
 *  between - an index of MOON_PHASES. */
export function moonPhase(start: number, end: number): number {
  const j0 = jd(start),
    j1 = jd(end);
  const k = Math.floor(((j0 - 2451550.09766) / 29.530588861) * 4) / 4 - 0.5;
  let last: number | undefined;
  for (let i = 0; i < 6; i++) {
    const kk = k + i * 0.25;
    const jde = phaseTime(kk);
    const q = mod(Math.round((kk - Math.floor(kk)) * 4), 4);
    if (j0 <= jde && jde < j1) return q * 2;
    if (jde < j0) last = q;
  }
  return mod((last ?? 0) * 2 + 1, 8);
}

// ---- days in a time zone --------------------------------------------------------------

/** Milliseconds `tz` is ahead of UTC at `ms` (undefined tz: this device's). */
export function offset(ms: number, tz?: string): number {
  if (!tz) return -new Date(ms).getTimezoneOffset() * 60000;
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return local - Math.floor(ms / 1000) * 1000;
}

/** The moment a day starts in `tz` (ms). */
export function dayStart(day: number, tz?: string): number {
  const guess = day * 86400000;
  let t = guess - offset(guess, tz);
  t = guess - offset(t, tz);
  return t;
}

/** The day (dayNum) it is at `ms` in `tz`. */
export function dayAt(ms: number, tz?: string): number {
  return Math.floor((ms + offset(ms, tz)) / 86400000);
}

/** Today and the next 7 days, as the sensor's "days" text, without
 *  sunrise / sunset. */
export function daysText(today: number, tz: string | undefined, country: string | undefined, rules: Rules = RULES): string {
  const out: string[] = [];
  for (let i = 0; i < DAYS; i++) {
    const day = today + i;
    const moon = moonPhase(dayStart(day, tz), dayStart(day + 1, tz));
    out.push(`${isoDay(day)},${moon},${holidaysOn(country, day, rules).join("+")},,`);
  }
  return out.join(";");
}

/** Room Tiles' days sensor as a home without Home Assistant makes it
 *  (sensor.room_tiles_calendar: calendar.ts reads it) - on this device's
 *  clock and time zone, for `country` (the device's own setting). */
export function calendarDaysState(at: number, country: string | undefined): { entity_id: string; state: string; attributes: Record<string, string> } {
  const today = dayAt(at);
  return {
    entity_id: "sensor.room_tiles_calendar",
    state: isoDay(today),
    attributes: { days: daysText(today, undefined, country), tides: "", country: (country ?? "").toUpperCase() },
  };
}
