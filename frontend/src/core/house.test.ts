// The apps' house rules against the integration's own: every case in
// tests/vectors/house.json (written from the Python by
// tests/test_house_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Area } from "../types";
import type { Item } from "./boards";
import { addAreaZone, generateMaps, gridShape, placeMarker, placeRoomMarkers, syncMaps, type AreaInfo, type FloorInfo } from "./mapgen";
import type { HouseSide } from "./map-backups";
import { HouseError, applyEdit, applyQuery, catalogAdd, catalogNew, fillArea, fillShown, flagShortNames, followEntityName, pruneLights, syncAreaList, type HomeArea, type House, type HouseHome } from "./house";

/* eslint-disable @typescript-eslint/no-explicit-any */
const CASES: Record<string, any[]> = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/house.json"), "utf8"));
const MAP_CASES: Record<string, any[]> = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/house_maps.json"), "utf8"));
/** the cases' new ids (tests/test_house_vectors.py _Ids): 1, 2, 3... first */
const ID = (n: number) => n.toString(16).padStart(12, "0") + "0".repeat(20);
/** the integration's wording in a language (wording.py t) */
const word = (lang: string) => (key: string) =>
  JSON.parse(readFileSync(join(__dirname, `../../../custom_components/room_tiles/wording/${lang}.json`), "utf8")).strings[key] as string;

const house = (doc: Partial<House>): House => ({
  areas: [],
  catalog: { entries: [], hidden: [] },
  settings: { auto_add_areas: false, auto_update_panels: true },
  ...structuredClone(doc),
});

/** a home with nothing in its areas */
const home0 = (h: House, lang: string) => home(h, {}, lang);

/** The home the cases' edits see (tests/test_house_vectors.py: each area's
 *  items; HOME_ENTITIES, else what the catalog knows). */
function home(h: House, items: Record<string, [Item | null, Item[]]>, lang: string): HouseHome {
  const entities = CASES.edit_entities as unknown as Record<string, [string | null, string]>;
  return {
    items: (a) => items[a.id] ?? [null, []],
    entity(id) {
      const [kind, name] = entities[id] ?? [h.catalog.entries.find((e) => e.entity === id)?.kind ?? null, id];
      return { kind, name };
    },
    lang,
    word: word(lang),
  };
}

