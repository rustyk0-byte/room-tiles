// Room photos on the dashboard (docs/DESIGN.md "Room photos"):
// - <rt-photo-img>: a photo's picture (fetched with the user's sign-in, kept
//   for the page's life - a picture's name changes when it does);
// - <rt-photo-settings>: the Photo Editor's Photo settings - a photo's name,
//   area, place in its area's order (the order a swipe goes through them),
//   frame, delete. Each acts at once, like the map settings' layers;
// - <rt-photo-crop>: a new photo's frame, or a photo's frame changed - in
//   the panels' shape (1024 x 552: what fills a panel's screen), moved and
//   resized over it. The picture is kept whole; the frame is data
//   (PhotoData.crop) and a screen of another shape shows it widened with
//   the picture around it (viewBox).

import { LitElement, css, html, nothing } from "lit";
import { DialogPin } from "./dialog-pin";
import { t } from "./i18n";
import type { MapData } from "./map";
import type { HomeAssistant, PhotoData, RoomTilesDoc } from "./types";
import { dialogStyles, groupStyles, noSelectStyles } from "./ui";

export const PHOTO_UPLOAD_URL = "/api/room_tiles/photo";
/** a panel's photo view: the screen below its top bar (photos.py PANEL) */
export const PHOTO_ASPECT = 1024 / 552;

// MIRRORED: custom_components/room_tiles/const.py MAX_SHORT_NAME (ops.check_photo_name) - a change here must be made there too.
/** a photo name's length at most: a short name's (it's what tiles show) */
export const MAX_PHOTO_NAME = 15;

/** What's wrong with a photo name ("": nothing) - 1 to MAX_PHOTO_NAME
 *  characters, no other photo's (any case). `own`: the photo renamed. */
export function photoNameProblem(doc: RoomTilesDoc | undefined, name: string, own?: string): string {
  const n = name.split(/\s+/).filter(Boolean).join(" ");
  if (!n || n.length > MAX_PHOTO_NAME) return t("photos.name_length", { max: MAX_PHOTO_NAME });
  const k = n.toLocaleLowerCase();
  if ((doc?.photos ?? []).some((p) => p.id !== own && p.name.toLocaleLowerCase() === k)) return t("photos.name_taken");
  return "";
}

/** A new photo's name: the area's short name and a number - "Photo" and a
 *  number when that's too long or none is free - one no other photo has,
 *  1 to MAX_PHOTO_NAME characters (photoNameProblem). "": none (can't
 *  happen: fewer photos than numbers tried). */
export function freePhotoName(doc: RoomTilesDoc | undefined, area: string, from: number): string {
  const tidy = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");
  const tries = (doc?.photos?.length ?? 0) + 1; // (that many numbers: one is free)
  const start = Math.max(1, from);
  for (let n = start; n < start + tries; n++) {
    const name = tidy(t("photos.default_name", { area, n }));
    if (name.length > MAX_PHOTO_NAME) break; // (longer with every number)
    if (!photoNameProblem(doc, name)) return name;
  }
  for (let n = 1; n <= tries; n++) {
    const name = tidy(t("photos.default_generic", { n }));
    if (!photoNameProblem(doc, name)) return name;
  }
  return "";
}

/** The words for HA's refusal of a new photo (photos.py PhotoUploadView's
 *  "error"); anything else: that it couldn't be added. */
export function refusal(error: string | undefined, doc: RoomTilesDoc | undefined): string {
  switch (error) {
    case "format":
      return t("photos.err_format");
    case "too_big":
      return t("photos.err_too_big");
    case "full":
      return t("photos.full", { max: doc?.max_photos ?? 200 });
    case "area":
      return t("photos.err_area");
    default:
      return t("photos.err");
  }
}

/** The home has as many photos as it can have (HA's max_photos). */
export function photosFull(doc: RoomTilesDoc | undefined): boolean {
  return !!doc?.max_photos && (doc.photos?.length ?? 0) >= doc.max_photos;
}

/** `full` (the whole picture as stored), `thumb` (a list's), `tile` (a
 *  Photo tile's) - both of the frame - or `{ fit }`: the whole picture, at
 *  least `fit` px on its long side (HA sends the smallest of its own fixed
 *  sizes that is: photos.py FITS). */
export type PhotoSize = "full" | "thumb" | "tile" | { fit: number };

const loaded = new Map<string, Promise<string>>();

/** The address of a photo's picture at a size. A sized picture shows the
 *  frame, so the frame is in its address: a new frame, a new address (the
 *  file view's answers are cached for good). */
export function photoPath(file: string, size: PhotoSize, crop?: readonly number[]): string {
  if (typeof size === "object") return `${PHOTO_UPLOAD_URL}/${file}?fit=${Math.ceil(size.fit)}`;
  const frame = size !== "full" && crop ? `&frame=${crop.join("_")}` : "";
  return `${PHOTO_UPLOAD_URL}/${file}?size=${size}${frame}`;
}

