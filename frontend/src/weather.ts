// The weather tile's data and its forecast dialog (<rt-weather>). A weather
// tile's entity is the HA weather entity; what it shows comes from Room
// Tiles' own sensor for it (custom_components/room_tiles/weather.py - the
// texts are worked out there once, for the panels and the dashboard alike):
//   now:   "icon|temperature|high|low|unit"
//   hours: "hour,icon,temperature,chance;..."  (the next 12 hours; chance of
//          rain / snow in %, only on an hour whose icon shows it)
//   days:  "weekday,icon,high,low;..."   (today + 6 days; weekday 0 = Sunday)
//   credit: the weather provider's own line
// MIRRORED: firmware/components/room_tiles/board_weather.cpp - a change here must be made there too.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { dialogStyles, noSelectStyles } from "./ui";
import { assetUrl } from "./theme";
import { staticBase } from "./host/host";
import { t } from "./i18n";
import type { HomeAssistant } from "./types";

// MIRRORED: weather.py helper_entity / HELPER_PREFIX / HOME_WEATHER
export const HELPER_PREFIX = "sensor.room_tiles_weather_";
/** Home weather: the home's forecast with a sensor outside's temperature -
 *  the Home weather tile's entity and its own texts (Home Assistant homes). */
export const HOME_WEATHER = "sensor.room_tiles_home_weather";

/** Room Tiles' own sensor for a weather entity: what its tile reads (Home
 *  weather: its own sensor). */
export function helperEntity(weather: string): string {
  if (weather === HOME_WEATHER) return HOME_WEATHER;
  return HELPER_PREFIX + (weather.split(".", 2)[1] ?? weather);
}

export interface WeatherNow {
  icon: string;
  temp: string;
  high: string;
  low: string;
  unit: string;
}
export interface WeatherHour {
  hour: number;
  icon: string;
  temp: string;
  chance: string; // (the chance of rain / snow, % - "" for none)
}
export interface WeatherDay {
  wday: number;
  icon: string;
  high: string;
  low: string;
}

export function parseNow(s: unknown): WeatherNow {
  const [icon = "", temp = "", high = "", low = "", unit = ""] = String(s ?? "").split("|");
  return { icon, temp, high, low, unit };
}

export function parseHours(s: unknown): WeatherHour[] {
  return String(s ?? "")
    .split(";")
    .filter(Boolean)
    .map((e) => e.split(","))
    .filter((f) => f.length >= 3 && /^\d+$/.test(f[0]))
    .map(([h, icon, temp, chance = ""]) => ({ hour: Number(h), icon, temp, chance }));
}

export function parseDays(s: unknown): WeatherDay[] {
  return String(s ?? "")
    .split(";")
    .filter(Boolean)
    .map((e) => e.split(","))
    .filter((f) => f.length >= 4 && /^[0-6]$/.test(f[0]))
    .map(([w, icon, high, low]) => ({ wday: Number(w), icon, high, low }));
}

// MIRRORED: custom_components/room_tiles/weather.py ICONS / NIGHT / icon() and
// firmware/components/room_tiles/board_weather.cpp weather_icon_for - a change here must be made there too.
// HA's 15 conditions on Room Tiles' 12 icons (close ones share one)
const ICONS: Record<string, string> = {
  sunny: "sunny",
  "clear-night": "clear_night",
  partlycloudy: "partly_cloudy",
  cloudy: "cloudy",
  fog: "fog",
  rainy: "rainy",
  pouring: "rainy",
  snowy: "snowy",
  "snowy-rainy": "sleet",
  hail: "sleet",
  lightning: "lightning",
  "lightning-rainy": "lightning",
  windy: "windy",
  "windy-variant": "windy",
  exceptional: "exceptional",
};
const NIGHT: Record<string, string> = { sunny: "clear_night", partly_cloudy: "partly_cloudy_night" };

/** Room Tiles' icon for an HA condition ("" for none it knows); `night`: the sun is down. */
export function conditionIcon(condition: string | undefined, night = false): string {
  const name = ICONS[condition ?? ""] ?? "";
  return night ? (NIGHT[name] ?? name) : name;
}

// MIRRORED: weather.py _num (Python's round: a half to the even number) and board_weather.cpp whole_degrees
/** A temperature as a whole number ("" if it isn't one). */
export function wholeDegrees(v: unknown): string {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  if (!Number.isFinite(n)) return "";
  const r = Math.abs(n % 1) === 0.5 ? 2 * Math.round(n / 2) : Math.round(n);
  return String(r === 0 ? 0 : r); // (never "-0")
}

/** The idle clock's weather: its icon and temperature now. */
export interface ClockWeather {
  icon: string;
  temp: string;
}

// MIRRORED: firmware/components/room_tiles/idle_clock.cpp paint_weather_ - a change here must be made there too.
/** A weather entity's weather now, for the idle clock - read straight from
 *  the entity (its condition and temperature; night icons while sun.sun is
 *  below the horizon). null: no such entity, or it's unavailable. */
export function clockWeather(hass: HomeAssistant | undefined, entity: string): ClockWeather | null {
  const st = entity ? hass?.states[entity] : undefined;
  if (st && entity === HOME_WEATHER) {
    // (Home weather: its own text - the sensor outside's temperature, the night icons already in it)
    const now = parseNow(st.attributes?.now);
    return now.icon || now.temp ? { icon: now.icon, temp: now.temp } : null;
  }
  if (!st || st.state === "unavailable" || st.state === "unknown") return null;
  const night = hass?.states["sun.sun"]?.state === "below_horizon";
  return { icon: conditionIcon(st.state, night), temp: wholeDegrees(st.attributes?.temperature) };
}

