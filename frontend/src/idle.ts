// The page's idle layer: a panel's screen states on a tablet or a browser
// (core/screen-policy.ts decides; idle-settings.ts holds this device's
// settings). Over everything:
//   lit     nothing (the app: the Screen brightness)
//   dimmed  the page as it is, darker (the app: the idle brightness)
//   clock   the idle clock (idle-clock.ts), as dim
//   dark    black (the app: the lowest brightness too - an app can't switch
//           the screen off)
// As on a panel: a touch on a dark screen only wakes it, and a touch on the
// clock brings the page back once it's let go - neither reaches what's under it.
import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { ScreenPolicy, facts, type Lights, type Screen } from "./core/screen-policy";
import { host } from "./host/host";
import type { IdleSettings } from "./idle-settings";
import "./idle-page";
import type { IdlePageData } from "./idle-page";
import type { ThemeName } from "./theme";
import type { HomeAssistant } from "./types";

type Connection = HomeAssistant["connection"];

export class RtIdle extends LitElement {
  static properties = {
    settings: { attribute: false },
    connection: { attribute: false },
    theme: {},
    base: {},
    hour12: {},
    timeZone: {},
    hold: {},
    _screen: { state: true },
  };
  settings?: IdleSettings;
  /** the smart home's connection (its "disconnected" / "ready" events say
   *  when it's gone and back - the page then says it's connecting) */
  connection?: Connection;
  private connected = true;
  private _watched?: Connection;
  private _gone = (): void => ((this.connected = false), this._step());
  private _back = (): void => ((this.connected = true), this._step());
  theme?: ThemeName;
  base = "";
  hour12?: boolean;
  timeZone?: string;
  /** the followed room's lights now (Screen off when the following room lights are off) */
  lights: () => Lights = () => "unknown";
  /** a tile in view animates (Animations keep tiles visible) */
  animating: () => boolean = () => false;
  /** the idle settings are open (When idle) or a panel's remote control (a
   *  developer build): never idle under them - only Show now shows it
   *  MIRRORED: firmware board.h holds_idle - a change here must be made there too. */
  hold = false;
  /** the idle page's data now (idle-page.ts: the layout, the weather, the events) */
  page: () => IdlePageData | null = () => null;

  private _screen: Screen = "lit";
  private _policy = new ScreenPolicy();
  private _usedAt = performance.now();
  private _awaySince = 0;
  private _wasConnected = true;
  private _holding = false; // (a finger down on the clock or the dark cover)
  private _eatClickUntil = 0;
  private _timer?: number;
  private _brightness?: number | null;

  /** Show now (When idle): idle at once, until the next use. */
  showNow(): void {
    this._previewing = true;
    this._policy.showNow();
    this._step();
  }
  private _previewing = false;

  private _use = (): void => {
    this._previewing = false;
    this._usedAt = performance.now();
    this._policy.touched();
    this._step();
  };

