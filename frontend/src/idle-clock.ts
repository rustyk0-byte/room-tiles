// MIRRORED: firmware/components/room_tiles/idle_clock.cpp - a change here
// must be made there too (the faces, their sizes and colors, the dates).
//
// The idle clock (docs/DESIGN.md "When idle"), over the whole page:
//   digital  the time, the weekday and date in the dashboard's language
//   analog   a dial, ticks and hands drawn in the theme's colors
//   theme    the theme's own face and hands (its clock.json: where the hands
//            turn, their pivots and lengths, where the date goes - the
//            pictures at their own sizes, turned and scaled here)
// An optional second hand (analog / theme). With Weather on the clock: the
// weather's icon and temperature - under the date (digital), above the
// middle (analog), where the theme's clock.json puts it (theme). It takes no taps itself: the
// idle layer (idle.ts) wakes the page on the first touch.
import { LitElement, css, html, nothing, svg, type PropertyValues, type TemplateResult } from "lit";
import { t } from "./i18n";
import { assetUrl, type ThemeName } from "./theme";
import { degrees, weatherArt, type ClockWeather } from "./weather";

/** `line`: the idle page's small clock - the time and the date on one line */
export type ClockFace = "digital" | "analog" | "theme" | "line";

/** The parts of now, in a time zone (undefined: the device's). */
export function timeParts(timeZone?: string, date = new Date()): { h: number; m: number; s: number; wday: number; mon: number; day: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", hour: "numeric", minute: "numeric", second: "numeric",
      weekday: "short", month: "numeric", day: "numeric",
    }).formatToParts(date);
    const get = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
    const wday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    return { h: +get("hour") % 24, m: +get("minute"), s: +get("second"), wday, mon: +get("month") - 1, day: +get("day") };
  } catch {
    return { h: date.getHours(), m: date.getMinutes(), s: date.getSeconds(), wday: date.getDay(), mon: date.getMonth(), day: date.getDate() };
  }
}

// "Sunday,Monday,..." -> the n-th
const nth = (list: string, n: number): string => list.split(",")[n] ?? "";

// MIRRORED: firmware/components/room_tiles/idle_clock.cpp (the dials' date) - a change here must be made there too.
/** "Sat 14" - the weekday's short name and the day (the dials') */
export function shortDate(p: { wday: number; day: number }): string {
  return `${nth(t("clock.weekdays_short"), p.wday)} ${p.day}`;
}

/** "Saturday, December 14" - the digital clock's */
export function longDate(p: { wday: number; mon: number; day: number }): string {
  return t("clock.date")
    .replace("{weekday}", nth(t("clock.weekdays"), p.wday))
    .replace("{month}", nth(t("clock.months"), p.mon))
    .replace("{day}", String(p.day));
}

interface ClockText {
  at?: [number, number];
  align?: "left" | "center" | "right";
  font?: "small" | "medium" | "large";
  color?: string;
}

// MIRRORED: custom_components/room_tiles/themes/fmt.py CLOCK_WEATHER_DEFAULT / CLOCK_WEATHER_ABOVE
// and firmware idle_clock.cpp - a change here must be made there too.
/** the weather's icon on a theme clock without its own size (420-px units) */
const WEATHER_ICON = 48;
/** a theme clock without a weather spot: this far above the middle */
const WEATHER_ABOVE = 70;

/** A theme's clock.json (docs/THEMES.md "Idle clock"), as the web build writes it. */
interface ThemeClock {
  center?: [number, number];
  hands?: Record<string, { pivot?: [number, number]; length?: number; at?: [number, number] }>;
  date?: ClockText;
  weather?: ClockText & { icon?: number };
  cap?: { at?: [number, number] };
  order?: string[];
}

const PIECES = ["face", "date", "weather", "hour", "minute", "second", "cap"];

// MIRRORED: firmware idle_clock.cpp build_theme_ (the order) - a change here must be made there too.
/** A clock.json order with the weather in it: where it says, else right
 *  after the date (no date: after the face). */