describe("house rules match the integration", () => {
  it("has the cases", () => {
    for (const k of ["sync", "fill", "catalog_new", "catalog_add", "edits", "home_rules", "appliance_edits"]) expect(CASES[k].length).toBeGreaterThan(5);
  });

  // (tests/test_house_vectors.py _appliance_case: sensors are sensor.room_tiles_<id>; each entity's area from the case's home)
  const APPLIANCE_KEYS = ["areas", "catalog", "settings", "maps", "markers", "photos", "appliances", "pools", "robots", "ignored"] as const;
  it.each(CASES.appliance_edits.map((c, i) => [i, c.edit, c]))("appliance edit %i %s", (_, __, c) => {
    const h = house(c.doc);
    const areas: Record<string, string | null> = c.home.areas;
    const run = () => applyEdit(h, c.edit, structuredClone(c.data), { ...home(h, c.home.items, c.lang), area: (e) => (Object.hasOwn(areas, e) ? areas[e] : null) });
    if (c.error) {
      expect(run).toThrow(HouseError);
      return;
    }
    const got = run();
    expect([...got.sections].sort()).toEqual(c.sections);
    for (const k of APPLIANCE_KEYS) expect(h[k], k).toEqual(c[k] ?? c.doc[k]);
    expect(got.answer).toEqual(c.answer);
  });

  it.each(CASES.edits.map((c, i) => [i, c.edit, c]))("edit %i %s", (_, __, c) => {
    const h = house(c.doc);
    const run = () => applyEdit(h, c.edit, structuredClone(c.data), home(h, c.home ?? {}, c.lang));
    if (c.error) {
      expect(run).toThrow(HouseError);
      return;
    }
    const got = run();
    expect([...got.sections].sort()).toEqual(c.sections);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
    expect(h.settings).toEqual(c.settings);
    expect(got.answer).toEqual(c.answer);
  });

  it.each(MAP_CASES.edits.map((c, i) => [i, c.edit, c]))("map edit %i %s", (_, __, c) => {
    // (the case's areas: by id; a section the edit left as it was: not repeated)
    const h = house({ ...c.doc, areas: c.doc.areas.map((id: string) => ({ id })) });
    let n = 0; // (the cases' new ids: 1, 2, 3... as uuid4().hex)
    const run = () => applyEdit(h, c.edit, structuredClone(c.data), { ...home(h, {}, c.lang), newId: () => ID(++n) });
    if (c.error) {
      expect(run).toThrow(HouseError);
      return;
    }
    const got = run();
    expect([...got.sections].sort()).toEqual(c.sections);
    for (const k of ["maps", "markers", "photos"] as const) expect(h[k]).toEqual(c[k] ?? c.doc[k]);
    expect(got.answer).toEqual(c.answer);
  });

  const infos = (rows: [string, string, string | null][]): AreaInfo[] => rows.map(([id, name, floor]) => ({ id, name, floor }));
  const floors = (rows: [string, string, number | null][]): FloorInfo[] => rows.map(([id, name, level]) => ({ id, name, level }));

  it.each(MAP_CASES.generate.map((c, i) => [i, c]))("starter maps %i", (_, c) => {
    expect(generateMaps(infos(c.areas), floors(c.floors), word(c.lang))).toEqual(c.maps);
  });

  it.each(MAP_CASES.backups.map((c, i) => [i, c]))("map backups and starting over %i", (_, c) => {
    let h = house({ ...c.doc, areas: c.doc.areas.map((a: any) => ({ ...a, floor: null })) });
    let side: HouseSide = { map_backups: structuredClone(c.backups ?? []) };
    let n = 0; // (one id source for the whole case, as the integration's uuid4)
    const home: HouseHome = {
      ...home0(h, c.lang),
      newId: () => ID(++n),
      now: () => "2026-12-08T10:00:00+00:00",
      rooms: () => c.home.areas.map(([id, name, floor]: any) => ({ id, name, floor })),
      floors: () => c.home.floors.map(([id, name, level]: any) => ({ id, name, level })),
      marker: (a) => c.home.lights[a.id] ?? null,
    };
    let want: Record<string, unknown> = { maps: c.doc.maps, markers: c.doc.markers, photos: c.doc.photos, backups: c.backups ?? [] };
    for (const [i, st] of c.steps.entries()) {
      const work = structuredClone(h), mine = structuredClone(side);
      const run = () =>
        st.edit === "map_backups" ? { sections: [], answer: applyQuery(work, st.edit, structuredClone(st.data), home, mine) } : applyEdit(work, st.edit, structuredClone(st.data), home, mine);
      if (st.error) {
        expect(run, `step ${i} ${st.edit}`).toThrow(HouseError);
        continue;
      }
      const got = run();
      expect(got.answer, `step ${i} ${st.edit}`).toEqual(st.answer);
      [h, side] = [work, mine];
      want = { ...want, ...Object.fromEntries(["maps", "markers", "photos", "backups"].filter((k) => k in st).map((k) => [k, st[k]])) };
      expect({ maps: h.maps, markers: h.markers, photos: h.photos, backups: side.map_backups }, `step ${i} ${st.edit}`).toEqual(want);
    }
  });

  it("grid shapes", () => {
    for (const [n, cols, rows] of MAP_CASES.grid.slice(0, 41)) expect(gridShape(n)).toEqual([cols, rows]);
    for (const [n, cols, rows] of MAP_CASES.grid.slice(41)) expect(gridShape(n, 1)).toEqual([cols, rows]);
  });

  it("a room filled the first time gets its lights marker in its square (a den: under its bay window)", () => {
    const h = house({ areas: [], maps: generateMaps([{ id: "den", name: "Den", floor: null }], [], word("en")), markers: [] });
    h.areas = [{ id: "den", name: "Den", floor: null, hidden: false, filled: false, short_name: "Den", review: false, tiles: { "5x2": Array(10).fill(null), "6x3": Array(18).fill(null) } } as unknown as Area];
    const sections = fillShown(h, { ...home(h, {}, "en"), marker: (a) => (a.id === "den" ? "light.den" : null), newId: () => "m1" });
    expect([...sections].sort()).toEqual(["areas", "markers"]);
    expect(h.markers).toEqual([{ id: "m1", map: "home", entity: "light.den", x: 74, y: 86.2, layer: "house", show_name: false }]);
  });

  it.each(MAP_CASES.add_zone.map((c, i) => [i, c]))("a new area's square %i", (_, c) => {
    const m = structuredClone(c.map);
    for (const a of infos(c.add)) addAreaZone(m, a);
    expect(m).toEqual(c.after);
  });

  it.each(MAP_CASES.sync_maps.map((c, i) => [i, c]))("maps after the areas changed %i", (_, c) => {
    const h = house({ areas: c.areas, maps: c.maps });
    const added = h.areas.filter((a) => c.added.includes(a.id));
    expect(syncMaps(h, added, floors(c.floors), word(c.lang))).toBe(c.made);
    expect(h.maps).toEqual(c.after);
  });

  it.each(MAP_CASES.place_marker.map((c, i) => [i, c]))("a room's lights marker %i", (_, c) => {
    const h = house({ maps: c.maps, markers: c.markers });
    let n = 0;
    const sections = placeMarker(h, { id: c.area } as Area, c.entity, () => ID(++n), c.only ? new Set(c.only) : undefined);
    expect(sections).toEqual(c.sections);
    expect(h.markers).toEqual(c.after);
  });

  it.each(MAP_CASES.room_markers.map((c, i) => [i, c]))("a room's board tiles on the Rooms layer %i", (_, c) => {
    const h = house({ maps: c.maps, markers: c.markers });
    let n = 0;
    const sections = placeRoomMarkers(h, c.area as Area, () => ID(++n), c.only ? new Set(c.only) : undefined);
    expect(sections).toEqual(c.sections);
    expect(h.markers).toEqual(c.after);
  });

  it.each(CASES.sync.map((c, i) => [i, c]))("sync %i", (_, c) => {
    const h = house(c.doc);
    const { changed, added } = syncAreaList(h, c.home as HomeArea[], c.first_setup, c.lang);
    expect(changed).toBe(c.changed);
    expect(added.map((a) => a.id)).toEqual(c.added);
    expect(h.areas).toEqual(c.areas);
    expect(h.settings).toEqual(c.settings);
  });

  it.each(CASES.fill.map((c, i) => [i, c]))("fill %i", (_, c) => {
    const h = house(c.doc);
    const sections = fillArea(h, h.areas[0], c.first as Item | null, c.items as Item[], c.lang);
    expect([...sections].sort()).toEqual(c.sections);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.catalog_new.map((c, i) => [i, c]))("catalog_new %i", (_, c) => {
    const h = house(c.doc);
    const sections = catalogNew(h, c.new, c.lang);
    expect([...sections].sort()).toEqual(c.sections);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.catalog_add.map((c, i) => [i, c]))("catalog_add %i", (_, c) => {
    const h = house({ catalog: c.catalog_in });
    const [entity, kind, full, short, auto, lang] = c.args;
    if (c.error) {
      expect(() => catalogAdd(h, entity, kind, full, short, auto, lang)).toThrow(HouseError);
      return;
    }
    const [sections] = catalogAdd(h, entity, kind, full, short, auto, lang);
    expect(sections).toEqual(c.sections);
    expect(h.catalog).toEqual(c.catalog);
  });

  it.each(CASES.home_rules.map((c, i) => [i, c]))("as the home changes %i", (_, c) => {
    const h = house(c.doc);
    expect(flagShortNames(h)).toBe(c.flagged);
    expect(pruneLights(h, c.index, (e) => c.exists.includes(e))).toEqual(c.dropped);
    expect([...new Set(c.renamed.flatMap(([e, name]: [string, string]) => followEntityName(h, e, name, c.lang)))].sort()).toEqual(c.followed);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
  });
});
