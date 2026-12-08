// Room photos in a house kept on this device: their pictures made, kept,
// sized, deleted, exported and imported as Home Assistant's Room Tiles does
// it (photos.py) - the drawing done by a stand-in codec.
import { describe, expect, it } from "vitest";
import { cropBox } from "../core/pictures";
import { EXPORT_DOC, LocalHouse, STORE_KEY, STORE_MINOR, STORE_VERSION, emptyHouse, memoryStore, parseHouse } from "./local-shared";
import { memoryPhotos, pictureOf, processPhoto, sniff, sized, type PictureCodec } from "./local-photos";
import { SharedDataError, type SharedDoc } from "./shared-data";
import { makeZip, readZip } from "./zip";

const AREA = {
  id: "kitchen", name: "Kitchen", floor: null, short_name: "Kitchen", review: false, hidden: false,
  lights: null, lights_exclude: [], tiles: { "5x2": Array(10).fill(null), "6x3": Array(18).fill(null) },
  filled: true, light_entity: true, layout: null, edited: [],
};
const house = (): SharedDoc => ({ ...emptyHouse(), areas: [structuredClone(AREA)] as SharedDoc["areas"] });
const text = (data: unknown) => JSON.stringify({ version: STORE_VERSION, minor_version: STORE_MINOR, key: STORE_KEY, data });

/** a PNG's first bytes: its size */
function png(w: number, h: number): Blob {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return new Blob([b]);
}

/** The stand-in: reads a PNG's size (or a picture it drew: JSON); draws JSON. */
function codec(): PictureCodec & { opened: number } {
  const c = {
    opened: 0,
    async open(data: Blob) {
      c.opened++;
      const b = new Uint8Array(await data.arrayBuffer());
      let w: number, h: number;
      if (b[0] === 0x89) [w, h] = [new DataView(b.buffer).getUint32(16), new DataView(b.buffer).getUint32(20)];
      else if (b[0] === 0x7b) ({ w, h } = JSON.parse(new TextDecoder().decode(b)));
      else throw new Error("can't read it");
      return {
        width: w,
        height: h,
        draw: async (box: readonly number[], out: readonly [number, number], q: number) =>
          new Blob([JSON.stringify({ w: out[0], h: out[1], box: box.map((v) => Math.round(v)), q })], { type: "image/jpeg" }),
        close() {},
      };
    },
  };
  return c;
}

const json = async (b: Blob | null) => JSON.parse(await b!.text());

describe("a new photo's picture (photos.py process)", () => {
  it("reads a picture's format and size from its first bytes", async () => {
    expect(sniff(new Uint8Array(await png(4000, 3000).arrayBuffer()))).toEqual({ format: "png", width: 4000, height: 3000 });
    // a JPEG: the frame header after an APP1 segment
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2, 0xff, 0xc2, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 0, 0, 0]);
    expect(sniff(jpeg)).toEqual({ format: "jpeg", width: 4000, height: 3000 });
    // WebP: lossy, lossless, extended
    const webp = (chunk: string, body: number[]) => new Uint8Array([...new TextEncoder().encode(`RIFF\0\0\0\0WEBP${chunk}`), ...body]);
    expect(sniff(webp("VP8 ", [0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0xa0, 0x0f, 0xb8, 0x0b]))).toEqual({ format: "webp", width: 4000, height: 3000 });
    const bits = (4000 - 1) | ((3000 - 1) << 14);
    expect(sniff(webp("VP8L", [0, 0, 0, 0, 0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, bits >>> 24]))).toEqual({ format: "webp", width: 4000, height: 3000 });
    expect(sniff(webp("VP8X", [0, 0, 0, 0, 0, 0, 0, 0, 0x9f, 0x0f, 0, 0xb7, 0x0b, 0]))).toEqual({ format: "webp", width: 4000, height: 3000 });
    // what Room Tiles doesn't read (GIF, HEIC, text)
    for (const t of ["GIF89a........", "\0\0\0\x18ftypheic", "hello"]) expect(sniff(new TextEncoder().encode(t))).toBeNull();
  });

  it("kept whole, at most 2560 px a side, its frame in the panels' shape", async () => {
    const got = await processPhoto(png(4000, 3000), [0.5, 0, 0.5, 1], codec());
    if (typeof got === "string") throw new Error(got);
    expect(got.size).toEqual([2560, 1920]);
    const [l, t, r, b] = cropBox(2560, 1920, [0.5, 0, 0.5, 1]);
    expect(got.frame).toEqual([l, t, r - l, b - t]);
    expect(await json(got.jpeg)).toEqual({ w: 2560, h: 1920, box: [0, 0, 4000, 3000], q: 0.85 });
    // (small: its own size)
    expect((await processPhoto(png(800, 600), [0, 0, 1, 1], codec())) as { size: number[] }).toMatchObject({ size: [800, 600] });
  });

  it("refused: not a picture it reads, too many pixels, too big a file", async () => {
    expect(await processPhoto(new Blob(["hello"]), null, codec())).toBe("format");
    expect(await processPhoto(png(10000, 10000), null, codec())).toBe("too_big");
    expect(await processPhoto(new Blob([new Uint8Array(17 * 1024 * 1024)]), null, codec())).toBe("too_big");
    const broken: PictureCodec = { open: () => Promise.reject(new Error("broken")) };
    expect(await processPhoto(png(800, 600), null, broken)).toBe("format");
  });
});