export function withWeather(order: string[]): string[] {
  if (order.includes("weather")) return order;
  const at = order.indexOf("date") >= 0 ? order.indexOf("date") : order.indexOf("face");
  return [...order.slice(0, at + 1), "weather", ...order.slice(at + 1)];
}

export class RtIdleClock extends LitElement {
  static properties = {
    face: {},
    seconds: { type: Boolean },
    theme: {},
    base: {},
    hour12: {},
    timeZone: {},
    weather: { attribute: false },
    _tick: { state: true },
    _weather: { state: true },
    _clock: { state: true },
    _sizes: { state: true },
    _box: { state: true },
  };
  face: ClockFace = "digital";
  seconds = false;
  theme?: ThemeName;
  /** the dashboard's pictures (staticBase()) */
  base = "";
  /** 12-hour with AM / PM; undefined: the language's way */
  hour12?: boolean;
  timeZone?: string;
  /** the weather now (Weather on the clock; null: off, or nothing to show) */
  weather: () => ClockWeather | null = () => null;
  private _tick = 0;
  private _weather: ClockWeather | null = null;
  /** the theme's clock (null: it has none / unreadable - the analog one) */
  private _clock?: ThemeClock | null;
  /** each theme picture's size in the 420 set's pixels */
  private _sizes: Record<string, [number, number]> = {};
  private _box = { w: 0, h: 0 };
  private _timer?: number;
  private _resize?: ResizeObserver;
  private _loaded?: string;

  connectedCallback(): void {
    super.connectedCallback();
    this._resize = new ResizeObserver(() => (this._box = { w: this.clientWidth, h: this.clientHeight }));
    this._resize.observe(this);
    // the minute (with a second hand: the second) - as the panel redraws
    this._timer = window.setInterval(() => {
      const p = timeParts(this.timeZone);
      const at = this.seconds && this.face !== "digital" ? (p.h * 60 + p.m) * 60 + p.s : p.h * 60 + p.m;
      if (at !== this._tick) this._tick = at;
      const w = this.weather();
      if (w?.icon !== this._weather?.icon || w?.temp !== this._weather?.temp) this._weather = w;
    }, 250);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.clearInterval(this._timer);
    this._resize?.disconnect();
  }

  protected willUpdate(changed: PropertyValues): void {
    if ((changed.has("face") || changed.has("theme") || changed.has("base")) && this.face === "theme") void this._loadTheme();
  }

  private _url(name: string): string {
    return assetUrl(this.base, name, this.theme);
  }

  /** The theme's clock.json and its pictures' sizes (the large set where it's sharper). */
  private async _loadTheme(): Promise<void> {
    const key = `${this.base}|${this.theme}`;
    if (this._loaded === key) return;
    this._loaded = key;
    this._clock = undefined;
    try {
      const res = await fetch(this._url("clock.json"));
      const clock = res.ok ? ((await res.json()) as ThemeClock) : null;
      if (!clock?.hands?.hour || !clock.hands.minute) throw new Error("no hands");
      const sizes: Record<string, [number, number]> = {};
      await Promise.all(
        ["clock_face", "clock_hour", "clock_minute", "clock_second", "clock_cap"].map(
          (n) =>
            new Promise<void>((done) => {
              const img = new Image();
              img.onload = () => ((sizes[n] = [img.naturalWidth, img.naturalHeight]), done());
              img.onerror = () => done();
              img.src = this._url(`ui/${n}.png`);
            }),
        ),
      );
      if (!sizes.clock_face || !sizes.clock_hour || !sizes.clock_minute) throw new Error("no pictures");
      if (this._loaded !== key) return;
      this._sizes = sizes;
      this._clock = clock;
    } catch {
      if (this._loaded === key) this._clock = null; // (its clock incomplete or unreadable: the analog one)
    }
  }

  protected render(): TemplateResult | typeof nothing {
    const p = timeParts(this.timeZone);
    if (this.face === "theme" && this._clock) return this._themeFace(this._clock, p);
    if (this.face === "theme" && this._clock === undefined) return nothing; // (loading)
    if (this.face === "digital") return this._digital(p);
    if (this.face === "line") return this._line(p);
    return this._analog(p);
  }

