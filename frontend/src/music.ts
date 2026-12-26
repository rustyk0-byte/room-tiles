// The music tile: a media player's title and artist, play / pause and skip;
// a tap elsewhere opens <rt-music>, its volume and the whole title. What a
// player can do comes from its supported_features, which some players change
// as they go (Alexa: no pause while nothing plays) - always read now, never
// remembered. A button the player doesn't have is dimmed, never gone.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { dialogStyles, noSelectStyles } from "./ui";
import { host } from "./host/host";
import { t } from "./i18n";
import { musicPlaying } from "./music-state";
import type { HassEntity, HomeAssistant } from "./types";

// Home Assistant's MediaPlayerEntityFeature
const PAUSE = 1;
const VOLUME_SET = 4;
const PREVIOUS = 16;
const NEXT = 32;
const STOP = 4096;
const PLAY = 16384;

export type MusicButton = "play" | "pause" | "stop" | "next" | "previous";

export interface MusicView {
  playing: boolean;
  /** what's on (playing or paused): "" for nothing */
  title: string;
  artist: string;
  /** the big button: what a press does, and whether the player can */
  button: "play" | "pause" | "stop";
  canPress: boolean;
  canNext: boolean;
  canPrevious: boolean;
  /** 0-100; undefined: the player doesn't say */
  volume?: number;
  canVolume: boolean;
}

/** What a music tile shows. `playing`: the user's press until HA has it. */
export function musicView(st: HassEntity | undefined, playing = musicPlaying(st)): MusicView {
  const a = st?.attributes ?? {};
  const can = (f: number) => (Number(a.supported_features ?? 0) & f) !== 0;
  const text = (...keys: string[]) => keys.map((k) => a[k]).find((v) => typeof v === "string" && v.trim())?.trim() ?? "";
  const on = playing || musicPlaying(st) || st?.state === "paused";
  // a radio's song, else the station; a show's episode with its series
  const title = on ? text("media_title", "media_channel", "media_series_title", "app_name", "source") || t("music.playing") : "";
  const second = on ? text("media_artist", "media_album_artist", "media_series_title", "media_channel") : "";
  const button = !playing ? "play" : can(PAUSE) || !can(STOP) ? "pause" : "stop"; // (a live stream: stop)
  const level = Number(a.volume_level);
  return {
    playing,
    title,
    artist: second === title ? "" : second,
    button,
    canPress: can({ play: PLAY, pause: PAUSE, stop: STOP }[button]),
    canNext: on && can(NEXT),
    canPrevious: on && can(PREVIOUS),
    volume: a.volume_level != null && Number.isFinite(level) ? Math.round(level * 100) : undefined,
    canVolume: a.volume_level != null && Number.isFinite(level) && can(VOLUME_SET),
  };
}

/** The media_player action of a button. */
export const MUSIC_SERVICE: Record<MusicButton, string> = {
  play: "media_play",
  pause: "media_pause",
  stop: "media_stop",
  next: "media_next_track",
  previous: "media_previous_track",
};

const BUTTON_ICON: Record<MusicButton, string> = {
  play: "mdi:play",
  pause: "mdi:pause",
  stop: "mdi:stop",
  next: "mdi:skip-next",
  previous: "mdi:skip-previous",
};

/** One of the round buttons (the tile's and the dialog's). */
export function musicButton(what: MusicButton, name: string, enabled: boolean, cls: string, press: (what: MusicButton) => void): TemplateResult {
  const word = t(`music.${what}`);
  return html`<button
    class="mus ${cls}"
    data-music=${what}
    aria-label=${t("panel.what_name", { what: word, name })}
    title=${word}
    ?disabled=${!enabled}
    @click=${(e: Event) => {
      e.stopPropagation();
      press(what);
    }}
  >
    <ha-icon icon=${BUTTON_ICON[what]}></ha-icon>
  </button>`;
}

// ---- scrolling text ----------------------------------------------------------

/** A line still, then moving: seconds it stands, how fast it moves (tile
 *  design pixels a second) and the gap before the text comes round again. */
export const SCROLL_HOLD_S = 2;
export const SCROLL_SPEED = 40;
export const SCROLL_GAP = 48;

export interface ScrollLine {
  /** how far it moves: its text and the gap */
  distance: number;
  /** when it's back at its start (seconds into the round) */
  end: number;
}

/** How the lines of a tile scroll: only those wider than `room`; all start
 *  together, and the round starts over once the longest is through.
 *  undefined: everything fits. (Design pixels.) */
export function scrollPlan(widths: number[], room: number): { round: number; lines: (ScrollLine | undefined)[] } | undefined {
  const lines = widths.map((w) => {
    if (w <= room) return undefined;
    const distance = w + SCROLL_GAP;
    return { distance, end: SCROLL_HOLD_S + distance / SCROLL_SPEED };
  });
  const round = Math.max(...lines.map((l) => l?.end ?? 0));
  return round > 0 ? { round, lines } : undefined;
}