/** "72°" - a temperature as shown ("--" when there's none). */
export function degrees(v: string): string {
  return v === "" ? "--" : `${v}°`;
}

/** An hour of the forecast: "3 PM" / "15:00" - the clock's 12 / 24-hour rule
 *  (room-tiles-panel.ts _clockText: HA's time format, else the language's). */
export function hourLabel(hour: number, hour12?: boolean): string {
  const h12 = hour12 ?? t("clock.hours12") === "1";
  if (!h12) return `${String(hour).padStart(2, "0")}:00`;
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour < 12 ? t("clock.am") : t("clock.pm")}`;
}

// MIRRORED: firmware/components/room_tiles/board_weather.cpp weather_day_ - a change here must be made there too.
/** A day of the forecast: "Today", else its weekday's short name - the
 *  language's own ("Thu", "Do", "Jue"; the clock's short date too:
 *  idle-clock.ts shortDate). */
export function dayLabel(wday: number, first: boolean): string {
  if (first) return t("weather.today");
  return t("clock.weekdays_short").split(",")[wday] ?? "";
}

/** "H 74°  L 62°" (empty without both). */
export function highLow(now: WeatherNow): string {
  return now.high && now.low ? t("weather.high_low", { high: now.high, low: now.low }) : "";
}

/** The condition's word ("Partly cloudy"), "" for none. */
export function conditionWord(icon: string): string {
  return icon ? t(`weather.${icon}`) : "";
}

// MIRRORED: firmware/components/room_tiles/board_weather.cpp WEATHER_ICONS (big / small / cell) - a change here must be made there too.
/** A weather icon's picture name ("" for none); `small`: its small picture
 *  (the forecast's rows - a theme may draw it apart from the big one; the
 *  build always makes it). */
export function weatherArt(icon: string, small = false): string {
  return icon ? `weather_${icon}${small ? "_s" : ""}` : "";
}

export class RtWeather extends LitElement {
  static properties = {
    hass: { attribute: false },
    entity: {},
    name: {},
    theme: {},
    hour12: { attribute: false },
  };
  declare hass?: HomeAssistant;
  declare entity: string;
  declare name: string;
  declare theme?: string;
  declare hour12?: boolean;

  private _close = () => {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  };

  private _art(icon: string, small = false): string {
    return assetUrl(staticBase(), `ui/${weatherArt(icon, small)}.png`, this.theme);
  }

  render(): TemplateResult {
    const a = this.hass?.states[helperEntity(this.entity)]?.attributes ?? {};
    const now = parseNow(a.now);
    const hours = parseHours(a.hours);
    const days = parseDays(a.days);
    const credit = typeof a.credit === "string" ? a.credit : "";
    return html`
      <div class="scrim"></div>
      <div class="dialog" role="dialog" aria-label=${this.name}>
        <div class="head">
          <div class="title">${this.name}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="now">
          ${now.icon ? html`<img class="big" alt="" src=${this._art(now.icon)} />` : nothing}
          <div class="temp">${degrees(now.temp)}</div>
          <div class="words">
            <div class="cond">${conditionWord(now.icon)}</div>
            <div class="hl">${highLow(now)}</div>
          </div>
        </div>
        ${hours.length
          ? html`<div class="strip hours">
              ${hours.map(
                (h) => html`<div class="cell">
                  <div class="label">${hourLabel(h.hour, this.hour12)}</div>
                  ${h.icon ? html`<img alt=${conditionWord(h.icon)} title=${conditionWord(h.icon)} src=${this._art(h.icon, true)} />` : html`<div class="noicon"></div>`}
                  <div class="t">${degrees(h.temp)}</div>
                  ${h.chance ? html`<div class="chance">${t("weather.chance", { chance: h.chance })}</div>` : nothing}
                </div>`,
              )}
            </div>`
          : nothing}
        ${days.length
          ? html`<div class="strip days">
              ${days.map(
                (d, i) => html`<div class="cell">
                  <div class="label">${dayLabel(d.wday, i === 0)}</div>
                  ${d.icon ? html`<img alt=${conditionWord(d.icon)} title=${conditionWord(d.icon)} src=${this._art(d.icon, true)} />` : html`<div class="noicon"></div>`}
                  <div class="t">${degrees(d.high)}</div>
                  <div class="t low">${degrees(d.low)}</div>
                </div>`,
              )}
            </div>`
          : nothing}
        ${credit ? html`<div class="credit">${credit}</div>` : nothing}
      </div>
    `;
  }

  // MIRRORED: firmware/components/room_tiles/board_weather.cpp open_weather_ (its layout) - a change here must be made there too.
  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 780px;
      }
      .now {
        display: flex;
        align-items: center;
        gap: 14px;
      }
      .big {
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
        overflow-x: auto;
        gap: 2px;
        padding: 8px 0;
        border-top: 1px solid var(--rt-tile-border);
      }
      .cell {
        flex: 1 0 56px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
      }
      .days .cell {
        flex-basis: 84px;
      }
      .cell img,
      .noicon {
        width: 40px;
        height: 40px;
      }
      .label {
        font-size: 16px;
        color: var(--rt-text-secondary);
        white-space: nowrap;
      }
      .t {
        font-size: 16px;
        font-weight: 600;
      }
      .chance {
        font-size: 16px;
        color: var(--rt-text-secondary);
      }
      .t.low {
        font-weight: 400;
        color: var(--rt-text-secondary);
      }
      .credit {
        font-size: 12px;
        color: var(--rt-text-secondary);
      }
    `,
  ];
}

if (!customElements.get("rt-weather")) customElements.define("rt-weather", RtWeather);
