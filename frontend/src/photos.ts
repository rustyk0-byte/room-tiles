// Room photos on the dashboard (docs/DESIGN.md "Room photos"):
// - <rt-photo-img>: a photo's picture (fetched with the user's sign-in, kept
//   for the page's life - a picture's name changes when it does);
// - <rt-area-photos>: an area's photos - add (with <rt-photo-crop>), rename,
//   order (the order a swipe goes through them), delete. Each acts at once,
//   like adding / ordering / deleting maps;
// - <rt-photo-crop>: a new photo's frame - in the panels' shape (1024 x 552:
//   what fills a panel's screen), moved and resized over it. The picture is
//   kept whole; the frame is data (PhotoData.crop) and a screen of another
//   shape shows it widened with the picture around it (viewBox).

import { LitElement, css, html, nothing } from "lit";
import { DialogPin } from "./dialog-pin";
import { t } from "./i18n";
import type { MapData } from "./map";
import type { HomeAssistant, PhotoData, RoomTilesDoc } from "./types";
import { dialogStyles, groupStyles, noSelectStyles, ScrollFades } from "./ui";

export const PHOTO_UPLOAD_URL = "/api/room_tiles/photo";
/** a panel's photo view: the screen below its top bar (photos.py PANEL) */
export const PHOTO_ASPECT = 1024 / 552;

/** `full` (the whole picture), `thumb`, `panel` or a screen's "<w>x<h>" */
export type PhotoSize = string;

const loaded = new Map<string, Promise<string>>();

/** The address of a photo's picture at a size. A sized picture shows the
 *  frame, so the frame is in its address: a new frame, a new address (the
 *  file view's answers are cached for good). */
export function photoPath(file: string, size: PhotoSize, crop?: readonly number[]): string {
  const frame = size !== "full" && crop ? `&frame=${crop.join("_")}` : "";
  return `${PHOTO_UPLOAD_URL}/${file}?size=${size}${frame}`;
}

/** A photo's picture as a URL an <img> can show (an object URL: the file
 *  view needs the user's sign-in). Fetched once per page. */
export function photoUrl(
  hass: HomeAssistant,
  file: string,
  size: PhotoSize = "full",
  crop?: readonly number[],
): Promise<string> {
  const key = photoPath(file, size, crop);
  let p = loaded.get(key);
  if (!p) {
    p = (async () => {
      if (!hass.fetchWithAuth) throw new Error("no sign-in");
      const res = await hass.fetchWithAuth(key);
      if (!res.ok) throw new Error(String(res.status));
      return URL.createObjectURL(await res.blob());
    })();
    p.catch(() => loaded.delete(key)); // (tried again next time)
    loaded.set(key, p);
  }
  return p;
}

/** The part of the picture (left, top, right, bottom) a screen of this
 *  shape shows: the frame, widened on its short side to the screen's shape
 *  with the picture around it (centered on the frame, moved to stay inside
 *  the picture); where the picture is too small, the frame trimmed evenly.
 *  MIRRORED in photos.py view_box. */
export function viewBox(
  size: readonly [number, number],
  crop: readonly [number, number, number, number],
  shape: readonly [number, number],
): [number, number, number, number] {
  const [w, h] = size;
  const [fx, fy, fw, fh] = crop[2] && crop[3] ? crop : [0, 0, w, h];
  const want = shape[0] / shape[1];
  let vw: number, vh: number;
  if (fw / fh < want) {
    // the screen is wider: widen
    vh = fh;
    vw = vh * want;
    if (vw > w) [vw, vh] = [w, w / want];
  } else {
    // taller: heighten
    vw = fw;
    vh = vw / want;
    if (vh > h) [vw, vh] = [h * want, h];
  }
  const left = Math.min(Math.max(fx + fw / 2 - vw / 2, 0), w - vw);
  const top = Math.min(Math.max(fy + fh / 2 - vh / 2, 0), h - vh);
  return [left, top, left + vw, top + vh];
}

/** A photo as the map view (<rt-map>) takes it, with `photo` set: the
 *  frame as its bounds, the photo's one marker layer, nothing drawn. The
 *  same object for the same photo (no redraw for nothing). */