/** The title and artist: one line each, centered; a line that doesn't fit
 *  scrolls while `moving`, else it's cut with "…". Moved with transforms
 *  only (nothing is laid out or painted again while it moves), and started
 *  over only when the text or the room for it changes - not when HA merely
 *  repeats the same song. */
export class RtNowPlaying extends LitElement {
  static properties = {
    song: { attribute: false },
    by: { attribute: false },
    moving: { type: Boolean },
    _plan: { state: true },
  };
  declare song: string;
  declare by: string;
  declare moving: boolean;
  declare _plan?: ReturnType<typeof scrollPlan>;
  private _ro?: ResizeObserver;
  private _runs: Animation[] = [];
  private _shown = "";

  constructor() {
    super();
    this.song = "";
    this.by = "";
    this.moving = false;
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (typeof ResizeObserver !== "undefined") {
      this._ro = new ResizeObserver(() => this._measure());
      this._ro.observe(this);
    }
    this._shown = "";
    void document.fonts?.ready.then(() => this.isConnected && this._measure());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._ro?.disconnect();
    this._stop();
  }

  private _stop(): void {
    for (const r of this._runs) r.cancel();
    this._runs = [];
  }

  /** One design pixel here (the tile's --u), from the title's 24. */
  private _unit(): number {
    const line = this.renderRoot.querySelector(".title");
    return line ? parseFloat(getComputedStyle(line).fontSize) / 24 || 1 : 1;
  }

  private _measure(): void {
    const u = this._unit();
    const copies = [...this.renderRoot.querySelectorAll<HTMLElement>(".copy:first-child")];
    const widths = copies.map((c) => Math.ceil(c.getBoundingClientRect().width / u));
    const room = Math.ceil(this.clientWidth / u);
    const plan = this.moving && room > 0 ? scrollPlan(widths, room) : undefined;
    const key = JSON.stringify([this.song, this.by, u.toFixed(3), plan]);
    if (key === this._shown) return;
    this._shown = key;
    this._stop();
    this._plan = plan;
    void this.updateComplete.then(() => this._run(u));
  }

  private _run(u: number): void {
    const plan = this._plan;
    this._stop();
    if (!plan) return;
    this.renderRoot.querySelectorAll<HTMLElement>(".run").forEach((run, i) => {
      const l = plan.lines[i];
      if (!l || typeof run.animate !== "function") return;
      const away = { transform: `translateX(${-l.distance * u}px)` };
      this._runs.push(
        run.animate(
          [{ transform: "none" }, { transform: "none", offset: SCROLL_HOLD_S / plan.round }, { ...away, offset: l.end / plan.round }, { ...away, offset: 1 }],
          { duration: plan.round * 1000, iterations: Infinity },
        ),
      );
    });
  }

  protected updated(changed: PropertyValues): void {
    if (changed.has("song") || changed.has("by") || changed.has("moving")) this._measure();
  }

  protected render(): TemplateResult {
    return html`${[this.song, this.by].map((text, i) => {
      const far = !!this._plan?.lines[i];
      return html`<div class="line ${i ? "artist" : "title"} ${far ? "far" : ""}">
        <span class="run"><span class="copy">${text}</span>${far ? html`<span class="copy again" aria-hidden="true">${text}</span>` : nothing}</span>
      </div>`;
    })}`;
  }

  static styles = [
    noSelectStyles,
    css`
      :host {
        display: block;
        --u1: var(--u, 1px);
      }
      .line {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        text-align: center;
      }
      .title {
        font-size: calc(24 * var(--u1));
        line-height: calc(30 * var(--u1));
        height: calc(30 * var(--u1));
        font-weight: 700;
        color: var(--rt-text);
      }
      .artist {
        margin-top: calc(3 * var(--u1));
        font-size: calc(19 * var(--u1));
        line-height: calc(24 * var(--u1));
        height: calc(24 * var(--u1));
        color: var(--rt-text-secondary);
      }
      .far {
        text-align: left;
        text-overflow: clip;
      }
      .far .run {
        display: inline-block;
        will-change: transform;
      }
      .again {
        margin-left: calc(${SCROLL_GAP} * var(--u1));
      }
    `,
  ];
}

// ---- the dialog ----------------------------------------------------------------

const VOLUME_EVERY_MS = 500; // (sliding: at most this often - DESIGN.md "Sending changes to HA")
const VOLUME_HOLD_MS = 4000; // (the user's volume stays shown until HA reports it, or this long)

/** A player's dialog: the whole title, previous / play / skip, its volume;
 *  in Home Assistant also the HA Card (source, queue, speaker groups).
 *  Fires "music" {what} for a button (the panel sends it and holds it, as
 *  the tile's) and "close". */
