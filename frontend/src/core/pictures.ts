// A photo's picture as the apps' own homes keep it (Google Home; Apple Home
// once it comes) - the same as Home Assistant's: the whole picture, upright,
// at most ORIGINAL_MAX px a side, a baseline JPEG; the frame chosen in the
// panels' shape; the smaller sizes made from it.
//
// MIRRORED: custom_components/room_tiles/photos.py (PANEL, ORIGINAL_MAX,
// QUALITY, PANEL_QUALITY, MAX_UPLOAD, MAX_PIXELS, SIZES, FITS, crop_box,
// view_box, fit_size) - a change on one side must be made on the other too
// (tests/vectors/house_photos.json checks crop_box).

import { pyRound } from "./model";

/** a panel's photo view: the screen below its top bar - the frame's shape */
export const PANEL: readonly [number, number] = [1024, 552];
/** px, the kept picture's longer side at most */
export const ORIGINAL_MAX = 2560;
/** the kept picture's JPEG quality (0-1) */
export const QUALITY = 0.85;
/** the smaller sizes' */
export const PANEL_QUALITY = 0.8;
/** a new photo's file at most */
export const MAX_UPLOAD = 16 * 1024 * 1024;
/** a new photo's pixels at most (refuses a "decompression bomb") */
export const MAX_PIXELS = 60_000_000;
/** the framed sizes (width, height) */
export const SIZES: Readonly<Record<string, readonly [number, number]>> = {
  thumb: [480, 259],
  tile: [364, 404],
  panel: PANEL,
  "176x208": [176, 208],
  "144x128": [144, 128],
};
/** the whole picture with its long side this many px (the photo view's) */
export const FITS = [1280, 1920] as const;

/** The frame chosen (x, y, width, height as fractions of the upright
 *  picture; null: the largest centered one) as a pixel box (left, top,
 *  right, bottom) with exactly the panels' shape - trimmed evenly on the
 *  side that's too long, kept inside the picture. */
export function cropBox(w: number, h: number, crop: readonly number[] | null): [number, number, number, number] {
  const [cx, cy, cw, ch] = crop ? crop.map((v) => Math.min(Math.max(v, 0), 1)) : [0, 0, 1, 1];
  let bx = cx * w,
    by = cy * h;
  let bw = Math.max(1, Math.min(cw * w, w - bx)),
    bh = Math.max(1, Math.min(ch * h, h - by));
  const want = PANEL[0] / PANEL[1];
  if (bw / bh > want) {
    // too wide
    const nw = bh * want;
    bx += (bw - nw) / 2;
    bw = nw;
  } else {
    // too tall
    const nh = bw / want;
    by += (bh - nh) / 2;
    bh = nh;
  }
  const iw = Math.min(w, Math.max(1, pyRound(bw))),
    ih = Math.min(h, Math.max(1, pyRound(bh))); // (start and size rounded: the shape stays)
  const ix = Math.min(Math.max(0, pyRound(bx)), w - iw),
    iy = Math.min(Math.max(0, pyRound(by)), h - ih);
  return [ix, iy, ix + iw, iy + ih];
}

/** The part of the picture (left, top, right, bottom) a screen of this
 *  shape shows: the frame, widened on its short side to the screen's shape
 *  with the picture around it (centered on the frame, moved to stay inside
 *  the picture); where the picture is too small, the frame trimmed evenly.
 *  MIRRORED: photos.py view_box. */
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

/** The whole picture's size for a fit: the smallest of FITS at least `need`
 *  px (and smaller than the picture); null: the picture as kept. */
export function fitSize(need: number, size: readonly number[]): number | null {
  for (const fit of FITS) if (fit >= need && fit < Math.max(size[0], size[1])) return fit;
  return null;
}
