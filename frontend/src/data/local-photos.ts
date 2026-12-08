// Room photos' pictures for a house kept on this device (data/local-shared.ts)
// - made and kept as Home Assistant's Room Tiles makes and keeps them
// (photos.py): a new photo's picture upright, at most ORIGINAL_MAX px a side,
// a JPEG without the original's metadata, named by its content; the smaller
// sizes made from it once, kept beside it.
//
// MIRRORED: custom_components/room_tiles/photos.py process, file_name,
// new_id, read, delete - a change on one side must be made on the other too
// (the numbers: core/pictures.ts).
import { pyRound } from "../core/model";
import { MAX_PIXELS, MAX_UPLOAD, ORIGINAL_MAX, PANEL_QUALITY, QUALITY, SIZES, cropBox, fitSize, viewBox } from "../core/pictures";

/** Where a house's pictures are kept: files by name. */
export interface PhotoFiles {
  /** a file's bytes (null: none) */
  read(name: string): Promise<Blob | null>;
  write(name: string, data: Blob): Promise<void>;
  /** (none: nothing to do) */
  remove(name: string): Promise<void>;
  /** every file's name */
  list(): Promise<string[]>;
  /** an address the page can show a file from as it is (the app: the file
   *  itself); none: read, then an object URL */
  url?(name: string): Promise<string>;
}

/** Pictures in memory (the browser, tests). */
export function memoryPhotos(): PhotoFiles & { files: Map<string, Blob> } {
  const files = new Map<string, Blob>();
  return {
    files,
    read: async (name) => files.get(name) ?? null,
    write: async (name, data) => void files.set(name, data),
    remove: async (name) => void files.delete(name),
    list: async () => [...files.keys()],
  };
}

/** A picture opened to draw from: upright (its EXIF orientation applied). */
export interface Picture {
  width: number;
  height: number;
  /** the part `box` (left, top, right, bottom) at `out` px (width, height),
   *  on white (a see-through picture), as a JPEG */
  draw(box: readonly number[], out: readonly [number, number], quality: number): Promise<Blob>;
  close(): void;
}

/** Opens pictures (the browser's own decoder and encoder; tests: a stand-in).
 *  Throws when it can't read the file. */
export interface PictureCodec {
  open(data: Blob): Promise<Picture>;
}

/** The browser's: decoded upright, drawn in sRGB (the page's color space). */
export const browserCodec: PictureCodec = {
  async open(data) {
    const bmp = await createImageBitmap(data, { imageOrientation: "from-image" });
    return {
      width: bmp.width,
      height: bmp.height,
      async draw(box, [w, h], quality) {
        const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
        const g = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (!g) throw new Error("no canvas");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, w, h);
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = "high";
        g.drawImage(bmp, box[0], box[1], box[2] - box[0], box[3] - box[1], 0, 0, w, h);
        // (baseline JPEG: the panels' decoder reads only that; no metadata)
        if (canvas instanceof HTMLCanvasElement) {
          return new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("no JPEG"))), "image/jpeg", quality));
        }
        return canvas.convertToBlob({ type: "image/jpeg", quality });
      },
      close: () => bmp.close(),
    };
  },
};

// ---- a new photo's picture (photos.py process) ----------------------------------

type Format = "jpeg" | "png" | "webp";

/** A picture file's format and size from its first bytes (0 x 0: size not
 *  found there); null: not a format Room Tiles reads (JPEG, PNG, WebP). */