/** How big (long side, px) a photo's picture needs to be for this screen
 *  to show its frame sharp: the frame fills at most the screen's long side
 *  (real pixels). The long side in any way the device is held - turning it
 *  never asks again. */
export function fitFor(
  photo: { size: readonly number[]; crop: readonly number[] },
  screenPx = Math.max(screen.width, screen.height) * (devicePixelRatio || 1),
): PhotoSize {
  const [w, h] = photo.size;
  const frameLong = Math.max(photo.crop[2] || w, photo.crop[3] || h);
  return { fit: Math.ceil((Math.max(w, h) * screenPx) / frameLong) };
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

export class RtPhotoSettings extends LitElement {
  readonly dialogPin = new DialogPin(this);
  static properties = {
    hass: { attribute: false },
    doc: { attribute: false },
    photo: { type: String },
    _deleting: { state: true },
    _busy: { state: true },
    _error: { state: true },
    _framing: { state: true },
  };

  hass?: HomeAssistant;
  doc?: RoomTilesDoc;
  photo = ""; // its id
  private _deleting = false; // Delete tapped once
  private _busy = false;
  private _error = "";
  private _framing = false; // Change the frame: the crop is open
  private _opened = Date.now();

  private get _p(): PhotoData | undefined {
    return this.doc?.photos?.find((p) => p.id === this.photo);
  }

  private async _call(service: string, data: Record<string, unknown>): Promise<boolean> {
    this._busy = true;
    this._error = "";
    try {
      await this.hass!.callService("room_tiles", service, data);
      return true;
    } catch (err) {
      this._error = (err as { message?: string })?.message ?? String(err);
      return false;
    } finally {
      this._busy = false;
    }
  }

  /** (not bubbling: the Photo Editor listens on this element) */
  private _emit(name: string, detail?: Record<string, unknown>): void {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  private _close(): void {
    this._emit("close");
  }

  private _scrimClick(): void {
    if (Date.now() - this._opened > 400) this._close();
  }

  private _rename(p: PhotoData, input: HTMLInputElement): void {
    const name = input.value.split(/\s+/).filter(Boolean).join(" ");
    if (name === p.name) return;
    const problem = photoNameProblem(this.doc, name, p.id);
    if (problem) {
      this._error = problem;
      input.value = p.name; // (as it was)
      return;
    }
    void this._call("set_photo", { photo: p.id, name });
  }

  /** Another area: the photo becomes that area's last (the Photo Editor follows it). */
  private async _setArea(p: PhotoData, area: string): Promise<void> {
    if (area !== p.area && (await this._call("set_photo", { photo: p.id, area }))) this._emit("area", { area });
  }

  private _move(list: PhotoData[], i: number, by: number): void {
    const ids = list.map((p) => p.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    void this._call("order_photos", { order: reorder(this.doc?.photos ?? [], list[0].area, ids) });
  }

  private async _delete(p: PhotoData): Promise<void> {
    if (!this._deleting) {
      this._deleting = true;
      return;
    }
    this._deleting = false;
    if (await this._call("remove_photo", { photo: p.id })) this._emit("removed");
  }

  render() {
    const p = this._p;
    if (!p) return nothing;
    const list = areaPhotos(this.doc, p.area);
    const i = list.findIndex((x) => x.id === p.id);
    return html`
      <div class="scrim" style="--z:30" @click=${this._scrimClick}></div>
      <div class="dialog" style="--z:30" role="dialog" aria-label=${t("photos.settings")}>
        <div class="head">
          <div class="title">${t("photos.settings")}</div>
          <button class="x" aria-label=${t("common.close")} title=${t("common.close")} @click=${this._close}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="top">
          <rt-photo-img .hass=${this.hass} .file=${p.file} .crop=${p.crop} size="thumb"></rt-photo-img>
          <button class="frame-btn" ?disabled=${this._busy} @click=${() => (this._framing = true)}>
            <ha-icon icon="mdi:crop"></ha-icon>${t("photos.frame")}
          </button>
        </div>
        <label class="field">
          <span>${t("common.name")}</span>
          <input
            .value=${p.name}
            maxlength=${MAX_PHOTO_NAME}
            @keydown=${(e: KeyboardEvent) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            @change=${(e: Event) => this._rename(p, e.target as HTMLInputElement)}
          />
        </label>
        <label class="field">
          <span>${t("common.area")}</span>
          <select ?disabled=${this._busy} @change=${(e: Event) => void this._setArea(p, (e.target as HTMLSelectElement).value)}>
            ${(this.doc?.areas ?? []).map((a) => html`<option value=${a.id} ?selected=${a.id === p.area}>${a.name}</option>`)}
          </select>
        </label>
        <div class="field">
          <span>${t("photos.order")}</span>
          <span class="order">
            <button class="mini" ?disabled=${i <= 0 || this._busy} aria-label=${t("photos.earlier")} title=${t("photos.earlier")} @click=${() => this._move(list, i, -1)}>
              <ha-icon icon="mdi:arrow-left"></ha-icon>
            </button>
            <span class="pos">${t("photos.position", { n: i + 1, total: list.length })}</span>
            <button
              class="mini"
              ?disabled=${i >= list.length - 1 || this._busy}
              aria-label=${t("photos.later")}
              title=${t("photos.later")}
              @click=${() => this._move(list, i, 1)}
            >
              <ha-icon icon="mdi:arrow-right"></ha-icon>
            </button>
          </span>
        </div>
        ${this._error ? html`<div class="warn">${this._error}</div>` : nothing}
        <div class="footer">
          <button class="del ${this._deleting ? "again" : ""}" ?disabled=${this._busy} @click=${() => void this._delete(p)}>
            <ha-icon icon="mdi:delete"></ha-icon>${this._deleting ? t("photos.delete_again") : t("photos.delete_photo")}
          </button>
          <button class="primary" @click=${this._close}>${t("common.done")}</button>
        </div>
      </div>
      ${this._framing ? html`<rt-photo-crop .hass=${this.hass} .photo=${p} @close=${() => (this._framing = false)}></rt-photo-crop>` : nothing}
    `;
  }

  static styles = [
    noSelectStyles,
    groupStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 520px;
      }
      .top {
        display: grid;
        grid-template-columns: 200px 1fr;
        gap: 12px;
        align-items: center;
      }
      .frame-btn,
      .del,
      .mini {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-height: 44px; /* (the 7"'s touch size) */
        padding: 6px 12px;
        border: 1px solid var(--rt-tile-border);
        background: var(--rt-button);
        color: var(--rt-text);
        border-radius: 8px;
        font: inherit;
        cursor: pointer;
        --mdc-icon-size: 20px;
      }
      .mini {
        min-width: 44px;
        padding: 0;
      }
      .del.again {
        color: var(--rt-heat-strong);
        border-color: currentColor;
      }
      .field {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .field > span:first-child {
        min-width: 64px;
      }
      .field input,
      .field select {
        flex: 1;
        min-height: 44px;
        font: inherit;
        color: var(--rt-text);
        background: var(--rt-button);
        border: 1px solid var(--rt-tile-border);
        border-radius: 8px;
        padding: 8px;
      }
      .order {
        display: inline-flex;
        align-items: center;
        gap: 10px;
      }
      .pos {
        min-width: 64px;
        text-align: center;
      }
      .footer {
        justify-content: space-between;
      }
      button:disabled {
        opacity: 0.5;
        cursor: default;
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
    photo: { attribute: false },
    doc: { attribute: false },
    area: { type: String },
    defaultName: { type: String },
    _src: { state: true },
    _frame: { state: true },
    _name: { state: true },
    _busy: { state: true },
    _error: { state: true },
  };

  hass?: HomeAssistant;
  /** a new photo's picture (Add photo) */
  file?: File;
  /** or a photo whose frame changes (Change the frame) */
  photo?: PhotoData;
  /** (the other photos' names: a new one is its own) */
  doc?: RoomTilesDoc;
  area = "";
  defaultName = "";
  private _src = "";
  private _ownSrc = false; // (made here from `file`: let go of when closed)
  private _ratio = 1; // the picture's width / height (upright: browsers turn it by its EXIF)
  private _frame?: Frame;
  private _name?: string;
  private _busy = false;
  private _error = "";
  private _drag?: { mode: "move" | "nw" | "ne" | "sw" | "se"; x0: number; y0: number; f: Frame };

  connectedCallback(): void {
    super.connectedCallback();
    if (this.file) {
      this._src = URL.createObjectURL(this.file);
      this._ownSrc = true;
    } else if (this.photo && this.hass) {
      photoUrl(this.hass, this.photo.file, fitFor({ size: this.photo.size, crop: [] })).then(
        (src) => (this._src = src),
        () => (this._error = t("photos.err")),
      );
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._src && this._ownSrc) URL.revokeObjectURL(this._src);
  }

  /** the frame's height as a fraction of the picture's height */
  private _h(w: number): number {
    return (w * this._ratio) / PHOTO_ASPECT;
  }

  private _loaded(e: Event): void {
    const img = e.target as HTMLImageElement;
    this._ratio = img.naturalWidth / img.naturalHeight;
    const p = this.photo;
    if (p && p.crop[2] && p.crop[3]) {
      // the photo's frame now
      this._frame = this._fit({ x: p.crop[0] / p.size[0], y: p.crop[1] / p.size[1], w: p.crop[2] / p.size[0] });
      return;
    }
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

  /** `photo`: the photo just added (its id). Not bubbling: the dialog or
   *  screen it sits in stays open (only the crop closes). */
  private _close(photo?: string): void {
    this.dispatchEvent(new CustomEvent("close", { detail: { photo } }));
  }

  /** Change the frame: the photo's crop, in its picture's pixels (inside it). */
  private async _reframe(): Promise<void> {
    const f = this._frame;
    const p = this.photo;
    if (!f || !p || !this.hass) return;
    const [W, H] = p.size;
    const x = Math.min(W - 1, Math.max(0, Math.round(f.x * W)));
    const y = Math.min(H - 1, Math.max(0, Math.round(f.y * H)));
    const crop = [x, y, Math.max(1, Math.min(W - x, Math.round(f.w * W))), Math.max(1, Math.min(H - y, Math.round(this._h(f.w) * H)))];
    this._busy = true;
    this._error = "";
    try {
      await this.hass.callService("room_tiles", "set_photo", { photo: p.id, crop });
      this._close();
    } catch (err) {
      this._error = (err as { message?: string })?.message ?? t("photos.err");
    } finally {
      this._busy = false;
    }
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
      const answer = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; photo?: string; error?: string; message?: string };
      if (answer.ok) return this._close(answer.photo);
      this._error = refusal(answer.error, this.doc);
    } catch {
      this._error = t("photos.err");
    } finally {
      this._busy = false;
    }
  }

  render() {
    const f = this._frame;
    const h = f ? this._h(f.w) : 0;
    const framing = !!this.photo; // (Change the frame - not adding)
    // (said only once the user typed: the suggested name is always fine)
    const nameProblem = framing || this._name === undefined ? "" : photoNameProblem(this.doc, this._name);
    const title = framing ? t("photos.frame") : t("photos.crop_title");
    return html`
      <div class="scrim" style="--z:40"></div>
      <div class="dialog" style="--z:40" role="dialog" aria-label=${title}>
        <div class="head">
          <div class="title">${title}</div>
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
        ${framing
          ? nothing
          : html`<label class="field">
              <span>${t("common.name")}</span>
              <input
                .value=${this._name ?? this.defaultName}
                maxlength=${MAX_PHOTO_NAME}
                @input=${(e: Event) => (this._name = (e.target as HTMLInputElement).value)}
              />
            </label>`}
        ${this._error || nameProblem ? html`<div class="warn">${this._error || nameProblem}</div>` : nothing}
        <div class="footer">
          <button ?disabled=${this._busy} @click=${this._close}>${t("common.cancel")}</button>
          ${framing
            ? html`<button class="primary" ?disabled=${this._busy || !f} @click=${() => this._reframe()}>${t("common.save_changes")}</button>`
            : html`<button class="primary" ?disabled=${this._busy || !f || !!photoNameProblem(this.doc, this._name ?? this.defaultName)} @click=${() => this._add()}>
                ${this._busy ? t("photos.adding") : t("photos.add")}
              </button>`}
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
if (!customElements.get("rt-photo-settings")) customElements.define("rt-photo-settings", RtPhotoSettings);
if (!customElements.get("rt-photo-crop")) customElements.define("rt-photo-crop", RtPhotoCrop);

/** "No room for more photos": Add photo at the most a home can have - said
 *  before a picture is chosen (HA refuses one past it too). */
export class RtPhotosFull extends LitElement {
  readonly dialogPin = new DialogPin(this);
  static properties = { max: { type: Number } };
  max = 0;
  private _opened = Date.now();

  private _close(): void {
    this.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
  }

  render() {
    return html`
      <div class="scrim" style="--z:40" @click=${() => Date.now() - this._opened > 400 && this._close()}></div>
      <div class="dialog" style="--z:40" role="alertdialog" aria-label=${t("photos.full_title")}>
        <div class="head">
          <div class="title">${t("photos.full_title")}</div>
          <button class="x" aria-label=${t("common.close")} @click=${() => this._close()}><ha-icon icon="mdi:close"></ha-icon></button>
        </div>
        <div class="intro">${t("photos.full", { max: this.max })}</div>
        <div class="footer">
          <span class="grow"></span>
          <button class="primary" @click=${() => this._close()}>${t("common.ok")}</button>
        </div>
      </div>
    `;
  }

  static styles = [
    noSelectStyles,
    dialogStyles,
    css`
      :host {
        --dialog-w: 420px;
      }
      .grow {
        flex: 1;
      }
    `,
  ];
}

if (!customElements.get("rt-photos-full")) customElements.define("rt-photos-full", RtPhotosFull);