const asMaps = new WeakMap<PhotoData, MapData>();
export function photoMap(p: PhotoData): MapData {
  let m = asMaps.get(p);
  if (!m) {
    const [x, y, w, h] = p.crop[2] && p.crop[3] ? p.crop : [0, 0, p.size[0], p.size[1]];
    m = {
      id: p.id,
      name: p.name,
      bounds: [x, y, x + w, y + h],
      ha_floor: null,
      generated: false,
      wall_width: 0,
      walls: [],
      windows: [],
      openings: [],
      shapes: [],
      zones: [],
      links: [],
      layers: [{ id: "house", name: "", min_zoom: 1 }],
    };
    asMaps.set(p, m);
  }
  return m;
}

/** An area's photos, in swipe order. */
export function areaPhotos(doc: RoomTilesDoc | undefined, area: string): PhotoData[] {
  return (doc?.photos ?? []).filter((p) => p.area === area);
}

/** The whole photo order with `area`'s photos in `order` (the others stay
 *  where they are - order_photos takes every photo). */
export function reorder(all: PhotoData[], area: string, order: string[]): string[] {
  const queue = [...order];
  return all.map((p) => (p.area === area ? queue.shift()! : p.id));
}

export class RtPhotoImg extends LitElement {
  static properties = {
    hass: { attribute: false },
    file: { type: String },
    size: { type: String },
    crop: { attribute: false },
    _src: { state: true },
  };

  hass?: HomeAssistant;
  file = "";
  size: PhotoSize = "thumb";
  crop?: readonly number[]; // (the photo's frame - a sized picture shows it)
  private _src = "";
  private _for = "";

  protected updated(): void {
    const key = photoPath(this.file, this.size, this.crop);
    if (!this.hass || !this.file || key === this._for) return;
    this._for = key;
    this._src = "";
    photoUrl(this.hass, this.file, this.size, this.crop).then(
      (src) => this._for === key && (this._src = src),
      () => undefined,
    );
  }

  render() {
    return this._src ? html`<img src=${this._src} alt="" draggable="false" />` : html`<div class="wait"></div>`;
  }

  static styles = css`
    :host {
      display: block;
      aspect-ratio: 1024 / 552;
      background: var(--rt-panel-dark);
      border-radius: 6px;
      overflow: hidden;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
  `;
}

export class RtAreaPhotos extends LitElement {
  protected readonly _scrollFades = new ScrollFades(this, ".list");
  readonly dialogPin = new DialogPin(this);
  static properties = {
    hass: { attribute: false },
    doc: { attribute: false },
    area: { type: String },
    _renaming: { state: true },
    _deleting: { state: true },
    _adding: { state: true },
    _busy: { state: true },
    _error: { state: true },
  };

  hass?: HomeAssistant;
  doc?: RoomTilesDoc;
  area = "";
  private _renaming?: string; // photo id being renamed
  private _deleting?: string; // photo id whose Delete was tapped once
  private _adding?: File; // a picture chosen: its crop is open
  private _busy = false;
  private _error = "";
  private _opened = Date.now();

  private get _photos(): PhotoData[] {
    return areaPhotos(this.doc, this.area);
  }

  private async _call(service: string, data: Record<string, unknown>): Promise<void> {
    this._busy = true;
    this._error = "";
    try {
      await this.hass!.callService("room_tiles", service, data);
    } catch (err) {
      this._error = (err as { message?: string })?.message ?? String(err);
    } finally {
      this._busy = false;
    }
  }

  private _move(i: number, by: number): void {
    const ids = this._photos.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    void this._call("order_photos", { order: reorder(this.doc?.photos ?? [], this.area, ids) });
  }

  private _rename(p: PhotoData, name: string): void {
    this._renaming = undefined;
    name = name.trim();
    if (name && name !== p.name) void this._call("set_photo", { photo: p.id, name });
  }

  private _delete(p: PhotoData): void {
    if (this._deleting !== p.id) {
      this._deleting = p.id;
      return;
    }
    this._deleting = undefined;
    void this._call("remove_photo", { photo: p.id });
  }

  private _choose(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // (the same file can be chosen again)
    if (file) this._adding = file;
  }

  private _close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  /** Place markers on the photo (the dashboard opens its editor). */
  private _markers(p: PhotoData): void {
    this.dispatchEvent(new CustomEvent("photo-markers", { detail: { photo: p.id, area: this.area } }));
  }

  private _scrimClick(): void {
    if (Date.now() - this._opened > 400) this._close();
  }