export function sniff(b: Uint8Array): { format: Format; width: number; height: number } | null {
  const u16 = (i: number) => (b[i] << 8) | b[i + 1];
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le = (i: number, n: number) => {
    let v = 0;
    for (let k = n - 1; k >= 0; k--) v = v * 256 + b[i + k];
    return v;
  };
  const text = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    // (the frame header: after the APPn segments - EXIF, its thumbnail...)
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) break;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { format: "jpeg", width: u16(i + 7), height: u16(i + 5) };
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
        i += 2;
        continue;
      }
      if (m === 0xd9 || m === 0xda) break;
      i += 2 + u16(i + 2);
    }
    return { format: "jpeg", width: 0, height: 0 };
  }
  if (b.length >= 24 && text(0, "\x89PNG\r\n\x1a\n") && text(12, "IHDR")) return { format: "png", width: u32(16), height: u32(20) };
  if (b.length >= 16 && text(0, "RIFF") && text(8, "WEBP")) {
    if (text(12, "VP8X") && b.length >= 30) return { format: "webp", width: le(24, 3) + 1, height: le(27, 3) + 1 };
    if (text(12, "VP8L") && b.length >= 25) {
      const bits = le(21, 4);
      return { format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    if (text(12, "VP8 ") && b.length >= 30) return { format: "webp", width: le(26, 2) & 0x3fff, height: le(28, 2) & 0x3fff };
    return { format: "webp", width: 0, height: 0 };
  }
  return null;
}

/** A new photo's picture to keep: the JPEG (the whole picture), its size,
 *  the frame in its pixels (x, y, width, height); or why not: "format" (not
 *  a picture Room Tiles reads) / "too_big". `crop`: the frame chosen, as
 *  fractions (core/pictures.ts cropBox). */
export async function processPhoto(
  raw: Blob,
  crop: readonly number[] | null,
  codec: PictureCodec = browserCodec,
): Promise<{ jpeg: Blob; size: [number, number]; frame: [number, number, number, number] } | "format" | "too_big"> {
  if (raw.size > MAX_UPLOAD) return "too_big";
  // (its size known before it's decoded: a "decompression bomb" is never opened)
  const head = sniff(new Uint8Array(await raw.slice(0, 256 * 1024).arrayBuffer()));
  if (!head) return "format";
  if (head.width * head.height > MAX_PIXELS) return "too_big";
  let pic: Picture;
  try {
    pic = await codec.open(raw);
  } catch {
    return "format";
  }
  try {
    const { width: w, height: h } = pic;
    if (w * h > MAX_PIXELS) return "too_big";
    const k = Math.max(w, h) > ORIGINAL_MAX ? ORIGINAL_MAX / Math.max(w, h) : 1;
    const size: [number, number] = k < 1 ? [Math.max(1, pyRound(w * k)), Math.max(1, pyRound(h * k))] : [w, h];
    const jpeg = await pic.draw([0, 0, w, h], size, QUALITY);
    const [l, t, r, b] = cropBox(size[0], size[1], crop);
    return { jpeg, size, frame: [l, t, r - l, b - t] };
  } catch {
    return "format";
  } finally {
    pic.close();
  }
}

/** A new photo's id (photos.py new_id). */
export function newPhotoId(): string {
  const b = crypto.getRandomValues(new Uint8Array(4));
  return `photo_${[...b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** A picture's file name: the photo's id and its content's (photos.py file_name). */
export async function photoFileName(photoId: string, jpeg: Blob): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await jpeg.arrayBuffer()));
  return `${photoId}-${[...hash.slice(0, 4)].map((x) => x.toString(16).padStart(2, "0")).join("")}.jpg`;
}

/** A picture's name without ".jpg": its smaller sizes' names start with it. */
const stemOf = (file: string) => file.replace(/\.jpg$/, "");
/** the picture a file belongs to (itself, or one of its sizes'): "" none */
export function pictureOf(name: string): string {
  const m = /^([a-z0-9_]+-[0-9a-f]{8})(?:-[0-9a-z_-]+)?\.jpg$/.exec(name);
  return m ? `${m[1]}.jpg` : "";
}

// ---- the sizes (photos.py read) ---------------------------------------------------

/** What the dashboard asks for (shared-data.ts PhotoPicture). */
export type PictureSize = "full" | "thumb" | "tile" | { fit: number };

/** A photo's picture at a size, made once and kept beside it: its file name
 *  (the picture itself for `full` and for a fit no smaller than it). */
export async function sized(
  files: PhotoFiles,
  photo: { file: string; size: readonly number[]; crop: readonly number[] },
  size: PictureSize,
  codec: PictureCodec = browserCodec,
): Promise<string> {
  const stem = stemOf(photo.file);
  let name: string, make: (pic: Picture) => Promise<Blob>, tag = "";
  if (typeof size === "object") {
    const fit = fitSize(size.fit, photo.size);
    if (fit === null) return photo.file;
    name = `${stem}-fit${fit}.jpg`;
    make = (pic) => {
      const k = fit / Math.max(pic.width, pic.height);
      return pic.draw([0, 0, pic.width, pic.height], [Math.max(1, pyRound(pic.width * k)), Math.max(1, pyRound(pic.height * k))], PANEL_QUALITY);
    };
  } else if (size === "full") {
    return photo.file;
  } else {
    const shape = SIZES[size];
    tag = `${shape[0]}x${shape[1]}`;
    name = `${stem}-${tag}-${photo.crop.join("_")}.jpg`;
    make = (pic) => pic.draw(viewBox([pic.width, pic.height], photo.crop as [number, number, number, number], shape), shape, PANEL_QUALITY);
  }
  if (await files.read(name)) return name;
  const src = await files.read(photo.file);
  if (!src) throw new Error(`no picture '${photo.file}'`);
  const pic = await codec.open(src);
  try {
    await files.write(name, await make(pic));
  } finally {
    pic.close();
  }
  if (tag) {
    // (an older frame's)
    for (const old of await files.list()) if (old !== name && old.startsWith(`${stem}-${tag}-`)) await files.remove(old);
  }
  return name;
}

/** A picture and its sizes gone (photos.py delete). */
export async function removePicture(files: PhotoFiles, file: string): Promise<void> {
  for (const name of await files.list()) if (pictureOf(name) === file) await files.remove(name);
}
