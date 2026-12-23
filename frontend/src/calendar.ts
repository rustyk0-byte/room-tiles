// The calendar tile's data and its week view (<rt-calendar>). What it shows
// comes from Room Tiles' own sensors (custom_components/room_tiles/
// calendar_tile.py - worked out there once, for the panels and the
// dashboard alike; Google homes: the app works the days out itself,
// core/calendar-days.ts):
//   sensor.room_tiles_calendar
//     days:  "2026-12-16,3,christmas+...,07:02,17:31;..." - today and the
//            next 7: the date, the moon (MOON_PHASES index), the holidays
//            (name keys, "+" between), sunrise and sunset ("" unknown)
//     tides: "H,2026-12-16T12:44;L,..." - the next tides (H high, L low)
//   sensor.room_tiles_calendar_<calendar> (one per calendar on a tile)
//     events: "start|end|name;..." - all-day ones dated ("2026-12-16", the
//             end the day after), others with their time ("2026-12-16T15:00"),
//             all in the home's time zone
// Times are compared as the home's wall-clock text ("2026-12-16T15:00").
// MIRRORED: firmware/components/room_tiles/board_calendar.cpp - a change here must be made there too.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { dialogStyles, noSelectStyles } from "./ui";
import { assetUrl, CALENDAR_COLORS } from "./theme";
import { staticBase } from "./host/host";
import { t } from "./i18n";
import { MOON_PHASES } from "./core/calendar-days";
import type { HomeAssistant } from "./types";

// MIRRORED: calendar_tile.py DAYS_ENTITY / events_entity
export const DAYS_ENTITY = "sensor.room_tiles_calendar";
export function eventsEntity(calendar: string): string {
  return `${DAYS_ENTITY}_${calendar.split(".", 2)[1] ?? calendar}`;
}

/** Each calendar's dot, in the tile's order (theme.ts: colors live there). */
export { CALENDAR_COLORS } from "./theme";

export interface CalDay {
  date: string; // "2026-12-16"
  moon: number; // (MOON_PHASES index; -1 unknown)
  holidays: string[]; // (name keys)
  rise: string; // "07:02" ("" unknown)
  set: string;
}
export interface Tide {
  high: boolean;
  at: string; // "2026-12-16T12:44"
}
export interface CalEvent {
  start: string; // "2026-12-16" (all day) / "2026-12-16T15:00"
  end: string;
  name: string;
  allDay: boolean;
  cal: number; // (its calendar's place on the tile: the dot's color)
}

export function parseCalDays(s: unknown): CalDay[] {
  return String(s ?? "")
    .split(";")
    .map((e) => e.split(","))
    .filter((f) => f.length >= 5 && /^\d{4}-\d\d-\d\d$/.test(f[0]))
    .map(([date, moon, hol, rise, set]) => ({
      date,
      moon: /^[0-7]$/.test(moon) ? Number(moon) : -1,
      holidays: hol ? hol.split("+") : [],
      rise,
      set,
    }));
}

export function parseTides(s: unknown): Tide[] {
  return String(s ?? "")
    .split(";")
    .map((e) => e.split(","))
    .filter((f) => f.length === 2 && (f[0] === "H" || f[0] === "L") && f[1].length === 16)
    .map(([k, at]) => ({ high: k === "H", at }));
}

const DATE = /^\d{4}-\d\d-\d\d$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

export function parseEvents(s: unknown, cal = 0): CalEvent[] {
  return String(s ?? "")
    .split(";")
    .map((e) => e.split("|"))
    .filter((f) => f.length >= 3 && (DATE.test(f[0]) || TIME.test(f[0])))
    .map(([start, end, ...name]) => {
      const allDay = start.length === 10;
      // (an all-day one: at least its own day; a timed one never ends before it starts)
      const fixed = allDay ? (DATE.test(end) && end > start ? end : nextDay(start)) : TIME.test(end) && end >= start ? end : start;
      return { start, end: fixed, name: name.join("|"), allDay, cal };
    });
}

/** The day after "2026-12-16". */
export function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Sunday 0 ... Saturday 6 of "2026-12-16". */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Minutes from `a` to `b` ("2026-12-16T15:00" both). */
function minutes(a: string, b: string): number {
  return (Date.parse(`${b}:00Z`) - Date.parse(`${a}:00Z`)) / 60000;
}