  // every touch counts as use - except one on the cover, which counts once it's let go
  private _down = (e: Event): void => {
    if (this._covered()) {
      this._holding = true;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    this._use();
  };
  private _up = (e: Event): void => {
    if (!this._holding) return;
    this._holding = false;
    e.stopPropagation();
    e.preventDefault();
    this._eatClickUntil = performance.now() + 500;
    this._use();
  };
  private _click = (e: Event): void => {
    if (performance.now() < this._eatClickUntil || this._covered()) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener("pointerdown", this._down, true);
    window.addEventListener("pointerup", this._up, true);
    window.addEventListener("click", this._click, true);
    window.addEventListener("keydown", this._use, true);
    window.addEventListener("wheel", this._use, { capture: true, passive: true });
    this._timer = window.setInterval(() => this._step(), 1000);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("pointerdown", this._down, true);
    window.removeEventListener("pointerup", this._up, true);
    window.removeEventListener("click", this._click, true);
    window.removeEventListener("keydown", this._use, true);
    window.removeEventListener("wheel", this._use, true);
    window.clearInterval(this._timer);
    this._watched?.removeEventListener?.("disconnected", this._gone);
    this._watched?.removeEventListener?.("ready", this._back);
    this._watched = undefined;
    this._light(null);
  }

  protected willUpdate(): void {
    if (this.connection === this._watched) return;
    this._watched?.removeEventListener?.("disconnected", this._gone);
    this._watched?.removeEventListener?.("ready", this._back);
    this._watched = this.connection;
    this._watched?.addEventListener?.("disconnected", this._gone);
    this._watched?.addEventListener?.("ready", this._back);
    this.connected = true;
  }

  private _active(): boolean {
    const s = this.settings;
    return !!s && (this._previewing || (s.sleepS > 0 && (host().screen?.idleOk() ?? true)));
  }

  private _covered(): boolean {
    return this._screen === "clock" || this._screen === "dark";
  }

  private _step(): void {
    const s = this.settings;
    const now = performance.now();
    if (this.connected !== this._wasConnected) {
      this._wasConnected = this.connected;
      if (!this.connected) this._awaySince = now;
    }
    let screen: Screen = "lit";
    if (s && this._active()) {
      const clock = s.mode === "digital" || s.mode === "analog" || s.mode === "theme";
      screen = this._policy.step(
        facts({
          now,
          idleMs: this._holding ? 0 : now - this._usedAt,
          held: this.hold,
          sleepMs: s.sleepS * 1000,
          board: this.connected,
          away: !this.connected,
          awayMs: this.connected ? 0 : now - this._awaySince,
          room: s.lightsOff ? this.lights() : "unknown",
          clock,
          tiles: s.mode === "tiles",
          animating: s.animKeep && this.animating(),
        }),
      );
    }
    if (this._holding && screen !== "dark" && screen !== "clock") screen = this._screen; // (kept until let go)
    if (screen !== this._screen) this._screen = screen;
    this._applyBrightness();
  }

  /** The app's real brightness for what's shown (a browser: the cover's darkness instead). */
  private _applyBrightness(): void {
    const s = this.settings;
    if (!host().screen) return;
    if (!s || !this._active()) return this._light(null);
    const lit = s.brightness / 100;
    const dim = Math.min(s.idleBrightness, s.brightness) / 100;
    this._light(this._screen === "lit" ? lit : this._screen === "dark" ? 0 : dim);
  }

  private _light(level: number | null): void {
    if (level === this._brightness) return;
    this._brightness = level;
    host().screen?.brightness(level);
  }

  protected render(): TemplateResult | typeof nothing {
    const s = this.settings;
    if (!s || this._screen === "lit") return nothing;
    // a browser can't dim the screen itself: a cover as dark as the idle brightness asks
    const shade = host().screen ? 0 : 1 - Math.min(s.idleBrightness, s.brightness) / 100;
    if (this._screen === "dark") return html`<div class="cover dark"></div>`;
    const dimCover = shade > 0 ? html`<div class="shade" style="opacity:${shade}"></div>` : nothing;
    if (this._screen === "dimmed") return dimCover;
    return html`<div class="cover">
      <rt-idle-page
        .data=${this.page}
        .seconds=${s.seconds}
        .theme=${this.theme}
        .base=${this.base}
        .hour12=${this.hour12}
        .timeZone=${this.timeZone}
      ></rt-idle-page>
      ${dimCover}
    </div>`;
  }

  static styles = css`
    :host {
      position: fixed;
      inset: 0;
      z-index: 1000;
      pointer-events: none;
    }
    .cover {
      position: absolute;
      inset: 0;
      pointer-events: auto;
    }
    .dark,
    .shade {
      background: var(--rt-screen-off);
    }
    .shade {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
  `;
}

if (!customElements.get("rt-idle")) customElements.define("rt-idle", RtIdle);
