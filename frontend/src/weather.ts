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

// MIRRORED: weather.py helper_entity / HELPER_PREFIX
export const HELPER_PREFIX = "sensor.room_tiles_weather_";

/** Room Tiles' own sensor for a weather entity: what its tile reads. */
export function helperEntity(weather: string): string {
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

/** A day of the forecast: "Today", else its weekday's first three letters
 *  (the clock's short date: idle-clock.ts shortDate). */
export function dayLabel(wday: number, first: boolean): string {
  if (first) return t("weather.today");
  const name = t("clock.weekdays").split(",")[wday] ?? "";
  return [...name].slice(0, 3).join("");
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