describe("photos in a house kept on this device", () => {
  const open = async (data: SharedDoc = house()) => {
    const store = memoryStore(text(data));
    const c = codec();
    const h = await LocalHouse.open(store, { codec: c });
    return { store, c, h, sd: h.shared() };
  };

  it("a new photo: its picture kept by its content's name, the photo the last of its area's", async () => {
    const { store, h, sd } = await open();
    const docs: SharedDoc[] = [];
    sd.subscribe({ data: (d) => docs.push(d) });
    const pid = await sd.addPhoto(png(4000, 3000), { area: "kitchen", name: "  Big   Window ", crop: [0, 0, 1, 1] });
    expect(pid).toMatch(/^photo_[0-9a-f]{8}$/);
    const p = h.data.photos![0];
    expect(p).toMatchObject({ id: pid, name: "Big Window", size: [2560, 1920], area: "kitchen", markers: [], tiles: [] });
    expect(p.file).toMatch(new RegExp(`^${pid}-[0-9a-f]{8}\\.jpg$`));
    expect([...store.photos.files.keys()]).toEqual([p.file]);
    expect((parseHouse(store.text!) as { data: SharedDoc }).data.photos).toEqual([p]);
    expect(docs.at(-1)!.photos).toEqual([p]);
    // the same picture again: the same content, another photo - its own file
    const again = await sd.addPhoto(png(4000, 3000), { area: "kitchen", name: "Window 2", crop: [0, 0, 1, 1] });
    expect(h.data.photos!.map((x) => x.id)).toEqual([pid, again]);
    expect(store.photos.files.size).toBe(2);
  });

  it("refused with photos.py's words - before the picture is made; nothing kept", async () => {
    const { store, c, sd } = await open();
    await sd.addPhoto(png(800, 600), { area: "kitchen", name: "Window", crop: [0, 0, 1, 1] });
    const tries: [Blob, string, string, string][] = [
      [png(800, 600), "kitchen", "", "name"],
      [png(800, 600), "kitchen", "WINDOW", "name"],
      [png(800, 600), "nowhere", "Other", "area"],
      [new Blob(["hello"]), "kitchen", "Other", "format"],
      [png(10000, 10000), "kitchen", "Other", "too_big"],
    ];
    const opened = c.opened;
    for (const [file, area, name, why] of tries) {
      await expect(sd.addPhoto(file, { area, name, crop: [0, 0, 1, 1] })).rejects.toMatchObject({ code: "invalid", message: why });
    }
    expect(c.opened).toBe(opened); // (none of them decoded)
    expect(store.photos.files.size).toBe(1);
  });

  it("a full house: refused as full", async () => {
    const data = house();
    data.photos = Array.from({ length: 200 }, (_, i) => ({
      id: `p${i}`, name: `P${i}`, file: `p${i}-00000000.jpg`, size: [8, 6], area: "kitchen", crop: [0, 0, 8, 6], markers: [], links: [], pins: [], tiles: [],
    })) as SharedDoc["photos"];
    const { sd } = await open(data);
    await expect(sd.addPhoto(png(800, 600), { area: "kitchen", name: "One More", crop: [0, 0, 1, 1] })).rejects.toMatchObject({ code: "invalid", message: "full" });
  });

  it("sizes: made once from the picture, kept beside it; a new frame, a new one (the old frame's goes)", async () => {
    const { store, c, h, sd } = await open();
    const pid = await sd.addPhoto(png(4000, 3000), { area: "kitchen", name: "Window", crop: [0, 0, 1, 1] });
    const p = () => h.data.photos![0];
    const full = await sd.photoUrl(p().file, "full");
    expect(full).toMatch(/^blob:/);
    const opened = c.opened;
    const thumb = await sd.photoUrl(p().file, "thumb");
    expect(await sd.photoUrl(p().file, "thumb")).toBe(thumb);
    expect(c.opened).toBe(opened + 1);
    const stem = p().file.replace(".jpg", "");
    const thumbName = `${stem}-480x259-${p().crop.join("_")}.jpg`;
    expect(await json(store.photos.files.get(thumbName)!)).toMatchObject({ w: 480, h: 259, q: 0.8 });
    // a fit: the whole picture, long side 1280 (asked 1000); bigger than the picture: the picture
    await sd.photoUrl(p().file, { fit: 1000 });
    expect(await json(store.photos.files.get(`${stem}-fit1280.jpg`)!)).toMatchObject({ w: 1280, h: 960 });
    expect(await sd.photoUrl(p().file, { fit: 3000 })).toBe(full);
    // a new frame
    await sd.edit("set_photo", { photo: pid, crop: [0, 0, 1024, 552] });
    await sd.photoUrl(p().file, "thumb");
    expect([...store.photos.files.keys()].sort()).toEqual([p().file, `${stem}-480x259-0_0_1024_552.jpg`, `${stem}-fit1280.jpg`].sort());
    await expect(sd.photoUrl("nope-00000000.jpg", "full")).rejects.toBeInstanceOf(SharedDataError);
  });

  it("a photo removed (or its area gone): its picture and sizes go", async () => {
    const { store, h, sd } = await open();
    const a = await sd.addPhoto(png(800, 600), { area: "kitchen", name: "A", crop: [0, 0, 1, 1] });
    await sd.addPhoto(png(800, 600), { area: "kitchen", name: "B", crop: [0, 0, 1, 1] });
    const [pa, pb] = h.data.photos!;
    await sd.photoUrl(pa.file, "tile");
    expect(store.photos.files.size).toBe(3);
    await sd.edit("remove_photo", { photo: a });
    expect([...store.photos.files.keys()]).toEqual([pb.file]);
    await h.update((d) => ((d.areas = []), (d.photos = []), true));
    expect(store.photos.files.size).toBe(0);
  });

  it("a photo tile: kept in the photo, delivered on its board", async () => {
    const { store, sd } = await open();
    const docs: SharedDoc[] = [];
    sd.subscribe({ data: (d) => docs.push(d) });
    const pid = await sd.addPhoto(png(800, 600), { area: "kitchen", name: "A", crop: [0, 0, 1, 1] });
    await sd.edit("set_tile", { area: "kitchen", layout: "5x2", slot: 3, kind: "photo", photo: pid });
    expect(docs.at(-1)!.areas[0].tiles["5x2"][3]).toEqual({ kind: "photo", photo: pid });
    const kept = (parseHouse(store.text!) as { data: SharedDoc }).data;
    expect(kept.areas[0].tiles["5x2"][3]).toBeNull();
    expect(kept.photos![0].tiles).toEqual([{ area: "kitchen", layout: "5x2", slot: 3 }]);
  });

  it("export, then import elsewhere: the pictures with it; the other house's own go", async () => {
    const one = await open();
    await one.sd.addPhoto(png(800, 600), { area: "kitchen", name: "A", crop: [0, 0, 1, 1] });
    const file = one.h.data.photos![0].file;
    const zip = await one.sd.exportFile();
    const entries = await readZip(zip, { files: 10, bytes: 1e6 });
    expect([...entries.keys()].sort(), file).toEqual([`photos/${file}`, EXPORT_DOC].sort());

    const two = await open();
    await two.sd.addPhoto(png(800, 600), { area: "kitchen", name: "Mine", crop: [0, 0, 1, 1] });
    await two.sd.importFile(zip);
    expect(two.h.data.photos).toEqual(one.h.data.photos);
    expect([...two.store.photos.files.keys()]).toEqual([file]);
    expect(await two.sd.photoUrl(file, "full")).toMatch(/^blob:/);
  });

  it("import: only the pictures its photos have are unpacked; one missing: the photo kept without it", async () => {
    const one = await open();
    await one.sd.addPhoto(png(800, 600), { area: "kitchen", name: "A", crop: [0, 0, 1, 1] });
    const doc = (await readZip(await one.sd.exportFile(), { files: 10, bytes: 1e6 })).get(EXPORT_DOC)!;
    const two = await open();
    await two.sd.importFile(makeZip([[EXPORT_DOC, doc], ["photos/other-00000000.jpg", new Uint8Array(4)], ["../x.jpg", new Uint8Array(4)]]));
    expect(two.h.data.photos).toHaveLength(1);
    expect(two.store.photos.files.size).toBe(0);
  });

  it("pictures no photo has are cleared when the house opens", async () => {
    const store = memoryStore(text(house()));
    store.photos.files.set("photo_1-00000000.jpg", new Blob(["x"]));
    store.photos.files.set("photo_1-00000000-480x259-0_0_8_6.jpg", new Blob(["x"]));
    await LocalHouse.open(store, { codec: codec() });
    expect(store.photos.files.size).toBe(0);
  });

  it("names: a picture's sizes belong to it", () => {
    expect(pictureOf("photo_1-0123abcd.jpg")).toBe("photo_1-0123abcd.jpg");
    expect(pictureOf("photo_1-0123abcd-480x259-0_0_8_6.jpg")).toBe("photo_1-0123abcd.jpg");
    expect(pictureOf("photo_1-0123abcd-fit1280.jpg")).toBe("photo_1-0123abcd.jpg");
    for (const n of ["x.jpg", "photo_1-0123abc.jpg", "../photo_1-0123abcd.jpg", "photo_1-0123abcd.png"]) expect(pictureOf(n)).toBe("");
  });

  it("a picture's size made in a store of its own", async () => {
    const files = memoryPhotos();
    await files.write("p-00000000.jpg", new Blob([JSON.stringify({ w: 2560, h: 1380 })]));
    const name = await sized(files, { file: "p-00000000.jpg", size: [2560, 1380], crop: [0, 0, 2560, 1380] }, "tile", codec());
    expect(name).toBe("p-00000000-364x404-0_0_2560_1380.jpg");
    expect(await json(await files.read(name))).toMatchObject({ w: 364, h: 404 });
  });
});