  render() {
    const a = this.doc?.areas.find((x) => x.id === this.area);
    if (!a) return nothing;
    const photos = this._photos;
    const admin = !!this.hass?.user?.is_admin && !!this.hass?.fetchWithAuth;
    return html`
      <div class="scrim" style="--z:30" @click=${this._scrimClick}></div>
      <div class="dialog" style="--z:30" role="dialog" aria-label=${t("photos.dialog")}>
        <div class="head">
          <div class="title">${t("photos.title", { area: a.short_name })}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="intro">${t("photos.intro")}</div>
        <div class="list">
          ${photos.length
            ? photos.map(
                (p, i) => html`<div class="photo">
                  <rt-photo-img .hass=${this.hass} .file=${p.file} .crop=${p.crop} size="thumb"></rt-photo-img>
                  <div class="names">
                    ${this._renaming === p.id
                      ? html`<input
                          .value=${p.name}
                          aria-label=${t("common.name")}
                          maxlength="40"
                          @keydown=${(e: KeyboardEvent) => {
                            if (e.key === "Enter") this._rename(p, (e.target as HTMLInputElement).value);
                            if (e.key === "Escape") this._renaming = undefined;
                          }}
                          @blur=${(e: Event) => this._rename(p, (e.target as HTMLInputElement).value)}
                        />`
                      : html`<button class="name" title=${t("common.edit_name", { name: p.name })} @click=${() => (this._renaming = p.id)}>
                          ${p.name}<ha-icon icon="mdi:pencil"></ha-icon>
                        </button>`}
                    <button class="markers" ?disabled=${this._busy} @click=${() => this._markers(p)}>
                      <ha-icon icon="mdi:map-marker-plus-outline"></ha-icon>${t("photos.markers")}
                    </button>
                  </div>
                  <div class="side">
                    <button class="mini" ?disabled=${i === 0 || this._busy} aria-label=${t("common.move_up")} @click=${() => this._move(i, -1)}><ha-icon icon="mdi:chevron-up"></ha-icon></button>
                    <button class="mini" ?disabled=${i === photos.length - 1 || this._busy} aria-label=${t("common.move_down")} @click=${() => this._move(i, 1)}><ha-icon icon="mdi:chevron-down"></ha-icon></button>
                    <button class="del ${this._deleting === p.id ? "again" : ""}" ?disabled=${this._busy} @click=${() => this._delete(p)}>
                      ${this._deleting === p.id ? t("photos.delete_again") : t("photos.delete")}
                    </button>
                  </div>
                </div>`,
              )
            : html`<div class="intro">${t("photos.none")}</div>`}
        </div>
        ${this._error ? html`<div class="warn">${this._error}</div>` : nothing}
        <div class="footer">
          ${admin
            ? html`<label class="add primary ${this._busy ? "busy" : ""}">
                <ha-icon icon="mdi:camera-plus"></ha-icon>${t("photos.add")}
                <input type="file" accept="image/jpeg,image/png,image/webp" @change=${this._choose} />
              </label>`
            : nothing}
          <button @click=${this._close}>${t("common.done")}</button>
        </div>
      </div>
      ${this._adding
        ? html`<rt-photo-crop
            .hass=${this.hass}
            .file=${this._adding}
            .area=${this.area}
            .defaultName=${t("photos.default_name", { area: a.short_name, n: photos.length + 1 })}
            @close=${() => (this._adding = undefined)}
          ></rt-photo-crop>`
        : nothing}
    `;
  }

