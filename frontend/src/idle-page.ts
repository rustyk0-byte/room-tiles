// MIRRORED: firmware/components/room_tiles/idle_clock.cpp (the layouts), board_weather.cpp build_idle_weather and board_calendar.cpp build_idle_agenda (the parts) - a change here must
// be made there too (the layouts, the parts, what they show).
//
// The idle page (docs/DESIGN.md "The idle page"): the idle clock with the
// weather and / or the calendar beside it - the whole home's (When idle >
// For the whole home: its weather, calendars and Times only, in Room Tiles'
// settings), each device picking what it shows (idle-settings.ts).
//   Big clock:   nothing beside - the clock alone; one part - halves (the
//                clock left); both - the clock's half, the weather over the
//                calendar on the right
//   Small clock: a line on top (the time and the date), the part(s) under
//                it - one full width, both side by side
// Weather part: the weather now (icon, temperature, its word, high / low),
// the next hours (with their chance of rain / snow), and the days where
// there's room (not in the stacked one).
// Calendar part: the rest of today (events going on marked Now), then
// tomorrow - each with its calendar's dot, its time or All day, its name
// ("Busy" with Times only); nothing left today: "Nothing more today".
// It takes no taps itself: the idle layer (idle.ts) wakes the page.
import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { t } from "./i18n";
import { assetUrl, CALENDAR_COLORS, type ThemeName } from "./theme";
import { calendarView, ended, eventName, eventTime, nextDay, onDay, type CalEvent } from "./calendar";
import {
  conditionWord,
  degrees,
  helperEntity,
  HOME_WEATHER,
  highLow,
  hourLabel,
  dayLabel,
  parseDays,
  parseHours,
  parseNow,
  weatherArt,
  type ClockWeather,
  type WeatherDay,
  type WeatherHour,
  type WeatherNow,
} from "./weather";
import { areaName, areaOf, fullName } from "./picker";
import "./idle-clock";
import type { ClockFace } from "./idle-clock";
import type { IdleSettings } from "./idle-settings";
import type { HomeAssistant, RoomTilesDoc } from "./types";

/** an agenda row's height (the panel's: board_calendar.cpp build_idle_agenda ROW_H) */
const ROW_PX = 40;
const ROW_PX_CSS = css`40px`;
/** the next hours and the days shown */
const HOURS = 6;
const DAYS = 5;

export type IdlePart = "weather" | "calendar";

/** What the idle clock shows, from this device's settings and what the home has. */
export interface IdleLayout {
  face: ClockFace;
  /** the clock as a line on top */
  small: boolean;
  /** the small weather on the clock face itself */
  weatherOnClock: boolean;
  /** beside the clock, in order */
  parts: IdlePart[];
}

// MIRRORED: firmware/components/room_tiles/idle_clock.cpp show (its layout) - a change here must be made there too.
/** The layout: the weather beside only where the home has weather; Small
 *  only with something beside (else the big clock); the small clock is
 *  always digital (the face picked is kept for Big). */
export function idleLayout(s: IdleSettings, hasWeather: boolean): IdleLayout {
  const parts: IdlePart[] = [];
  if (s.weather === "beside" && hasWeather) parts.push("weather");
  if (s.calendar) parts.push("calendar");
  const small = s.small && parts.length > 0;
  const face: ClockFace = small ? "digital" : s.mode === "analog" || s.mode === "theme" ? s.mode : "digital";
  return { face, small, weatherOnClock: s.weather === "clock" && hasWeather, parts };
}

// MIRRORED: firmware/components/room_tiles/board_edit.cpp ROW_WEATHER / ROW_CALENDAR - a change here must be made there too.
/** A Weather or Calendar choice, plus Small when it makes both of them Beside
 *  (Big can be picked again after). */
export function besideChange(s: IdleSettings, change: Partial<IdleSettings>, hasWeather: boolean): Partial<IdleSettings> {
  const both = (x: IdleSettings): boolean => x.calendar && hasWeather && x.weather === "beside";
  return !both(s) && both({ ...s, ...change }) ? { ...change, small: true } : change;
}

// MIRRORED: custom_components/room_tiles/panels.py weather_entities - a change here must be made there too.
/** The home's weather entities, by name: [[entity, name], ...] (hidden ones left out). */
export function weatherList(hass: HomeAssistant | undefined): [string, string][] {
  return namedList(hass, "weather");
}
/** Home Assistant's own page to add its weather service (Weather and
 *  calendars' Add weather, a home without weather). */
export const ADD_WEATHER_PATH = "/config/integrations/dashboard/add?domain=met";

// (names that say "outside", in the languages Room Tiles speaks)
const OUTSIDE = /outdoor|outside|exterior|external|air|patio|porch|yard|garden|deck|au(ss|ß)en|ext[ée]rieur|esterno|buiten|externo/i;

