// <rt-remote>: remote control of a panel - a DEVELOPER BUILD ONLY (the
// integration's DEV_BUILD: remote.py; the panel built with ROOM_TILES_REMOTE=1).
// The panel's screen, live (room_tiles/remote_watch: a picture each time it
// changes, a few a second at most), and one pointer on it sent to the panel
// as a finger (room_tiles/remote_input: press, moves - at most every MOVE_MS -
// and lift, in the panel's own pixels). A press held still is said again
// every HOLD_MS, so the panel never takes it for a lost lift.

import { LitElement, css, html } from "lit";
import type { HomeAssistant } from "./types";
import { t } from "./i18n";

const MOVE_MS = 50;
const HOLD_MS = 3000;
const RATE_WINDOW_MS = 3000;

type Touch = ["d" | "m" | "u", number, number];

interface WatchMsg {
  connected?: boolean;
  frame?: string;
  mime?: string;
  w?: number;
  h?: number;
  seq?: number;
  bytes?: number;
}

/** Where a pointer is on the panel's screen (its pixels), from where it is on
 *  the picture showing it - clamped to the screen. */
export function panelPoint(
  box: { left: number; top: number; width: number; height: number },
  w: number,
  h: number,
  clientX: number,
  clientY: number,
): [number, number] {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
  if (box.width <= 0 || box.height <= 0) return [0, 0];
  return [clamp(((clientX - box.left) / box.width) * w, w - 1), clamp(((clientY - box.top) / box.height) * h, h - 1)];
}

/** Pictures a second and KB a second over the last few seconds. */
export class Rate {
  private _seen: [number, number][] = [];

  add(now: number, bytes: number): void {
    this._seen.push([now, bytes]);
    this._trim(now);
  }

  private _trim(now: number): void {
    while (this._seen.length && now - this._seen[0][0] > RATE_WINDOW_MS) this._seen.shift();
  }

  read(now: number): { fps: number; kb: number } {
    this._trim(now);
    const secs = RATE_WINDOW_MS / 1000;
    const bytes = this._seen.reduce((sum, [, b]) => sum + b, 0);
    return { fps: Math.round((this._seen.length / secs) * 10) / 10, kb: Math.round(bytes / 1024 / secs) };
  }
}

export class RtRemote extends LitElement {
  static properties = {
    hass: { attribute: false },
    panel: { type: String },
    name: { type: String },
    _connected: { state: true },
    _src: { state: true },
  };

  hass?: HomeAssistant;
  panel = "";
  name = "";
  private _connected?: boolean;
  private _src = "";
  private _w = 0;
  private _h = 0;
  private _rate = new Rate();
  private _unsub?: () => Promise<void>;
  private _tick?: number;
  // the pointer: down, where it last was sent, where it is (not sent yet)
  private _down = false;
  private _sent: [number, number] = [0, 0];
  private _at?: [number, number];
  private _moveTimer?: number;
  private _holdTimer?: number;
  private _chain: Promise<unknown> = Promise.resolve();

  connectedCallback(): void {
    super.connectedCallback();
    void this._watch();
    window.addEventListener("keydown", this._onKey);
    this._tick = window.setInterval(() => this.requestUpdate(), 1000); // (the rates)
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("keydown", this._onKey);
    window.clearInterval(this._tick);
    if (this._down) this._lift();
    void this._unsub?.();
    this._unsub = undefined;
  }

  private async _watch(): Promise<void> {
    const conn = this.hass?.connection;
    if (!conn || !this.panel) return;
    this._unsub = await conn.subscribeMessage<WatchMsg>((m) => this._message(m), {
      type: "room_tiles/remote_watch",
      panel: this.panel,
    });
    if (!this.isConnected) void this._unsub?.(); // (closed while it was starting)
  }

  private _message(m: WatchMsg): void {
    if (m.connected !== undefined) this._connected = m.connected;
    if (m.frame && m.w && m.h) {
      this._w = m.w;
      this._h = m.h;
      this._src = `data:${m.mime ?? "image/jpeg"};base64,${m.frame}`;
      this._rate.add(Date.now(), m.bytes ?? 0);
    }
  }

