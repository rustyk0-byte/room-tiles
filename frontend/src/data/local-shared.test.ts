import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { EXPORT_DOC, IMPORT_LIMITS, LocalHouse, homeTag, readCopy, STORE_KEY, STORE_MINOR, STORE_VERSION, emptyHouse, fileStore, houseText, memoryStore, parseHouse, type MiniFs } from "./local-shared";
import { SharedDataError, sharedPart, type SharedDoc, type SharedStatus } from "./shared-data";
import { ZipError, crc32, makeZip, readZip } from "./zip";

const py = (f: string) => readFileSync(join(__dirname, "../../../custom_components/room_tiles", f), "utf8");

const AREA = {
  id: "kitchen", name: "Kitchen", floor: null, short_name: "Kitchen", review: false, hidden: false,
  lights: null, lights_exclude: [], tiles: { "5x2": Array(10).fill(null), "6x3": Array(18).fill(null) },
  filled: true, light_entity: true, layout: null, edited: [],
};
const house = (): SharedDoc => ({ ...emptyHouse(), areas: [structuredClone(AREA)] as SharedDoc["areas"] });
const text = (data: unknown = house(), extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version: STORE_VERSION, minor_version: STORE_MINOR, key: STORE_KEY, data, ...extra });
const enc = (s: string) => new TextEncoder().encode(s);

describe("the house file's format is the integration's", () => {
  it("same key and version as const.py / backups.py wrap", () => {
    expect(py("const.py")).toMatch(new RegExp(`^STORAGE_VERSION = ${STORE_VERSION}$`, "m"));
    expect(py("const.py")).toMatch(new RegExp(`^STORAGE_MINOR_VERSION = ${STORE_MINOR}\\b`, "m"));
    expect(py("backups.py")).toContain(`"key": "${STORE_KEY}"`);
  });

  it("reads its own text back", () => {
    const got = parseHouse(houseText(house(), { ids: { a: "light.a" } }));
    expect(got).toEqual({ data: house(), home: { ids: { a: "light.a" } }, side: { map_backups: [] } });
  });

  it("missing sections get their defaults; a newer file isn't read; anything else is refused", () => {
    expect(parseHouse(text({ areas: [] }))).toEqual({ data: emptyHouse(), home: {}, side: { map_backups: [] } });
    expect(parseHouse(text({}, { minor_version: STORE_MINOR + 1 }))).toBe("newer");
    expect(parseHouse(text({}, { version: STORE_VERSION + 1 }))).toBe("newer");
    const bad = [
      "not json",
      JSON.stringify([1]),
      text({}, { key: "other" }),
      text({}, { version: 0 }),
      text(null),
      text({ areas: {} }),
      text({ areas: [{ id: 1, name: "x", short_name: "x", tiles: {} }] }),
      text({ areas: [AREA, AREA] }), // (the same id twice)
      text({ areas: [{ ...AREA, tiles: { "5x2": [{ entity: "light.a" }] } }] }),
      text({ areas: [{ ...AREA, lights_exclude: [1] }] }),
      text({ catalog: { entries: [{ entity: "light.a" }], hidden: [] } }),
      text({ catalog: { entries: [], hidden: [null] } }),
      text({ settings: [] }),
      text({ ignored: [{}] }),
      text({ maps: [1] }),
      text({ maps: [{ id: "m", zones: {} }] }),
      text({ photos: [{ id: "p", area: "kitchen", file: "p-0123abcd.jpg", tiles: "x" }] }),
      text({ photos: [{ id: "p", area: "kitchen", file: "p-0123abcd.jpg", tiles: [{ area: 1 }] }] }),
      text({ photos: [{ id: "p", area: "kitchen", file: "p-0123abcd.jpg", pins: [{}] }] }),
      text({ photos: [{ id: "p", area: "kitchen", file: "../../houses/x.json" }] }),
      text({ areas: [{ ...AREA, tiles: { "5x2": [{ kind: "switch", entity: 5 }] } }] }),
    ];
    for (const t of bad) expect(() => parseHouse(t), t).toThrow(SharedDataError);
  });
});