  // the time big, AM / PM beside it (12-hour), the date
  // MIRRORED: room-tiles-panel.ts _clockText (the top bar's time) - the same 12 / 24-hour rule
  private _digital(p: ReturnType<typeof timeParts>): TemplateResult {
    const h12 = this.hour12 ?? t("clock.hours12") === "1";
    const time = h12 ? `${p.h % 12 === 0 ? 12 : p.h % 12}:${String(p.m).padStart(2, "0")}` : `${String(p.h).padStart(2, "0")}:${String(p.m).padStart(2, "0")}`;
    return html`<div class="digital">
      <div class="time">${time}${h12 ? html`<span class="ampm">${p.h < 12 ? t("clock.am") : t("clock.pm")}</span>` : nothing}</div>
      <div class="date">${longDate(p)}</div>
      ${this._weather ? html`<div class="weather below">${this._weatherParts(this._weather)}</div>` : nothing}
    </div>`;
  }

  // MIRRORED: firmware/components/room_tiles/idle_clock.cpp show (LINE) - a change here must be made there too.
  // the small clock: the time (AM / PM) and the date on one line
  private _line(p: ReturnType<typeof timeParts>): TemplateResult {
    const h12 = this.hour12 ?? t("clock.hours12") === "1";
    const time = h12 ? `${p.h % 12 === 0 ? 12 : p.h % 12}:${String(p.m).padStart(2, "0")}` : `${String(p.h).padStart(2, "0")}:${String(p.m).padStart(2, "0")}`;
    return html`<div class="line">
      <span class="line-time">${time}${h12 ? html`<span class="ampm">${p.h < 12 ? t("clock.am") : t("clock.pm")}</span>` : nothing}</span>
      <span class="line-date">${longDate(p)}</span>
    </div>`;
  }

  /** The weather's icon (the theme's) and temperature. */
  private _weatherParts(w: ClockWeather, icon?: number): TemplateResult {
    const style = icon ? `width:${icon}px;height:${icon}px` : "";
    return html`${w.icon ? html`<img src=${this._url(`ui/${weatherArt(w.icon)}.png`)} style=${style} alt="" />` : nothing}<span>${degrees(w.temp)}</span>`;
  }

  // the dial: a ring in the tile colors, 12 ticks (the quarters longer), the
  // hands (a second hand in the accent color), a dot in the middle, the date under it
  private _analog(p: ReturnType<typeof timeParts>): TemplateResult {
    const s = Math.min(this._box.w, this._box.h) * 0.8;
    const r = 50;
    const at = (deg: number, k: number) => [50 + Math.sin((deg * Math.PI) / 180) * r * k, 50 - Math.cos((deg * Math.PI) / 180) * r * k];
    const hand = (deg: number, reach: number, width: number, cls: string) => {
      const [x, y] = at(deg, reach);
      return svg`<line class=${cls} x1="50" y1="50" x2=${x} y2=${y} stroke-width=${width} stroke-linecap="round" />`;
    };
    const k = 100 / Math.max(s, 1); // (the panel's pixel widths, at this dial's size)
    return html`<svg class="dial" style="width:${s}px;height:${s}px" viewBox="0 0 100 100">
      <circle class="ring" cx="50" cy="50" r=${50 - 1.5 * k} stroke-width=${3 * k} />
      ${Array.from({ length: 12 }, (_, i) => {
        const [x1, y1] = at(i * 30, i % 3 === 0 ? 0.78 : 0.86);
        const [x2, y2] = at(i * 30, 0.93);
        return svg`<line class=${i % 3 === 0 ? "tick" : "tick dim"} x1=${x1} y1=${y1} x2=${x2} y2=${y2} stroke-width=${(i % 3 === 0 ? 6 : 3) * k} stroke-linecap="round" />`;
      })}
      <text class="dial-date" x="50" y=${50 + r * 0.36} text-anchor="middle" dominant-baseline="middle">${shortDate(p)}</text>
      ${this._weather ? this._dialWeather(this._weather, 50 - r * 0.36, k) : nothing}
      ${hand((p.h % 12) * 30 + p.m * 0.5, 0.5, 12 * k, "hand")} ${hand(p.m * 6, 0.76, 7 * k, "hand")}
      ${this.seconds ? hand(p.s * 6, 0.84, 3 * k, "hand second") : nothing}
      <circle class="dot" cx="50" cy="50" r=${9 * k} />
    </svg>`;
  }