/** The temperature sensors Home weather's temperature can come from:
 *  [[entity, "Name · Area"], ...] - ones named like outside first, then by
 *  name (hidden ones and Room Tiles' own left out). */
export function outdoorSensors(hass: HomeAssistant | undefined, doc?: RoomTilesDoc): [string, string][] {
  return Object.keys(hass?.states ?? {})
    .filter((e) => {
      if (!e.startsWith("sensor.") || e.startsWith("sensor.room_tiles_")) return false;
      return hass?.states[e]?.attributes.device_class === "temperature" && !hass?.entities?.[e]?.hidden;
    })
    .map((e): [string, string, boolean] => {
      const name = fullName(hass, e);
      const area = areaOf(hass, e);
      return [e, area ? `${name} · ${areaName(hass, doc, area)}` : name, OUTSIDE.test(name)];
    })
    .sort((a, b) => Number(b[2]) - Number(a[2]) || a[1].localeCompare(b[1], undefined, { sensitivity: "base" }) || (a[0] < b[0] ? -1 : 1))
    .map(([e, label]): [string, string] => [e, label]);
}

/** The home's calendars, by name: [[entity, name], ...] (hidden ones left out). */
export function calendarList(hass: HomeAssistant | undefined): [string, string][] {
  return namedList(hass, "calendar");
}
function namedList(hass: HomeAssistant | undefined, domain: string): [string, string][] {
  return Object.keys(hass?.states ?? {})
    .filter((e) => e.startsWith(`${domain}.`) && !hass?.entities?.[e]?.hidden)
    .map((e): [string, string] => [e, fullName(hass, e)])
    .sort((a, b) => a[1].localeCompare(b[1], undefined, { sensitivity: "base" }) || (a[0] < b[0] ? -1 : 1));
}

// MIRRORED: custom_components/room_tiles/panels.py idle_weather - a change here must be made there too.
/** Home weather's forecast (the whole home's): the one picked while it's
 *  there, else the home's first by name; "" with none. */
export function idleWeather(hass: HomeAssistant | undefined, settings: RoomTilesDoc["settings"] | undefined): string {
  const list = weatherList(hass);
  const picked = settings?.idle_weather ?? "";
  return list.find(([e]) => e === picked)?.[0] ?? list[0]?.[0] ?? "";
}

// MIRRORED: custom_components/room_tiles/panels.py idle_page (its weather) - a change here must be made there too.
/** The idle page's weather: Home weather (HOME_WEATHER) when the home has a
 *  forecast or a sensor outside picked that's there; "" with neither (and in
 *  a home without Home weather - Google homes). */
export function homeWeather(hass: HomeAssistant | undefined, settings: RoomTilesDoc["settings"] | undefined): string {
  if (!hass?.states[HOME_WEATHER]) return "";
  const outside = settings?.home_temperature ?? "";
  return idleWeather(hass, settings) || (outside && hass.states[outside]) ? HOME_WEATHER : "";
}

/** The calendar part's rows: the rest of today, then tomorrow - each day's
 *  heading, then its events (an event over two days under each). */
export interface AgendaRow {
  day?: string; // a heading: "Today" / "Tomorrow"
  event?: CalEvent;
  time?: string; // "3:00 PM" / "Now" / "All day"
  none?: boolean; // "Nothing more today"
}
export function agenda(events: CalEvent[], now: string, hour12?: boolean): AgendaRow[] {
  const today = now.slice(0, 10);
  const tomorrow = nextDay(today);
  const rows: AgendaRow[] = [];
  const left = events.filter((e) => onDay(e, today) && !ended(e, now));
  rows.push({ day: t("calendar.today") });
  if (!left.length) rows.push({ none: true });
  for (const e of left) rows.push({ event: e, time: !e.allDay && e.start <= now ? t("calendar.now") : eventTime(e, today, hour12) });
  const next = events.filter((e) => onDay(e, tomorrow));
  if (next.length) {
    rows.push({ day: t("calendar.tomorrow") });
    for (const e of next) rows.push({ event: e, time: eventTime(e, tomorrow, hour12) });
  }
  return rows;
}

/** Everything the idle page reads, gathered by the page that has the home. */
export interface IdlePageData {
  layout: IdleLayout;
  /** the weather part's (null: no weather) and the small weather's */
  weather: { now: WeatherNow; hours: WeatherHour[]; days: WeatherDay[] } | null;
  clockWeather: ClockWeather | null;
  /** the calendar part's: events of the home's calendars (none picked: null) */
  events: CalEvent[] | null;
  now: string;
  timesOnly: boolean;
}