  static styles = [
    noSelectStyles,
    groupStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 560px;
      }
      .list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .photo {
        display: grid;
        grid-template-columns: 120px 1fr auto;
        gap: 10px;
        align-items: center;
        padding: 8px;
        border-radius: 12px;
        background: var(--rt-panel-dark);
      }
      .name {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: none;
        border: none;
        color: var(--rt-text);
        font: inherit;
        padding: 10px 4px; /* (a 48 px tap area on the 7") */
        text-align: left;
        --mdc-icon-size: 16px;
      }
      .name ha-icon {
        color: var(--rt-text-secondary);
      }
      .names {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        min-width: 0;
      }
      .markers {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 44px; /* (the 7"'s touch size) */
        padding: 6px 10px;
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        color: var(--rt-text);
        border-radius: 8px;
        font: inherit;
        font-size: 0.85rem;
        cursor: pointer;
        --mdc-icon-size: 18px;
      }
      .names input {
        font: inherit;
        width: 100%;
        box-sizing: border-box;
        color: var(--rt-text);
        background: var(--rt-button);
        border: 1px solid var(--rt-tile-border);
        border-radius: 8px;
        padding: 8px;
      }
      .side {
        display: flex;
        gap: 4px;
        align-items: center;
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      .mini {
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        border-radius: 8px;
        padding: 2px;
        --mdc-icon-size: 22px;
      }
      .del {
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        border-radius: 8px;
        padding: 5px 9px;
        font-size: 0.85rem;
      }
      .del.again {
        color: var(--rt-heat-strong);
        border-color: currentColor;
      }
      .add {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-right: auto;
        cursor: pointer;
        --mdc-icon-size: 20px;
      }
      .add.busy {
        opacity: 0.5;
        pointer-events: none;
      }
      .add input {
        display: none;
      }
    `,
  ];
}

interface Frame {
  x: number; // left edge, a fraction of the picture's width
  y: number; // top edge, a fraction of its height
  w: number; // width, a fraction of its width (height follows: the panels' shape)
}

export class RtPhotoCrop extends LitElement {
  readonly dialogPin = new DialogPin(this);
  static properties = {
    hass: { attribute: false },
    file: { attribute: false },
    area: { type: String },
    defaultName: { type: String },
    _src: { state: true },
    _frame: { state: true },
    _name: { state: true },
    _busy: { state: true },
    _error: { state: true },
  };

  hass?: HomeAssistant;
  file?: File;
  area = "";
  defaultName = "";
  private _src = "";
  private _ratio = 1; // the picture's width / height (upright: browsers turn it by its EXIF)
  private _frame?: Frame;
  private _name?: string;
  private _busy = false;
  private _error = "";
  private _drag?: { mode: "move" | "nw" | "ne" | "sw" | "se"; x0: number; y0: number; f: Frame };

  connectedCallback(): void {
    super.connectedCallback();
    if (this.file) this._src = URL.createObjectURL(this.file);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._src) URL.revokeObjectURL(this._src);
  }

  /** the frame's height as a fraction of the picture's height */
  private _h(w: number): number {
    return (w * this._ratio) / PHOTO_ASPECT;
  }

  private _loaded(e: Event): void {
    const img = e.target as HTMLImageElement;
    this._ratio = img.naturalWidth / img.naturalHeight;
    // the largest frame, centered
    const w = Math.min(1, PHOTO_ASPECT / this._ratio);
    this._frame = { x: (1 - w) / 2, y: (1 - this._h(w)) / 2, w };
  }

  private _fit(f: Frame): Frame {
    const w = Math.min(Math.max(f.w, 0.08), 1, PHOTO_ASPECT / this._ratio);
    const h = this._h(w);
    return { w, x: Math.min(Math.max(f.x, 0), 1 - w), y: Math.min(Math.max(f.y, 0), 1 - h) };
  }

  private _down(e: PointerEvent, mode: "move" | "nw" | "ne" | "sw" | "se"): void {
    if (!this._frame) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    this._drag = { mode, x0: e.clientX, y0: e.clientY, f: { ...this._frame } };
  }

  private _move(e: PointerEvent): void {
    const d = this._drag;
    const box = this.renderRoot.querySelector(".stage img")?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = (e.clientX - d.x0) / box.width;
    const dy = (e.clientY - d.y0) / box.height;
    const f = d.f;
    if (d.mode === "move") {
      this._frame = this._fit({ ...f, x: f.x + dx, y: f.y + dy });
      return;
    }
    // a corner: resized in the panels' shape, the opposite corner staying put
    const right = d.mode === "ne" || d.mode === "se";
    const bottom = d.mode === "sw" || d.mode === "se";
    const byX = right ? dx : -dx;
    const byY = ((bottom ? dy : -dy) * PHOTO_ASPECT) / this._ratio; // (as a width change)
    let w = Math.min(Math.max(f.w + Math.max(byX, byY), 0.08), PHOTO_ASPECT / this._ratio, 1);
    const ax = right ? f.x : f.x + f.w; // the corner that stays
    const ay = bottom ? f.y : f.y + this._h(f.w);
    // (not past the picture's edges)
    w = Math.min(w, right ? 1 - ax : ax, ((bottom ? 1 - ay : ay) * PHOTO_ASPECT) / this._ratio);
    this._frame = { w, x: right ? ax : ax - w, y: bottom ? ay : ay - this._h(w) };
  }

  private _up(): void {
    this._drag = undefined;
  }

  private _close(): void {
    // Not bubbling: the photo list it sits in stays open (only the crop closes).
    this.dispatchEvent(new CustomEvent("close"));
  }

  private async _add(): Promise<void> {
    const f = this._frame;
    if (!f || !this.file || !this.hass?.fetchWithAuth) return;
    const name = (this._name ?? this.defaultName).trim();
    this._busy = true;
    this._error = "";
    try {
      const q = new URLSearchParams({
        name,
        area: this.area,
        crop: [f.x, f.y, f.w, this._h(f.w)].map((v) => v.toFixed(5)).join(","),
      });
      const res = await this.hass.fetchWithAuth(`${PHOTO_UPLOAD_URL}?${q}`, { method: "POST", body: this.file });
      const answer = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; error?: string; message?: string };
      if (answer.ok) return this._close();
      this._error =
        answer.error === "format" ? t("photos.err_format") : answer.error === "too_big" ? t("photos.err_too_big") : answer.message ?? t("photos.err");
    } catch {
      this._error = t("photos.err");
    } finally {
      this._busy = false;
    }
  }

  render() {
    const f = this._frame;
    const h = f ? this._h(f.w) : 0;
    return html`
      <div class="scrim" style="--z:40"></div>
      <div class="dialog" style="--z:40" role="dialog" aria-label=${t("photos.crop_title")}>
        <div class="head">
          <div class="title">${t("photos.crop_title")}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="intro">${t("photos.crop_intro")}</div>
        <div class="stage" @pointermove=${this._move} @pointerup=${this._up} @pointercancel=${this._up}>
          <img
            src=${this._src}
            alt=""
            draggable="false"
            @load=${this._loaded}
            @error=${() => (this._error = t("photos.err_format"))}
          />
          ${f
            ? html`<div
                class="frame"
                style="left:${f.x * 100}%;top:${f.y * 100}%;width:${f.w * 100}%;height:${h * 100}%"
                @pointerdown=${(e: PointerEvent) => this._down(e, "move")}
              >
                ${(["nw", "ne", "sw", "se"] as const).map(
                  (c) => html`<div class="corner ${c}" @pointerdown=${(e: PointerEvent) => this._down(e, c)}></div>`,
                )}
              </div>`
            : nothing}
        </div>
        <label class="field">
          <span>${t("common.name")}</span>
          <input
            .value=${this._name ?? this.defaultName}
            maxlength="40"
            @input=${(e: Event) => (this._name = (e.target as HTMLInputElement).value)}
          />
        </label>
        ${this._error ? html`<div class="warn">${this._error}</div>` : nothing}
        <div class="footer">
          <button ?disabled=${this._busy} @click=${this._close}>${t("common.cancel")}</button>
          <button class="primary" ?disabled=${this._busy || !f || !(this._name ?? this.defaultName).trim()} @click=${() => this._add()}>
            ${this._busy ? t("photos.adding") : t("photos.add")}
          </button>
        </div>
      </div>
    `;
  }

  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 760px;
      }
      .stage {
        position: relative;
        align-self: center;
        max-width: 100%;
        touch-action: none;
        line-height: 0;
      }
      .stage img {
        max-width: 100%;
        max-height: 52vh;
        display: block;
      }
      .frame {
        position: absolute;
        box-sizing: border-box;
        border: 2px solid var(--rt-text);
        /* (outside the frame: dimmed toward the page's color) */
        box-shadow: 0 0 0 100vmax color-mix(in srgb, var(--rt-page) 60%, transparent);
        cursor: move;
      }
      .corner {
        position: absolute;
        width: 44px; /* (the tap area; the dot drawn smaller) */
        height: 44px;
        margin: -22px;
      }
      .corner::after {
        content: "";
        position: absolute;
        inset: 13px;
        border-radius: 50%;
        background: var(--rt-text);
        border: 2px solid var(--rt-page);
      }
      .nw {
        left: 0;
        top: 0;
        cursor: nwse-resize;
      }
      .ne {
        right: 0;
        top: 0;
        cursor: nesw-resize;
      }
      .sw {
        left: 0;
        bottom: 0;
        cursor: nesw-resize;
      }
      .se {
        right: 0;
        bottom: 0;
        cursor: nwse-resize;
      }
      .stage {
        overflow: hidden;
      }
      .field {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .field input {
        flex: 1;
        font: inherit;
        color: var(--rt-text);
        background: var(--rt-button);
        border: 1px solid var(--rt-tile-border);
        border-radius: 8px;
        padding: 8px;
      }
    `,
  ];
}

if (!customElements.get("rt-photo-img")) customElements.define("rt-photo-img", RtPhotoImg);
if (!customElements.get("rt-area-photos")) customElements.define("rt-area-photos", RtAreaPhotos);
if (!customElements.get("rt-photo-crop")) customElements.define("rt-photo-crop", RtPhotoCrop);
