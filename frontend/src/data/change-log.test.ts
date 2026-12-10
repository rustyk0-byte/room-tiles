import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LOG_MAX, bigDrop, changeEntry, deviceLabel, markerCounts, readLog, withEntry } from "./change-log";
import { LocalHouse, STORE_KEY, STORE_MINOR, STORE_VERSION, emptyHouse, houseText, memoryStore, type HouseRemote } from "./local-shared";
import { readZip } from "./zip";

const mk = (map: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${map}${i}`, map, entity: `light.l${i}`, x: i, y: i, layer: "house", show_name: false }));
const doc = (maps: Record<string, number>) => ({ maps: Object.keys(maps).map((id) => ({ id })), markers: Object.entries(maps).flatMap(([m, n]) => mk(m, n)) });
const AT = new Date("2026-12-09T18:00:00Z");

describe("the change log's rules", () => {
  it("counts markers per map and per photo", () => {
    expect(markerCounts({ ...doc({ home: 2, yard: 0 }), photos: [{ id: "p", markers: [{}, {}, {}] }, { id: "q", markers: [] }] })).toEqual({ home: 2, yard: 0, "photo:p": 3 });
  });

  it("notes changed counts and maps added / removed; nothing changed: nothing noted", () => {
    expect(changeEntry("add_marker", doc({ home: 2 }), doc({ home: 3 }), AT)).toEqual({ at: "2026-12-09T18:00:00.000Z", why: "add_marker", markers: { home: [2, 3] } });
    expect(changeEntry("add_map, remove_map", doc({ home: 1 }), doc({ up: 0 }), AT)).toEqual({ at: AT.toISOString(), why: "add_map, remove_map", markers: { home: [1, 0] }, maps: ["+up", "-home"] });
    expect(changeEntry("set_area", doc({ home: 2 }), doc({ home: 2 }), AT)).toBeNull();
  });

  it("notes whole-map edits, imports and backups even when the counts stay", () => {
    for (const why of ["set_markers", "restore_map_backup", "backup_map", "delete_map_backup", "regenerate_maps", "import", "pulled (sharing started) - saved on X"]) {
      expect(changeEntry(why, doc({ home: 2 }), doc({ home: 2 }), AT), why).toEqual({ at: AT.toISOString(), why });
    }
  });

  it("a big drop: most markers at once, or all of 3 or more", () => {
    expect(bigDrop([58, 0])).toBe(true);
    expect(bigDrop([10, 5])).toBe(true);
    expect(bigDrop([10, 6])).toBe(false);
    expect(bigDrop([3, 0])).toBe(true);
    expect(bigDrop([2, 0])).toBe(false);
    expect(bigDrop([4, 5])).toBe(false);
  });

  it("the same rule as store.py big_drop", () => {
    const py = readFileSync(join(__dirname, "../../../custom_components/room_tiles/store.py"), "utf8");
    expect(py).toContain("return (lost >= 5 and lost * 2 >= before) or (before >= 3 and after == 0)");
  });

  it("keeps the newest LOG_MAX entries; reads only good ones", () => {
    const many = Array.from({ length: LOG_MAX + 5 }, (_, i) => ({ at: String(i), why: "x" }));
    const log = withEntry(many, { at: "new", why: "y" });
    expect(log).toHaveLength(LOG_MAX);
    expect(log.at(-1)!.at).toBe("new");
    expect(readLog([{ at: "a", why: "b" }, { at: 1 }, null, "x"])).toEqual([{ at: "a", why: "b" }]);
    expect(readLog("nope")).toEqual([]);
  });

  it("names the device by its model", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14; SM-X230 Build/UP1A.231005.007; wv) AppleWebKit/537.36")).toBe("SM-X230");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15; sdk_gphone64_x86_64 Build/AE3A; wv)")).toBe("sdk_gphone64_x86_64");
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")).toBe("Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(deviceLabel("")).toBe("unknown");
  });
});

const text = (data: unknown) => JSON.stringify({ version: STORE_VERSION, minor_version: STORE_MINOR, key: STORE_KEY, data });
const logOf = (store: { text: string | null }) => JSON.parse(store.text!).change_log as { why: string; markers?: Record<string, number[]>; maps?: string[] }[];

describe("a house on this device keeps its change log", () => {
  it("edits that change maps or markers, backups and restores; not other edits; not exported", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memoryStore(text(emptyHouse()));
    const sd = (await LocalHouse.open(store)).shared();
    await sd.edit("add_map", { name: "Home" });
    const { backup } = (await sd.edit("backup_map", { map: "home" })) as { backup: string };
    await sd.batch(async (edit) => {
      for (let i = 0; i < 4; i++) await edit("add_marker", { map: "home", entity: `light.l${i}`, x: i, y: i });
    });
    await sd.edit("set_settings", { auto_add_areas: false }).catch(() => {});
    await sd.edit("restore_map_backup", { backup });
    expect(logOf(store)).toEqual([
      { at: expect.any(String), why: "add_map", maps: ["+home"] },
      { at: expect.any(String), why: "backup_map" },
      { at: expect.any(String), why: "add_marker, add_marker, add_marker, add_marker", markers: { home: [0, 4] } },
      { at: expect.any(String), why: "restore_map_backup", markers: { home: [4, 0] } },
    ]);
    expect(warn).toHaveBeenCalledWith("Room Tiles: markers lost", expect.stringContaining("restore_map_backup"));
    // opened again: still there; an export has none
    const again = await LocalHouse.open(store);
    expect(again.side.change_log).toHaveLength(4);
    const zip = await again.shared().exportFile();
    const exported = JSON.parse(new TextDecoder().decode((await readZip(zip, { files: 4, bytes: 1 << 20 })).get("room_tiles.json")!));
    expect(exported.change_log).toBeUndefined();
    // an import: noted
    await again.shared().importFile(new Blob([houseText(emptyHouse(), {})]));
    expect(logOf(store).at(-1)).toMatchObject({ why: "import", maps: ["-home"] });
    vi.restoreAllMocks();
  });

  it("a house from the shared copy: noted with the device it was saved on; a shared copy has no log", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const other = await LocalHouse.open(memoryStore(text(emptyHouse())));
    await other.shared().edit("add_map", { name: "Home" });
    for (let i = 0; i < 6; i++) await other.shared().edit("add_marker", { map: "home", entity: `light.l${i}`, x: i, y: i });
    let there: string | null = houseText(other.data, {}, undefined, undefined, "SM-X230");
    const committed: string[] = [];
    const remote: HouseRemote = {
      pull: async () => [there, (there = null)][0],
      commit: async (t) => (committed.push(t), true),
      pictures: async () => [],
      putPicture: async () => {},
      getPicture: async () => null,
      dropPicture: async () => {},
    };
    const store = memoryStore(text(emptyHouse()));
    const h = await LocalHouse.open(store);
    await h.attach(remote, "pull");
    there = houseText({ ...other.data, markers: [] }, {}, undefined, undefined, "sdk_gphone64_x86_64");
    await h.sync();
    expect(logOf(store)).toEqual([
      { at: expect.any(String), why: "pulled (sharing started) - saved on SM-X230", maps: ["+home"], markers: { home: [0, 6] } },
      { at: expect.any(String), why: "pulled - saved on sdk_gphone64_x86_64", markers: { home: [6, 0] } },
    ]);
    await h.shared().edit("add_map", { name: "Yard" });
    const shared = JSON.parse(committed.at(-1)!);
    expect(shared.change_log).toBeUndefined();
    expect(shared.saved_on).toBeTypeOf("string");
    vi.restoreAllMocks();
  });
});