describe("the export zip", () => {
  it("round trip; folders and deflated entries (another tool's zip) read too", async () => {
    const files: [string, Uint8Array][] = [[EXPORT_DOC, enc("{}")], ["photos/a-1.jpg", new Uint8Array([1, 2, 3])]];
    const back = await readZip(makeZip(files), { files: 10, bytes: 100 });
    expect([...back]).toEqual(files);
    expect(await zipOf([["d/", enc(""), 0], ["x.txt", enc("hello hello hello"), 8]]).then((z) => readZip(z, { files: 10, bytes: 100 }))).toEqual(
      new Map([["x.txt", enc("hello hello hello")]]),
    );
  });

  it("refuses what's not a zip, too large, or broken - before unpacking", async () => {
    const z = makeZip([["a", enc("aaaa")], ["b", enc("bbbb")]]);
    await expect(readZip(new Blob(["nope"]), { files: 10, bytes: 100 })).rejects.toThrow("not a zip");
    await expect(readZip(z, { files: 1, bytes: 100 })).rejects.toThrow("too many files");
    await expect(readZip(z, { files: 10, bytes: 7 })).rejects.toThrow("too big");
    // a deflated entry that says it's small but isn't (a "zip bomb")
    const bomb = await zipOf([["x", new Uint8Array(100_000), 8]], 10);
    await expect(readZip(bomb, { files: 10, bytes: 1000 })).rejects.toThrow(ZipError);
    // a changed byte
    const bytes = new Uint8Array(await z.arrayBuffer());
    bytes[30 + 1] ^= 0xff; // (the first entry's data, after its 30-byte header + 1-byte name)
    await expect(readZip(new Blob([bytes]), { files: 10, bytes: 100 })).rejects.toThrow("broken");
  });
});

/** A zip with each entry stored (0) or deflated (8); `claim`: the unpacked
 *  size its headers say (default: the real one). */
async function zipOf(entries: [string, Uint8Array, 0 | 8][], claim?: number): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data, method] of entries) {
    const n = enc(name);
    const packed = method === 8 ? new Uint8Array(deflateRawSync(data)) : data;
    const size = claim ?? data.length;
    const l = new DataView(new ArrayBuffer(30));
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(8, method, true);
    l.setUint32(14, crc32(data), true);
    l.setUint32(18, packed.length, true);
    l.setUint32(22, size, true);
    l.setUint16(26, n.length, true);
    parts.push(new Uint8Array(l.buffer), n, packed);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(10, method, true);
    c.setUint32(16, crc32(data), true);
    c.setUint32(20, packed.length, true);
    c.setUint32(24, size, true);
    c.setUint16(28, n.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), n);
    offset += 30 + n.length + packed.length;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, entries.length, true);
  e.setUint16(10, entries.length, true);
  e.setUint32(12, central.reduce((s, p) => s + p.length, 0), true);
  e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)] as BlobPart[]);
}

