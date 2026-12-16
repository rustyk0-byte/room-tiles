// A calendar's events as the calendar tile's text, worked out on the device -
// for homes without Home Assistant (Google homes: the app reads the device's
// own calendars), where no sensor sends them. The same text as Room Tiles'
// sensor.room_tiles_calendar_<calendar> "events": "start|end|name;..." in
// start order - all-day ones dated ("2026-12-16"), others with their time
// ("2026-12-16T15:00", in the home's time zone).
// MIRRORED: custom_components/room_tiles/calendar_tile.py (_clean, _when, _span, events_text) - a change here must be made there too.
// tests/vectors/calendar.json (written from the Python) checks both agree.

import { DAYS, dayAt, dayStart, isoDay, offset, parseIsoDay } from "./calendar-days";

export const MAX_EVENTS = 80; // (a calendar's events for the 8 days)
export const MAX_SUMMARY = 60; // (characters of an event's name)

/** An event as a calendar gives it: start / end as "2026-12-16" (all day) or
 *  an ISO time ("2026-12-16T15:00:00-05:00", "...Z", no zone: the home's). */
export interface CalendarEvent {
  start?: unknown;
  end?: unknown;
  summary?: unknown;
}

/** A moment and its text ("2026-12-16" a day, "2026-12-16T15:00" a time). */
type When = [ms: number, text: string];

// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// (Python's str.split(): its whitespace - not JS's \s, which has \ufeff)
const SPACES = /[ \t\n\v\f\r\x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/;

/** An event's name, safe in the text: no | ; line breaks or control
 *  characters, at most MAX_SUMMARY characters ("": none - the tile says "Event"). */
export function cleanSummary(text: unknown): string {
  const raw = text === undefined || text === null || text === "" || text === 0 || text === false ? "" : String(text);
  const s = raw.replace(CONTROL, " ").replace(/\|/g, "/").replace(/;/g, ",").split(SPACES).filter(Boolean).join(" ");
  const chars = Array.from(s);
  return chars.length <= MAX_SUMMARY ? s : chars.slice(0, MAX_SUMMARY - 1).join("").trimEnd() + "…";
}

/** "YYYY-MM-DDTHH:MM" of a moment in `tz`. */
function timeText(ms: number, tz?: string): string {
  const w = new Date(ms + offset(ms, tz));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${isoDay(Math.floor(w.getTime() / 86400000))}T${two(w.getUTCHours())}:${two(w.getUTCMinutes())}`;
}

/** Whether a moment is midnight in `tz`. */
function atMidnight(ms: number, tz?: string): boolean {
  return (ms + offset(ms, tz)) % 86400000 === 0;
}

function day(d: number, tz?: string): When {
  return [dayStart(d, tz), isoDay(d)];
}

/** A real calendar day "YYYY-MM-DD" (not 2026-13-45), as a day number. */
function validDay(y: string, m: string, d: string): number | null {
  const n = parseIsoDay(`${y}-${m}-${d}`);
  return isoDay(n) === `${y}-${m}-${d}` ? n : null;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** An event's start / end: its moment and its text, in the home's time zone. */
function when(v: unknown, tz?: string): When | null {
  if (typeof v !== "string" || !v) return null;
  let m = DATE.exec(v);
  if (m) {
    const d = validDay(m[1], m[2], m[3]);
    return d === null ? null : day(d, tz);
  }
  m = TIME.exec(v.replace(/Z$/, "+00:00"));
  if (!m) return null;
  const d = validDay(m[1], m[2], m[3]);
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  if (d === null || h > 23 || mi > 59 || s > 59) return null;
  const frac = m[7] ? Math.floor(Number(`0.${m[7]}`) * 1000) : 0;
  const wall = d * 86400000 + ((h * 60 + mi) * 60 + s) * 1000 + frac;
  let ms: number;
  if (m[8]) {
    const z = m[8].replace(":", "");
    const sign = z[0] === "-" ? -1 : 1;
    ms = wall - sign * (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5) || 0)) * 60000;
  } else {
    ms = wall - offset(wall, tz); // (no zone: the home's wall clock)
    ms = wall - offset(ms, tz);
  }
  return [ms, timeText(ms, tz)];
}

/** An event's start and end, the same kind both (dated / timed) - what
 *  calendars send, made sense of: no end or one before the start; an
 *  all-day one ending on its own day or with a time; whole days given as
 *  midnight to midnight (all day). */
function span(ev: CalendarEvent, tz?: string): [When, When] | null {
  const s = when(ev.start, tz);
  let e = when(ev.end, tz);
  if (s === null) return null;
  if (e === null) e = s;
  if (s[1].length === 10) {
    // all day: the end a later date (exclusive)
    if (e[1].length !== 10) e = day(dayAt(e[0], tz) + (atMidnight(e[0], tz) ? 0 : 1), tz); // (a time: its day - the next one once past midnight)
    if (e[0] <= s[0]) e = day(dayAt(s[0], tz) + 1, tz);
    return [s, e];
  }
  if (e[1].length === 10) e = [e[0], timeText(e[0], tz)]; // (a date: its midnight)
  if (e[0] < s[0]) e = s;
  if (atMidnight(s[0], tz) && atMidnight(e[0], tz) && e[0] > s[0]) return [day(dayAt(s[0], tz), tz), day(dayAt(e[0], tz), tz)]; // (midnight to midnight: all day)
  return [s, e];
}

/** A calendar's events from `today` (a day number) on: "start|end|name;..."
 *  in start order; the same one twice only once; at most MAX_EVENTS. */
export function eventsText(events: Iterable<unknown>, today: number, tz?: string): string {
  const first = dayStart(today, tz);
  const last = dayStart(today + DAYS, tz);
  const rows: [number, string, string, string][] = [];
  const seen = new Set<string>();
  for (const ev of events) {
    if (!ev || typeof ev !== "object" || Array.isArray(ev)) continue;
    const sp = span(ev as CalendarEvent, tz);
    if (sp === null) continue;
    const [s, e] = sp;
    if (s[0] >= last || !(e[0] > first || (first <= s[0] && s[0] === e[0]))) continue; // (not in the 8 days)
    const name = cleanSummary((ev as CalendarEvent).summary);
    const key = `${s[1]}|${e[1]}|${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push([s[0], s[1], e[1], name]);
  }
  rows.sort((a, b) => a[0] - b[0] || Number(a[1].length !== 10) - Number(b[1].length !== 10) || (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0));
  return rows
    .slice(0, MAX_EVENTS)
    .map(([, s, e, n]) => `${s}|${e}|${n}`)
    .join(";");
}