  private _onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") this._close();
  };

  private _close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  /** Touches to the panel, in order (one at a time). */
  private _send(events: Touch[]): void {
    const conn = this.hass?.connection;
    if (!conn?.sendMessagePromise) return;
    this._chain = this._chain
      .then(() => conn.sendMessagePromise!({ type: "room_tiles/remote_input", panel: this.panel, events }))
      .catch(() => undefined); // (the panel gone: the status line says so)
  }

  private _point(e: PointerEvent): [number, number] {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return panelPoint(box, this._w, this._h, e.clientX, e.clientY);
  }

  private _press(e: PointerEvent): void {
    if (!e.isPrimary || e.button !== 0 || this._down || !this._w) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this._down = true;
    this._sent = this._point(e);
    this._send([["d", ...this._sent]]);
    this._holdTimer = window.setInterval(() => this._send([["m", ...this._sent]]), HOLD_MS);
  }

  private _move(e: PointerEvent): void {
    if (!this._down || !e.isPrimary) return;
    const p = this._point(e);
    if (p[0] === this._sent[0] && p[1] === this._sent[1]) return;
    this._at = p;
    this._moveTimer ??= window.setTimeout(() => this._sendMove(), MOVE_MS);
  }

  private _sendMove(): void {
    window.clearTimeout(this._moveTimer);
    this._moveTimer = undefined;
    if (!this._at) return;
    this._sent = this._at;
    this._at = undefined;
    this._send([["m", ...this._sent]]);
  }

  private _release(e: PointerEvent): void {
    if (!this._down || !e.isPrimary) return;
    this._lift();
  }

  private _lift(): void {
    this._sendMove(); // (where it ended, first)
    window.clearInterval(this._holdTimer);
    this._down = false;
    this._send([["u", ...this._sent]]);
  }

  render() {
    const { fps, kb } = this._rate.read(Date.now());
    const status =
      this._connected === false
        ? t("remote.offline")
        : this._src
          ? t("remote.rate", { fps: String(fps), kb: String(kb) })
          : t("remote.waiting");
    return html`
      <div class="remote" role="dialog" aria-label=${t("remote.title")}>
        <div class="bar">
          <span class="title">${t("remote.title")}: ${this.name}</span>
          <span class="status ${this._connected === false ? "off" : ""}">${status}</span>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}>
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>
        <div class="screen">
          ${this._src
            ? html`<img
                class=${this._connected === false ? "off" : ""}
                src=${this._src}
                alt=""
                draggable="false"
                @pointerdown=${this._press}
                @pointermove=${this._move}
                @pointerup=${this._release}
                @pointercancel=${this._release}
                @lostpointercapture=${this._release}
              />`
            : html`<div class="msg">${this._connected === false ? t("remote.not_connected") : t("remote.waiting")}</div>`}
        </div>
      </div>
    `;
  }

  static styles = css`
    .remote {
      position: fixed;
      inset: 0;
      z-index: 60;
      display: flex;
      flex-direction: column;
      background: var(--rt-page);
      color: var(--rt-text);
    }
    .bar {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 6px 8px 6px 16px;
      min-height: 52px;
      box-sizing: border-box;
    }
    .title {
      font-weight: 600;
    }
    .status {
      flex: 1;
      font-size: 0.9rem;
      opacity: 0.8;
    }
    .status.off {
      color: var(--rt-vac-attention);
      opacity: 1;
    }
    button.x {
      width: 48px;
      height: 48px;
      border: none;
      border-radius: 50%;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    .screen {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 8px 8px;
    }
    img {
      /* (its own shape: the box is the picture - a pointer maps straight to the panel's pixels) */
      max-width: 100%;
      max-height: 100%;
      touch-action: none;
      user-select: none;
      -webkit-user-drag: none;
      cursor: crosshair;
      image-rendering: auto;
    }
    img.off {
      opacity: 0.4;
    }
    .msg {
      max-width: 480px;
      text-align: center;
      opacity: 0.85;
    }
  `;
}

if (!customElements.get("rt-remote")) customElements.define("rt-remote", RtRemote);