describe("a house kept on this device", () => {
  it("edits: by the integration's rules, saved, delivered; refused ones change nothing", async () => {
    const store = memoryStore(text());
    const h = await LocalHouse.open(store);
    const sd = h.shared();
    const docs: SharedDoc[] = [];
    const states: SharedStatus[] = [];
    sd.subscribe({ data: (d) => docs.push(d), status: (s) => states.push(s) });
    expect(states[0]).toMatchObject({ mode: "edit", sync: "ok", canExport: true, canImport: true });
    expect(docs).toHaveLength(1);
    const before = docs[0];

    await sd.edit("set_area_lights", { area: "kitchen", entity: "light.group" });
    expect(docs).toHaveLength(2);
    expect(docs[1].areas[0].lights).toBe("light.group");
    expect(before.areas[0].lights).toBeNull(); // (a delivered doc is never changed afterwards)
    expect((parseHouse(store.text!) as { data: SharedDoc }).data.areas[0].lights).toBe("light.group");

    await expect(sd.edit("set_area_lights", { area: "kitchen", entity: "nodot" })).rejects.toMatchObject({ code: "invalid" });
    await expect(sd.edit("no_such" as never, {})).rejects.toMatchObject({ code: "unknown_edit" });
    await expect(sd.edit("move_tile", {})).rejects.toMatchObject({ code: "invalid" });
    await expect(sd.edit("set_tile", { area: "kitchen", layout: "5x2", slot: 0, kind: "photo", photo: "p" })).rejects.toMatchObject({ code: "invalid" });
    await expect(sd.edit("remove_pool", { pool: "p" })).rejects.toMatchObject({ code: "unsupported" });
    expect(docs).toHaveLength(2);

    // an edit that changes nothing: not saved, not delivered; its answer comes back
    const saved = store.text;
    await sd.edit("catalog_add", { entity: "light.x", kind: "switch" });
    expect(docs).toHaveLength(3);
    expect(await sd.edit("catalog_add", { entity: "light.x", kind: "switch" })).toEqual({ entity: "light.x", kind: "switch", short_name: "Light.x", review: false });
    expect(docs).toHaveLength(3);
    expect(store.text).not.toBe(saved);
    docs.splice(2);

    // closed: no more deliveries to it
    sd.close();
    await h.shared().edit("set_area_light_entity", { area: "kitchen", enabled: false });
    expect(docs).toHaveLength(2);
  });

  it("map edits: a new map's layer in the house's language, its answer; markers checked against it", async () => {
    const store = memoryStore(text());
    const h = await LocalHouse.open(store, { home: () => ({ items: () => [null, []], entity: (id) => ({ kind: null, name: id }), lang: "de", word: () => "Hauptebene" }) });
    const sd = h.shared();
    expect(await sd.edit("add_map", { name: "  Erdgeschoss " })).toEqual({ map: "erdgeschoss" });
    expect(h.data.maps).toMatchObject([{ id: "erdgeschoss", name: "Erdgeschoss", layers: [{ id: "house", name: "Hauptebene" }] }]);
    const { marker } = (await sd.edit("add_marker", { map: "erdgeschoss", entity: "light.lamp", x: "12", y: 3 })) as { marker: string };
    expect(marker).toMatch(/^[0-9a-f]{32}$/);
    expect(h.data.markers).toEqual([{ id: marker, map: "erdgeschoss", entity: "light.lamp", x: 12, y: 3, layer: "house", show_name: false }]);
    await expect(sd.edit("add_marker", { map: "erdgeschoss", entity: "light.lamp", x: 1, y: 1, layer: "rooms" })).rejects.toMatchObject({ code: "invalid" });
    await expect(sd.edit("remove_map", { map: "erdgeschoss" })).rejects.toMatchObject({ code: "invalid" }); // (the last map stays)
    expect((parseHouse(store.text!) as { data: SharedDoc }).data.markers).toHaveLength(1);
  });

  it("map backups: kept in the house file, not delivered, not exported; a restore delivers the map", async () => {
    const store = memoryStore(text());
    const h = await LocalHouse.open(store);
    const sd = h.shared();
    const docs: SharedDoc[] = [];
    sd.subscribe({ data: (d) => docs.push(d) });
    await sd.edit("add_map", { name: "Upstairs" });
    const { backup } = (await sd.edit("backup_map", { map: "upstairs" })) as { backup: string };
    expect(docs).toHaveLength(2); // (a backup changes no shared data)
    expect(JSON.parse(store.text!).map_backups).toMatchObject([{ id: backup, map: "upstairs", auto: false }]);
    expect(await sd.query("map_backups", { map: "upstairs" })).toMatchObject({ backups: [{ id: backup, layers: 1, markers: 0 }], backed_up: true });
    await sd.edit("add_marker", { map: "upstairs", entity: "light.lamp", x: 1, y: 2 });
    expect(await sd.edit("restore_map_backup", { backup })).toMatchObject({ before: expect.any(String) });
    expect(docs.at(-1)!.markers).toEqual([]);
    expect(JSON.parse(store.text!).map_backups).toHaveLength(2);
    await expect(sd.query("map_backups", {})).rejects.toMatchObject({ code: "invalid" });
    await expect(sd.query("nope" as never, {})).rejects.toMatchObject({ code: "unknown_edit" });
    // opened again: still there; not in an export; an import keeps them
    const again = await LocalHouse.open(store);
    expect(again.side.map_backups).toHaveLength(2);
    const exported = await again.shared().exportFile();
    const doc = (await readZip(exported, { files: 4, bytes: 1 << 20 })).get("room_tiles.json")!;
    expect(JSON.parse(new TextDecoder().decode(doc)).map_backups).toBeUndefined();
    await again.shared().importFile(exported);
    expect(again.side.map_backups).toHaveLength(2);
    // the map gone: its backups too
    await again.shared().edit("add_map", { name: "Yard" });
    await again.shared().edit("remove_map", { map: "upstairs" });
    expect(JSON.parse(store.text!).map_backups).toEqual([]);
  });

  it("edits one after another, in order", async () => {
    const h = await LocalHouse.open(memoryStore(text()));
    const sd = h.shared();
    await Promise.all([
      sd.edit("set_area_lights", { area: "kitchen", entity: "light.a" }),
      sd.edit("set_area_lights", { area: "kitchen", exclude: ["light.x"] }),
      sd.edit("set_area_lights", { area: "kitchen", entity: "light.b" }),
    ]);
    expect(h.data.areas[0]).toMatchObject({ lights: "light.b", lights_exclude: ["light.x"] });
  });

  it("a save that fails: the edit fails, the house stays as it was", async () => {
    const store = memoryStore(text());
    const h = await LocalHouse.open(store);
    store.save = async () => {
      throw new Error("disk full");
    };
    await expect(h.shared().edit("set_area_lights", { area: "kitchen", entity: "light.a" })).rejects.toMatchObject({ code: "failed" });
    expect(h.data.areas[0].lights).toBeNull();
  });

  it("an unreadable file is kept aside (never overwritten); the house starts empty", async () => {
    const store = memoryStore("{broken");
    const aside = vi.spyOn(store, "aside");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const h = await LocalHouse.open(store);
    expect(aside).toHaveBeenCalled();
    expect(h.data).toEqual(emptyHouse());
    warn.mockRestore();
  });

  it("export, then import elsewhere: the same house, the home's bookkeeping with it", async () => {
    const a = await LocalHouse.open(memoryStore(text(house(), { home: { ids: { d: "light.a" } } })));
    const file = await a.shared().exportFile();
    const store = memoryStore();
    const imported = vi.fn();
    const b = await LocalHouse.open(store, { imported });
    const docs: SharedDoc[] = [];
    b.shared().subscribe({ data: (d) => docs.push(d) });
    await b.shared().importFile(file);
    expect(b.data).toEqual(a.data);
    expect(b.home).toEqual({ ids: { d: "light.a" } });
    expect(docs.at(-1)).toEqual(a.data);
    expect(store.text).not.toBeNull();
    expect(imported).toHaveBeenCalledTimes(1);
    // a plain JSON file of the same (the integration's storage shape) too
    await b.shared().importFile(new Blob([text(emptyHouse())]));
    expect(b.data).toEqual(emptyHouse());
  });

  it("import: a file that isn't Room Tiles data, or is newer, changes nothing", async () => {
    const store = memoryStore(text());
    const h = await LocalHouse.open(store);
    const kept = store.text;
    for (const f of [
      new Blob(["hello"]),
      makeZip([["other.json", enc("{}")]]),
      makeZip([[EXPORT_DOC, enc(text({ areas: "x" }))]]),
      makeZip([[EXPORT_DOC, enc(text({}, { version: STORE_VERSION + 1 }))]]),
    ]) {
      await expect(h.shared().importFile(f)).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(h.shared().importFile(makeZip([[EXPORT_DOC, enc(text({}, { minor_version: STORE_MINOR + 1 }))]]))).rejects.toThrow("newer");
    expect(store.text).toBe(kept);
    expect(h.data).toEqual(house());
  });

  it("which home a copy is from: the same tag as Home Assistant's; in the export; read back before loading", async () => {
    const v = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/transfer.json"), "utf8"));
    for (const [id, tag] of Object.entries(v.home_tags)) expect(await homeTag(id)).toBe(tag);
    const h = await LocalHouse.open(memoryStore(text()), { homeId: "abcd" });
    const file = await h.shared().exportFile();
    expect(await readCopy(file)).toEqual({ home: "abcd", areas: house().areas.map((a) => a.id) });
    expect(await readCopy(makeZip([[EXPORT_DOC, enc(JSON.stringify(v.export))]]))).toEqual({ home: v.export.home_id, areas: v.export.data.areas.map((a: { id: string }) => a.id) });
    expect(await readCopy(new Blob([JSON.stringify(v.export.data)]))).toEqual({ home: "", areas: ["office", "hall"] }); // (the integration's export_data: the data alone)
    expect(await readCopy(new Blob(["nope"]))).toBeNull();
    expect(await readCopy(makeZip([["other.json", enc("{}")]]))).toBeNull();
  });

  it("the file and its limits are Home Assistant's (transfer.py)", () => {
    const src = py("transfer.py");
    const num = (name: string) => src.match(new RegExp(`^${name} = ([0-9 *]+)`, "m"))![1].split("*").reduce((a, b) => a * Number(b), 1);
    expect(src).toContain(`EXPORT_DOC = "${EXPORT_DOC}"`);
    expect(IMPORT_LIMITS).toEqual({ file: num("MAX_FILE"), files: num("MAX_ENTRIES"), bytes: num("MAX_UNPACKED"), doc: num("MAX_DOC") });
  });

  it("import: Home Assistant's download opens here (tests/vectors/transfer.json)", async () => {
    const ha = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/transfer.json"), "utf8")).export;
    const h = await LocalHouse.open(memoryStore());
    await h.shared().importFile(makeZip([[EXPORT_DOC, enc(JSON.stringify(ha))]]));
    expect(h.data).toEqual(sharedPart(ha.data));
  });

  it("import: only the document is unpacked (a big extra entry isn't), and the document has its own limit", async () => {
    const h = await LocalHouse.open(memoryStore());
    const big = await zipOf([["photos/x.jpg", new Uint8Array(1), 8]], 200 * 1024 * 1024);
    const ok = new Blob([await big.arrayBuffer()]);
    await h.shared().importFile(makeZip([[EXPORT_DOC, enc(text())], ["photos/x.jpg", new Uint8Array(4)]]));
    expect(h.data).toEqual(house());
    // (an entry claiming 200 MB beside the document: skipped, not unpacked)
    const files = await readZip(ok, { files: 10, bytes: 100 }, (n) => n === EXPORT_DOC);
    expect(files.size).toBe(0);
    await expect(h.shared().importFile(new Blob([" ".repeat(17 * 1024 * 1024)]))).rejects.toThrow("too_big");
  });

  it("a newer house file: view only, not delivered, kept; an import is the way out", async () => {
    const newer = text({}, { version: STORE_VERSION + 1 });
    const store = memoryStore(newer);
    const h = await LocalHouse.open(store);
    const sd = h.shared();
    const seen: unknown[] = [];
    sd.subscribe({ data: (d) => seen.push(d), status: (s) => seen.push(s) });
    expect(seen).toEqual([expect.objectContaining({ mode: "view", why: "newer", canExport: false })]);
    await expect(sd.edit("set_area_lights", { area: "kitchen" })).rejects.toMatchObject({ code: "view_only" });
    await expect(h.update(() => true)).resolves.toBe(false);
    await expect(sd.exportFile()).rejects.toMatchObject({ code: "view_only" });
    expect(store.text).toBe(newer);
    await sd.importFile(new Blob([text()]));
    expect(seen.slice(1)).toEqual([house(), expect.objectContaining({ mode: "edit" })]);
  });
});

describe("the file store", () => {
  function fakeFs(renameReplaces = true) {
    const files = new Map<string, string>();
    const fs: MiniFs = {
      read: async (p) => files.get(p) ?? null,
      write: async (p, t) => void files.set(p, t),
      async rename(from, to) {
        if (!files.has(from)) throw new Error("no file");
        if (files.has(to) && !renameReplaces) throw new Error("exists");
        files.set(to, files.get(from)!);
        files.delete(from);
      },
      remove: async (p) => void files.delete(p),
    };
    return { fs, files };
  }

  it("writes beside the file, then moves it over (also where rename won't replace)", async () => {
    for (const replaces of [true, false]) {
      const { fs, files } = fakeFs(replaces);
      const s = fileStore(fs, "houses/google-x.json");
      await s.save("one");
      await s.save("two");
      expect([...files]).toEqual([["houses/google-x.json", "two"]]);
      expect(await s.load()).toBe("two");
      await s.aside!();
      expect([...files.keys()]).toEqual([expect.stringMatching(/^houses\/google-x\.json\.broken-\d+$/)]);
      expect(await s.load()).toBeNull();
    }
  });
});