  // the weather above the middle (as the date under it, before the hands):
  // the icon left of the middle, the temperature right of it
  private _dialWeather(w: ClockWeather, y: number, k: number) {
    const icon = 56 * k; // (the panel's 56 px icon)
    return svg`${w.icon ? svg`<image href=${this._url(`ui/${weatherArt(w.icon)}.png`)} x=${50 - 4 * k - icon} y=${y - icon / 2} width=${icon} height=${icon} />` : nothing}
      <text class="dial-date dial-weather" x=${50 + 4 * k} y=${y} text-anchor="start" dominant-baseline="middle">${degrees(w.temp)}</text>`;
  }

  // the theme's own: its face centered, each hand's picture placed so its
  // pivot sits on its spot (the face's center unless the hand says) - turned
  // and scaled about that point
  private _themeFace(c: ThemeClock, p: ReturnType<typeof timeParts>): TemplateResult {
    const [fw, fh] = this._sizes.clock_face;
    // the face at most 80 % of the smaller side (the panel: its own pixels); clock.json in 420-px units
    const scale = Math.min(1.4, (Math.min(this._box.w, this._box.h) * 0.8) / fw);
    const k = (fw / 420) * scale;
    const size = (n: string): [number, number] => [(this._sizes[n]?.[0] ?? 0) * scale, (this._sizes[n]?.[1] ?? 0) * scale];
    const [cx, cy] = [(c.center?.[0] ?? 210) * k, (c.center?.[1] ?? 210) * k];
    const deg = { hour: (p.h % 12) * 30 + p.m * 0.5, minute: p.m * 6, second: p.s * 6 } as Record<string, number>;
    const piece = (name: string): TemplateResult | typeof nothing => {
      if (name === "face") return html`<img src=${this._url("ui/clock_face.png")} style="left:0;top:0;width:${fw * scale}px" alt="" />`;
      if (name === "date") {
        const d = c.date;
        if (!d) return nothing;
        const [x, y] = d.at ? [d.at[0] * k, d.at[1] * k] : [cx, cy + 60 * k];
        const shift = d.align === "left" ? "0" : d.align === "right" ? "-100%" : "-50%";
        const color = d.color?.startsWith("#") ? d.color : `var(--rt-${(d.color ?? "text").replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)})`;
        return html`<div class="theme-date ${d.font ?? "small"}" style="left:${x}px;top:${y}px;transform:translate(${shift},-50%);color:${color}">${shortDate(p)}</div>`;
      }
      if (name === "weather") {
        if (!this._weather) return nothing;
        const d = c.weather ?? {};
        const [x, y] = d.at ? [d.at[0] * k, d.at[1] * k] : [cx, cy - WEATHER_ABOVE * k];
        const shift = d.align === "left" ? "0" : d.align === "right" ? "-100%" : "-50%";
        const color = d.color?.startsWith("#") ? d.color : `var(--rt-${(d.color ?? "text").replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)})`;
        return html`<div class="weather theme-date ${d.font ?? "small"}" style="left:${x}px;top:${y}px;transform:translate(${shift},-50%);color:${color}">
          ${this._weatherParts(this._weather, (d.icon ?? WEATHER_ICON) * k)}
        </div>`;
      }
      if (name === "cap") {
        if (!c.cap || !this._sizes.clock_cap) return nothing;
        const [w, h] = size("clock_cap");
        const [x, y] = c.cap.at ? [c.cap.at[0] * k, c.cap.at[1] * k] : [cx, cy];
        return html`<img src=${this._url("ui/clock_cap.png")} style="left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px" alt="" />`;
      }
      const hj = c.hands?.[name];
      if (name === "second" && !this.seconds) return nothing;
      if (!hj || !this._sizes[`clock_${name}`]) {
        // (a theme without a second hand: a thin one in its accent color)
        if (name !== "second") return nothing;
        const reach = Math.min(fw, fh) * scale * 0.36;
        return html`<div class="thin-second" style="left:${cx - 1.5}px;top:${cy - reach}px;height:${reach}px;transform:rotate(${deg.second}deg)"></div>`;
      }
      const [w, h] = size(`clock_${name}`);
      const [px, py] = hj.pivot ? [hj.pivot[0] * k, hj.pivot[1] * k] : [w / 2, h];
      const [ax, ay] = hj.at ? [hj.at[0] * k, hj.at[1] * k] : [cx, cy];
      return html`<img
        src=${this._url(`ui/clock_${name}.png`)}
        style="left:${ax - px}px;top:${ay - py}px;width:${w}px;transform-origin:${px}px ${py}px;transform:rotate(${deg[name]}deg) scale(${hj.length ?? 1})"
        alt=""
      />`;
    };
    const order = withWeather(c.order?.length ? c.order : PIECES);
    return html`<div class="theme-face" style="width:${fw * scale}px;height:${fh * scale}px">${order.map(piece)}</div>`;
  }