/** The idle page's data now. */
export function idlePageData(
  hass: HomeAssistant | undefined,
  settings: RoomTilesDoc["settings"] | undefined,
  idle: IdleSettings,
  clockWeather: (entity: string) => ClockWeather | null,
  at = new Date(),
): IdlePageData {
  const weather = homeWeather(hass, settings);
  const layout = idleLayout(idle, !!weather);
  const a = weather ? hass?.states[helperEntity(weather)]?.attributes : undefined;
  const cals = settings?.idle_calendars ?? [];
  const view = calendarView(hass, cals, at);
  return {
    layout,
    weather: layout.parts.includes("weather") ? { now: parseNow(a?.now), hours: parseHours(a?.hours), days: parseDays(a?.days) } : null,
    clockWeather: layout.weatherOnClock ? clockWeather(weather) : null,
    events: layout.parts.includes("calendar") && cals.length ? view.events : null,
    now: view.now,
    timesOnly: !!settings?.idle_times_only,
  };
}

/** Calendar names for the read-out of the home's choices ("Family, Work"). */
export function calendarNames(hass: HomeAssistant | undefined, cals: string[]): string {
  return cals.map((c) => fullName(hass, c)).join(", ");
}

export class RtIdlePage extends LitElement {
  static properties = {
    data: { attribute: false },
    seconds: { type: Boolean },
    theme: {},
    base: {},
    hour12: {},
    timeZone: {},
    _d: { state: true },
    _rows: { state: true },
  };
  /** the page's data now (read again each second: redrawn when it changes) */
  data: () => IdlePageData | null = () => null;
  seconds = false;
  theme?: ThemeName;
  base = "";
  hour12?: boolean;
  timeZone?: string;
  private _d: IdlePageData | null = null;
  private _key = "";
  private _timer?: number;
  /** how many agenda rows fit (the calendar part's height) */
  private _rows = 8;
  private _resize?: ResizeObserver;