/** The home's wall clock now: "2026-12-16T15:04" (`timeZone` undefined: this device's). */
export function wallClock(at: Date, timeZone?: string): string {
  const opts: Intl.DateTimeFormatOptions = { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" };
  let p: Record<string, string>;
  try {
    p = Object.fromEntries(new Intl.DateTimeFormat("en-US", opts).formatToParts(at).map((x) => [x.type, x.value]));
  } catch {
    p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { ...opts, timeZone: undefined }).formatToParts(at).map((x) => [x.type, x.value]));
  }
  return `${p.year}-${p.month}-${p.day}T${p.hour === "24" ? "00" : p.hour}:${p.minute}`;
}

/** Whether an event is over at `now`. */
export function ended(e: CalEvent, now: string): boolean {
  if (e.allDay) return e.end <= now.slice(0, 10);
  return e.end === e.start ? e.start < now : e.end <= now;
}

/** Whether an event covers some of `day`. */
export function onDay(e: CalEvent, day: string): boolean {
  if (e.allDay) return e.start <= day && day < e.end;
  const next = nextDay(day);
  return e.start.slice(0, 10) <= day && (e.end > `${day}T00:00` || e.end === e.start) && e.start < `${next}T00:00`;
}

/** All the calendars' events in one list: by day, a day's all-day ones
 *  first (as the sensor orders them), then by time, then calendar; one in
 *  two of the calendars (the same times and name) once - the first one's. */