  static styles = css`
    :host {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      container-type: size;
      background: var(--rt-page);
      color: var(--rt-text);
      user-select: none;
      pointer-events: none;
    }
    .digital {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2cqmin;
    }
    .time {
      font-size: min(28cqmin, 22cqw);
      font-weight: 300;
      line-height: 1;
      font-variant-numeric: tabular-nums;
    }
    .ampm {
      font-size: 0.18em;
      margin-left: 0.25em;
      color: var(--rt-text-secondary);
    }
    .date {
      font-size: min(5cqmin, 4cqw);
      color: var(--rt-text-secondary);
    }
    .line {
      display: flex;
      align-items: baseline;
      justify-content: center;
      gap: 0.6em;
      padding: 0.25em 0;
      font-size: 40px;
      white-space: nowrap;
    }
    .line-time {
      font-weight: 400;
      font-variant-numeric: tabular-nums;
    }
    .line-time .ampm {
      font-size: 0.5em;
    }
    .line-date {
      font-size: 0.6em;
      color: var(--rt-text-secondary);
    }
    .digital {
      position: relative;
    }
    /* (under the date, the time staying where it is) */
    .weather.below {
      position: absolute;
      top: 100%;
      left: 50%;
      transform: translateX(-50%);
      margin-top: 3cqmin;
      font-size: min(5cqmin, 4cqw);
      color: var(--rt-text-secondary);
    }
    .weather {
      display: flex;
      align-items: center;
      gap: 0.3em;
      white-space: nowrap;
    }
    .weather.below img {
      width: 1.9em;
      height: 1.9em;
    }
    .ring {
      fill: var(--rt-tile);
      stroke: var(--rt-tile-border);
    }
    .tick,
    .hand {
      stroke: var(--rt-text);
    }
    .tick.dim {
      stroke: var(--rt-text-secondary);
    }
    .hand.second {
      stroke: var(--rt-accent);
    }
    .dot {
      fill: var(--rt-accent);
    }
    .dial-date {
      fill: var(--rt-text-secondary);
      font-size: 6px;
    }
    .theme-face {
      position: relative;
    }
    .theme-face > * {
      position: absolute;
    }
    .theme-date.small {
      font-size: min(2.6cqmin, 18px);
    }
    .theme-date.medium {
      font-size: min(3.4cqmin, 24px);
    }
    .theme-date.large {
      font-size: min(4.6cqmin, 32px);
    }
    .thin-second {
      width: 3px;
      background: var(--rt-accent);
      transform-origin: 50% 100%;
    }
  `;
}

if (!customElements.get("rt-idle-clock")) customElements.define("rt-idle-clock", RtIdleClock);