  connectedCallback(): void {
    super.connectedCallback();
    this._read();
    this._timer = window.setInterval(() => this._read(), 1000);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._timer);
    this._resize?.disconnect();
  }

  private _read(): void {
    const d = this.data();
    const key = JSON.stringify(d);
    if (key !== this._key) {
      this._key = key;
      this._d = d;
    }
  }

  protected updated(): void {
    const box = this.shadowRoot?.querySelector(".agenda") as HTMLElement | null;
    if (!box || this._resize) return;
    this._resize = new ResizeObserver(() => {
      // (whole rows only: the row height is the agenda's own)
      const rows = Math.max(2, Math.floor(box.clientHeight / ROW_PX));
      if (rows !== this._rows) this._rows = rows;
    });
    this._resize.observe(box);
  }

  private _art(name: string): string {
    return assetUrl(this.base, `ui/${name}.png`, this.theme);
  }

  protected render(): TemplateResult | typeof nothing {
    const d = this._d;
    if (!d) return nothing;
    const { layout } = d;
    const clock = html`<rt-idle-clock
      class="clock"
      .face=${layout.small ? "line" : layout.face}
      .seconds=${this.seconds}
      .theme=${this.theme}
      .base=${this.base}
      .hour12=${this.hour12}
      .timeZone=${this.timeZone}
      .weather=${() => d.clockWeather}
    ></rt-idle-clock>`;
    if (!layout.parts.length) return html`<div class="page alone">${clock}</div>`;
    const stacked = !layout.small && layout.parts.length === 2;
    const parts = layout.parts.map((p) => (p === "weather" ? this._weather(d, !stacked) : this._calendar(d)));
    if (layout.small) return html`<div class="page small n${layout.parts.length}">${clock}<div class="parts">${parts}</div></div>`;
    return html`<div class="page big ${stacked ? "stacked" : ""}">${clock}<div class="parts">${parts}</div></div>`;
  }

  // the weather now, the next hours, the days (`days`: where there's room)
  private _weather(d: IdlePageData, days: boolean): TemplateResult {
    const w = d.weather;
    if (!w) return html`<div class="part weather"></div>`;
    // (`low`: a day's low; `chance`: an hour's chance of rain / snow)
    const cell = (label: string, icon: string, temp: string, low?: string, chance = "") =>
      html`<div class="cell">
        <div class="label">${label}</div>
        ${icon ? html`<img alt="" src=${this._art(weatherArt(icon, true))} />` : html`<div class="noicon"></div>`}
        <div class="t">${degrees(temp)}</div>
        ${low !== undefined ? html`<div class="t low">${degrees(low)}</div>` : nothing}
        ${chance ? html`<div class="chance">${t("weather.chance", { chance })}</div>` : nothing}
      </div>`;
    return html`<div class="part weather">
      <div class="now">
        ${w.now.icon ? html`<img class="big-icon" alt="" src=${this._art(weatherArt(w.now.icon))} />` : nothing}
        <div class="temp">${degrees(w.now.temp)}</div>
        <div class="words">
          <div class="cond">${conditionWord(w.now.icon)}</div>
          <div class="hl">${highLow(w.now)}</div>
        </div>
      </div>
      ${w.hours.length ? html`<div class="strip">${w.hours.slice(0, HOURS).map((h) => cell(hourLabel(h.hour, this.hour12), h.icon, h.temp, undefined, h.chance))}</div>` : nothing}
      ${days && w.days.length ? html`<div class="strip">${w.days.slice(0, DAYS).map((x, i) => cell(dayLabel(x.wday, i === 0), x.icon, x.high, x.low))}</div>` : nothing}
    </div>`;
  }

  // the rest of today, then tomorrow - as many rows as fit
  private _calendar(d: IdlePageData): TemplateResult {
    if (!d.events) return html`<div class="part calendar"><div class="agenda"><div class="hint">${t("idle.pick_calendars")}</div></div></div>`;
    const rows = agenda(d.events, d.now, this.hour12).slice(0, this._rows);
    if (rows.length && rows[rows.length - 1].day) rows.pop(); // (a heading with nothing under it)
    return html`<div class="part calendar">
      <div class="agenda">
        ${rows.map((r) =>
          r.day
            ? html`<div class="row day">${r.day}</div>`
            : r.none
              ? html`<div class="row none">${t("idle.nothing_today")}</div>`
              : html`<div class="row">
                  <span class="dot" style="background:${CALENDAR_COLORS[r.event!.cal % CALENDAR_COLORS.length]}"></span>
                  <span class="when">${r.time}</span>
                  <span class="name">${eventName(r.event!, !d.timesOnly)}</span>
                </div>`,
        )}
      </div>
    </div>`;
  }

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      background: var(--rt-page);
      color: var(--rt-text);
      user-select: none;
      pointer-events: none;
    }
    .page {
      position: absolute;
      inset: 0;
      display: grid;
    }
    .page.alone {
      grid-template: 1fr / 1fr;
    }
    .page.big {
      grid-template: 1fr / 1fr 1fr;
    }
    .page.small {
      grid-template: auto 1fr / 1fr;
    }
    .clock {
      position: relative;
      inset: auto;
      min-width: 0;
      min-height: 0;
    }
    /* (the small clock: a line of its own height - the clock sizes itself by its box) */
    .page.small .clock {
      height: 68px;
    }
    .parts {
      display: grid;
      min-width: 0;
      min-height: 0;
      padding: 3cqmin 3cqmin 3cqmin 0;
      gap: 3cqmin;
      container-type: size;
    }
    .page.big.stacked .parts {
      grid-template: 2fr 3fr / 1fr;
    }
    .page.small .parts {
      padding: 0 4cqmin 4cqmin;
    }
    .page.small.n2 .parts {
      grid-template: 1fr / 1fr 1fr;
    }
    .page {
      container-type: size;
    }
    .part {
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      gap: 2cqmin;
      border-radius: 12px;
      background: var(--rt-tile);
      border: 1px solid var(--rt-tile-border);
      padding: 2.5cqmin 3cqmin;
      box-sizing: border-box;
    }
    /* (room to spare: the weather in the middle of its part, not at its top) */
    .part.weather {
      justify-content: center;
    }
    .now {
      display: flex;
      align-items: center;
      gap: 3cqmin;
    }
    .big-icon {
      width: 80px;
      height: 80px;
    }
    .temp {
      font-size: 44px;
      font-weight: 700;
    }
    .cond {
      font-size: 22px;
    }
    .hl {
      font-size: 16px;
      color: var(--rt-text-secondary);
    }
    .strip {
      display: flex;
      gap: 2px;
      padding-top: 6px;
      border-top: 1px solid var(--rt-tile-border);
      overflow: hidden;
    }
    .cell {
      flex: 1 1 0;
      min-width: 48px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
    }
    .cell img,
    .noicon {
      width: 40px;
      height: 40px;
    }
    .label,
    .t.low,
    .chance {
      font-size: 16px;
      color: var(--rt-text-secondary);
      white-space: nowrap;
    }
    .t {
      font-size: 16px;
      font-weight: 600;
    }
    .t.low {
      font-weight: 400;
    }
    .agenda {
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .row {
      height: ${ROW_PX_CSS};
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 20px;
      white-space: nowrap;
    }
    .row.day {
      font-size: 16px;
      font-weight: 600;
      color: var(--rt-text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .row.none,
    .hint {
      color: var(--rt-text-secondary);
    }
    .hint {
      font-size: 20px;
      white-space: normal;
    }
    .dot {
      flex: none;
      width: 12px;
      height: 12px;
      border-radius: 50%;
    }
    .when {
      flex: none;
      min-width: 5.2em;
      color: var(--rt-text-secondary);
    }
    .name {
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `;
}

if (!customElements.get("rt-idle-page")) customElements.define("rt-idle-page", RtIdlePage);