export function mergeEvents(lists: CalEvent[][]): CalEvent[] {
  const seen = new Set<string>();
  return lists
    .flat()
    .sort((a, b) => (a.start.slice(0, 10) !== b.start.slice(0, 10) ? (a.start < b.start ? -1 : 1) : a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : a.start < b.start ? -1 : a.start > b.start ? 1 : a.cal - b.cal))
    .filter((e) => {
      const key = `${e.start}|${e.end}|${e.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** An event's name as shown: "Busy" with names off, "Event" for one without a name. */
export function eventName(e: CalEvent, showNames: boolean): string {
  if (!showNames) return t("calendar.busy");
  return e.name.trim() || t("calendar.event");
}

/** The tile's event: the next (or current) timed one today, else an
 *  all-day one today, else the first one coming. */
export function nextEvent(events: CalEvent[], now: string): CalEvent | undefined {
  const today = now.slice(0, 10);
  const left = events.filter((e) => !ended(e, now));
  return (
    left.find((e) => !e.allDay && e.start.slice(0, 10) <= today) ??
    left.find((e) => e.allDay && e.start <= today) ??
    left.find((e) => e.start.slice(0, 10) > today)
  );
}

/** Rows on the tile for today's other events (the tide's and sunrise /
 *  sunset's places once those make room). */
export const EXTRA_ROWS = 3;

/** What the tile's event part shows: its event (nextEvent) and today's
 *  other events still to come - timed ones by time, then all-day ones. One
 *  more event takes the tide's place; two or more also sunrise / sunset's
 *  (EXTRA_ROWS rows; more than fit: the last row says how many more). The
 *  week view always has everything. */
export interface TileEvents {
  main?: CalEvent;
  extras: CalEvent[];
  more: number; // (today's events not shown: "+2 more")
  tide: boolean; // (room for the tide)
  sun: boolean; // (room for sunrise / sunset)
}
export function tileEvents(events: CalEvent[], now: string): TileEvents {
  const main = nextEvent(events, now);
  const today = now.slice(0, 10);
  const rest =
    main && onDay(main, today)
      ? events.filter((e) => e !== main && !ended(e, now) && onDay(e, today)).sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? 1 : -1))
      : [];
  if (!rest.length) return { main, extras: [], more: 0, tide: true, sun: true };
  if (rest.length === 1) return { main, extras: rest, more: 0, tide: false, sun: true };
  const extras = rest.length <= EXTRA_ROWS ? rest : rest.slice(0, EXTRA_ROWS - 1);
  return { main, extras, more: rest.length - extras.length, tide: false, sun: false };
}

/** An extra event's time on the tile: its start ("3:00 PM"), "Now" once
 *  started, "" all day. */
export function extraTime(e: CalEvent, now: string, hour12?: boolean): string {
  if (e.allDay) return "";
  return e.start <= now ? t("calendar.now") : timeLabel(e.start.slice(11), hour12);
}

/** "3:00 PM" / "15:00" from "15:00" - the clock's 12 / 24-hour rule
 *  (weather.ts hourLabel); `ampm` false: "3:00" (sunrise / sunset on the
 *  tile - no room for it, and no doubt which). */
export function timeLabel(hhmm: string, hour12?: boolean, ampm = true): string {
  if (!/^\d\d:\d\d$/.test(hhmm)) return "";
  const h12 = hour12 ?? t("clock.hours12") === "1";
  const h = Number(hhmm.slice(0, 2));
  if (!h12) return hhmm;
  const hm = `${h % 12 === 0 ? 12 : h % 12}:${hhmm.slice(3)}`;
  return ampm ? `${hm} ${h < 12 ? t("clock.am") : t("clock.pm")}` : hm;
}

/** "Today" / "Tomorrow" / "Wednesday". */
export function dayWord(day: string, today: string): string {
  if (day === today) return t("calendar.today");
  if (day === nextDay(today)) return t("calendar.tomorrow");
  return t("clock.weekdays").split(",")[weekdayOf(day)] ?? "";
}

/** When the tile's event is: "Now", "In 25 min", "Today 3:00 PM",
 *  "Tomorrow", "Friday 9:00 AM"... */
export function whenText(e: CalEvent, now: string, hour12?: boolean): string {
  const today = now.slice(0, 10);
  if (e.allDay) return dayWord(e.start <= today ? today : e.start, today);
  if (e.start <= now) return t("calendar.now");
  const mins = minutes(now, e.start);
  if (mins <= 60) return t("calendar.in_min", { n: String(Math.max(1, Math.round(mins))) });
  return t("calendar.at", { day: dayWord(e.start.slice(0, 10), today), time: timeLabel(e.start.slice(11), hour12) });
}

/** An event's time in the week view, on `day`: "All day", "3:00 PM",
 *  "Until 5:00 PM" (one from an earlier day). */
export function eventTime(e: CalEvent, day: string, hour12?: boolean): string {
  if (e.allDay) return t("calendar.all_day");
  const starts = e.start.slice(0, 10) === day;
  const ends = e.end.slice(0, 10) === day && e.end !== e.start;
  if (starts) return timeLabel(e.start.slice(11), hour12);
  if (ends) return t("calendar.until", { time: timeLabel(e.end.slice(11), hour12) });
  return t("calendar.all_day");
}

/** The day's holidays' names ("Christmas Eve, ..."). */
export function holidayNames(day: CalDay | undefined): string {
  return (day?.holidays ?? []).map((k) => t(`holiday.${k}`)).join(", ");
}

/** The moon's picture name ("" unknown). */
export function moonArt(moon: number): string {
  return moon >= 0 && moon < MOON_PHASES.length ? `moon_${MOON_PHASES[moon]}` : "";
}
export function moonWord(moon: number): string {
  return moon >= 0 && moon < MOON_PHASES.length ? t(`moon.${MOON_PHASES[moon]}`) : "";
}

/** The next tide from `now` (the sensor keeps those from an hour ago). */
export function nextTide(tides: Tide[], now: string): Tide | undefined {
  return tides.find((x) => x.at >= now);
}

// MIRRORED: firmware/components/room_tiles/board_calendar.cpp month_day / day_date - a change here must be made there too.
/** "December 16" / "16. Dezember" - the language's order (clock.month_day). */
export function monthDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return t("clock.month_day").replace("{month}", t("clock.months").split(",")[m - 1] ?? "").replace("{day}", String(d));
}

/** "Wednesday, December 16" / "Mittwoch, 16. Dezember" - the language's order (clock.date). */
export function dayDate(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return t("clock.date")
    .replace("{weekday}", t("clock.weekdays").split(",")[weekdayOf(day)] ?? "")
    .replace("{month}", t("clock.months").split(",")[m - 1] ?? "")
    .replace("{day}", String(d));
}

/** Everything a calendar tile and its week view read. */
export interface CalendarView {
  now: string;
  today: string;
  days: CalDay[];
  tides: Tide[];
  events: CalEvent[];
}
export function calendarView(hass: HomeAssistant | undefined, calendars: string[], at: Date): CalendarView {
  const tz = hass?.config?.time_zone;
  const now = wallClock(at, tz);
  const a = hass?.states[DAYS_ENTITY]?.attributes ?? {};
  const events = mergeEvents(calendars.map((c, i) => parseEvents(hass?.states[eventsEntity(c)]?.attributes.events, i)));
  return { now, today: now.slice(0, 10), days: parseCalDays(a.days), tides: parseTides(a.tides), events };
}

export class RtCalendar extends LitElement {
  static properties = {
    hass: { attribute: false },
    calendars: { attribute: false },
    showNames: { attribute: false },
    name: {},
    theme: {},
    hour12: { attribute: false },
  };
  declare hass?: HomeAssistant;
  declare calendars: string[];
  declare showNames: boolean;
  declare name: string;
  declare theme?: string;
  declare hour12?: boolean;

  private _close = () => {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  };

  private _art(pic: string): string {
    return assetUrl(staticBase(), `ui/${pic}.png`, this.theme);
  }

  // MIRRORED: firmware/components/room_tiles/board_calendar.cpp open_calendar_ - a change here must be made there too.
  render(): TemplateResult {
    const v = calendarView(this.hass, this.calendars ?? [], new Date());
    const days = v.days.filter((d) => d.date >= v.today);
    return html`
      <div class="scrim"></div>
      <div class="dialog" role="dialog" aria-label=${this.name}>
        <div class="head">
          <div class="title">${this.name}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="days">
          ${days.map((d) => {
            const events = v.events.filter((e) => onDay(e, d.date));
            const tides = v.tides.filter((x) => x.at.startsWith(d.date) && x.at >= v.now);
            const hol = holidayNames(d);
            return html`<div class="day">
              <div class="top">
                <div class="when">
                  <span class="word">${dayWord(d.date, v.today)}</span>
                  <span class="date">${d.date === v.today || d.date === nextDay(v.today) ? dayDate(d.date) : monthDay(d.date)}</span>
                </div>
                <div class="sky">
                  ${d.rise ? html`<img alt=${t("calendar.sunrise")} title=${t("calendar.sunrise")} src=${this._art("sunrise")} /><span>${timeLabel(d.rise, this.hour12)}</span>` : nothing}
                  ${d.set ? html`<img alt=${t("calendar.sunset")} title=${t("calendar.sunset")} src=${this._art("sunset")} /><span>${timeLabel(d.set, this.hour12)}</span>` : nothing}
                  ${moonArt(d.moon) ? html`<img class="moon" alt=${moonWord(d.moon)} title=${moonWord(d.moon)} src=${this._art(moonArt(d.moon))} />` : nothing}
                </div>
              </div>
              ${hol ? html`<div class="holiday">${hol}</div>` : nothing}
              ${tides.length
                ? html`<div class="tides">
                    ${tides.map((x) => {
                      const word = t(x.high ? "calendar.tide_high" : "calendar.tide_low");
                      return html`<img alt=${word} title=${word} src=${this._art(x.high ? "tide_high" : "tide_low")} /><span>${timeLabel(x.at.slice(11), this.hour12)}</span>`;
                    })}
                  </div>`
                : nothing}
              ${events.map(
                (e) => html`<div class="event">
                  <span class="dot" style="background:${CALENDAR_COLORS[e.cal % CALENDAR_COLORS.length]}"></span>
                  <span class="time">${eventTime(e, d.date, this.hour12)}</span>
                  <span class="ename">${eventName(e, this.showNames !== false)}</span>
                </div>`,
              )}
            </div>`;
          })}
        </div>
      </div>
    `;
  }

  // MIRRORED: firmware/components/room_tiles/board_calendar.cpp open_calendar_ (its layout) - a change here must be made there too.
  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 640px;
      }
      .days {
        overflow-y: auto;
        max-height: 70vh;
      }
      .day {
        padding: 8px 0;
        border-top: 1px solid var(--rt-tile-border);
      }
      .top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .word {
        font-size: 18px;
        font-weight: 700;
      }
      .date {
        font-size: 16px;
        color: var(--rt-text-secondary);
        margin-left: 6px;
      }
      .sky,
      .tides {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 16px;
        color: var(--rt-text-secondary);
        white-space: nowrap;
      }
      .sky img,
      .tides img {
        width: 28px;
        height: 28px;
      }
      .sky span,
      .tides span {
        margin-right: 8px;
      }
      .sky img.moon {
        width: 32px;
        height: 32px;
      }
      .holiday {
        font-size: 16px;
        color: var(--rt-accent);
      }
      .event {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 16px;
        padding: 2px 0;
      }
      .dot {
        flex: none;
        width: 12px;
        height: 12px;
        border-radius: 50%;
      }
      .time {
        flex: none;
        min-width: 120px;
        color: var(--rt-text-secondary);
      }
      .ename {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `,
  ];
}

if (!customElements.get("rt-calendar")) customElements.define("rt-calendar", RtCalendar);