export class RtMusic extends LitElement {
  static properties = {
    hass: { attribute: false },
    entity: {},
    name: {},
    playing: { type: Boolean },
    _volume: { state: true },
  };
  declare hass?: HomeAssistant;
  declare entity: string;
  declare name: string;
  declare playing: boolean;
  declare _volume?: number;
  private _sent?: number;
  private _sentAt = 0;
  private _sendTimer?: number;
  private _holdTimer?: number;

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._sendTimer !== undefined) this._send(); // (closed in mid-slide: the last value still goes)
    window.clearTimeout(this._holdTimer);
  }

  private _fire(name: string, detail?: object): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  private _send(): void {
    window.clearTimeout(this._sendTimer);
    this._sendTimer = undefined;
    if (this._volume === undefined || this._volume === this._sent) return;
    this._sent = this._volume;
    this._sentAt = Date.now();
    this.hass?.callService("media_player", "volume_set", { entity_id: this.entity, volume_level: this._volume / 100 });
  }

  /** The slider moves (`done`: let go): sent now and then, and at the end. */
  private _slide(value: number, done: boolean): void {
    this._volume = value;
    window.clearTimeout(this._holdTimer);
    if (done) {
      this._send();
      this._holdTimer = window.setTimeout(() => this._letGo(), VOLUME_HOLD_MS);
      return;
    }
    if (this._sendTimer !== undefined) return;
    this._sendTimer = window.setTimeout(() => this._send(), Math.max(0, this._sentAt + VOLUME_EVERY_MS - Date.now()));
  }

  private _letGo(): void {
    window.clearTimeout(this._holdTimer);
    this._volume = this._sent = undefined;
  }

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has("entity")) this._letGo();
    // (HA has it: its own value from here on)
    if (changed.has("hass") && this._volume !== undefined && this._volume === this._sent && this._sendTimer === undefined) {
      if (musicView(this.hass?.states[this.entity]).volume === this._volume) this._letGo();
    }
  }

  // MIRRORED: firmware/components/room_tiles/board_music.cpp open_music_ (its layout) - a change here must be made there too.
  protected render(): TemplateResult {
    const st = this.hass?.states[this.entity];
    const gone = !st || st.state === "unavailable";
    const v = musicView(st, this.playing);
    const volume = this._volume ?? v.volume;
    const press = (what: MusicButton) => this._fire("music", { what });
    const slide = (done: boolean) => (e: Event) => this._slide(Number((e.target as HTMLInputElement).value), done);
    return html`
      <div class="scrim"></div>
      <div class="dialog" role="dialog" aria-label=${this.name}>
        <div class="head">
          <div class="title">${this.name}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${() => this._fire("close")}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="what">
          <div class="song">${gone ? t(st ? "panel.unavailable" : "panel.not_found") : v.title || t("music.nothing")}</div>
          <div class="by">${v.artist}</div>
        </div>
        <div class="keys ${v.playing ? "on" : ""}">
          ${musicButton("previous", this.name, !gone && v.canPrevious, "side", press)}
          ${musicButton(v.button, this.name, !gone && v.canPress, "main", press)}
          ${musicButton("next", this.name, !gone && v.canNext, "side", press)}
        </div>
        <label class="volume ${gone || !v.canVolume ? "off" : ""}">
          <ha-icon icon="mdi:volume-high"></ha-icon>
          <input
            type="range"
            min="0"
            max="100"
            aria-label=${t("music.volume")}
            .value=${String(volume ?? 0)}
            ?disabled=${gone || !v.canVolume}
            @input=${slide(false)}
            @change=${slide(true)}
          />
          <span class="val">${volume === undefined ? "--" : `${volume}%`}</span>
        </label>
        ${host().moreInfo
          ? html`<button class="secondary card" title=${t("queue.ha_card_tip")} @click=${() => host().moreInfo?.(this, this.entity)}>${t("queue.ha_card")}</button>`
          : nothing /* (an app: no Home Assistant cards) */}
      </div>
    `;
  }

  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 460px;
      }
      .what {
        min-height: 84px;
      }
      .song {
        font-size: 24px;
        line-height: 1.25;
        font-weight: 700;
        overflow-wrap: anywhere;
      }
      .by {
        margin-top: 3px;
        font-size: 18px;
        color: var(--rt-text-secondary);
        overflow-wrap: anywhere;
      }
      .keys {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 22px;
        padding: 8px 0;
      }
      .mus {
        flex: none;
        width: 60px;
        height: 60px;
        padding: 0;
        border-radius: 50%;
        border: none;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--rt-button);
        color: var(--rt-text);
        --mdc-icon-size: 34px;
      }
      .mus.main {
        width: 84px;
        height: 84px;
        border: 3px solid var(--rt-music);
        color: var(--rt-music);
        --mdc-icon-size: 48px;
      }
      .on .mus.main {
        background: var(--rt-music);
        color: var(--rt-on-music);
      }
      .volume {
        display: flex;
        align-items: center;
        gap: 12px;
        --mdc-icon-size: 28px;
      }
      .volume.off {
        opacity: 0.45;
      }
      .volume input {
        flex: 1;
        min-width: 0;
        height: 48px;
        margin: 0;
        accent-color: var(--rt-music);
      }
      .val {
        min-width: 3.2em;
        text-align: right;
        font-size: 18px;
      }
      .card {
        align-self: center;
      }
    `,
  ];
}

if (!customElements.get("rt-now-playing")) customElements.define("rt-now-playing", RtNowPlaying);
if (!customElements.get("rt-music")) customElements.define("rt-music", RtMusic);
