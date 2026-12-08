// The apps' photo rules against the integration's own: every case in
// tests/vectors/house_photos.json (written from the Python by
// tests/test_house_vectors.py) must come out the same here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Item } from "./boards";
import { HouseError, addPhoto, applyEdit, clientDoc, fillArea, photoRefusal, syncAreaList, type HomeArea, type House, type HouseHome } from "./house";
import { MAX_PHOTOS } from "./model";
import { cropBox } from "./pictures";

/* eslint-disable @typescript-eslint/no-explicit-any */
const CASES: Record<string, any> = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/house_photos.json"), "utf8"));
const ENTITIES: Record<string, [string | null, string]> = JSON.parse(readFileSync(join(__dirname, "../../../tests/vectors/house.json"), "utf8")).edit_entities;
const word = (lang: string) => (key: string) =>
  JSON.parse(readFileSync(join(__dirname, `../../../custom_components/room_tiles/wording/${lang}.json`), "utf8")).strings[key] as string;

const house = (doc: Partial<House>): House => ({
  areas: [],
  catalog: { entries: [], hidden: [] },
  settings: { auto_add_areas: false, auto_update_panels: true },
  maps: [],
  markers: [],
  photos: [],
  ...structuredClone(doc),
});

/** The home the cases' edits see (as house.test.ts). */
function home(h: House, items: Record<string, [Item | null, Item[]]>, lang: string): HouseHome {
  return {
    items: (a) => items[a.id] ?? [null, []],
    entity(id) {
      const [kind, name] = ENTITIES[id] ?? [h.catalog.entries.find((e) => e.entity === id)?.kind ?? null, id];
      return { kind, name };
    },
    lang,
    word: word(lang),
  };
}

describe("photo rules match the integration", () => {
  it("has the cases", () => {
    expect(CASES.max_photos).toBe(MAX_PHOTOS);
    for (const k of ["edits", "fill", "sync", "client", "crop_box"]) expect(CASES[k].length).toBeGreaterThan(5);
  });

  it.each(CASES.edits.map((c: any, i: number) => [i, c.edit, c]))("photo edit %i %s", (_, __, c) => {
    const h = house(c.doc);
    const run = () =>
      c.edit === "add_photo"
        ? { sections: addPhoto(h, { ...c.data, id: c.data.photo }) }
        : applyEdit(h, c.edit, structuredClone(c.data), home(h, c.home ?? {}, c.lang));
    if (c.error) {
      if (c.why) expect(photoRefusal(h, c.data.name, c.data.area) || "refused").toBe(c.why);
      expect(run).toThrow(HouseError);
      return;
    }
    if (c.edit === "add_photo") expect(photoRefusal(h, c.data.name, c.data.area)).toBe("");
    const got = run();
    expect([...got.sections].sort()).toEqual(c.sections);
    for (const k of ["areas", "catalog", "settings", "photos"] as const) expect(h[k]).toEqual(c[k] ?? c.doc[k]);
    expect(clientDoc(h).areas).toEqual(c.client ?? c.doc.areas);
  });

  it.each(CASES.fill.map((c: any, i: number) => [i, c]))("fill with photos %i", (_, c) => {
    const h = house(c.doc);
    const sections = fillArea(h, h.areas[0], c.first as Item | null, c.items as Item[], c.lang);
    expect([...sections].sort()).toEqual(c.sections);
    expect(h.areas).toEqual(c.areas);
    expect(h.catalog).toEqual(c.catalog);
    expect(h.photos).toEqual(c.photos);
  });

  it.each(CASES.sync.map((c: any, i: number) => [i, c]))("areas gone with photos %i", (_, c) => {
    const h = house(c.doc);
    const { changed } = syncAreaList(h, c.home as HomeArea[], null, "en");
    expect(changed).toBe(c.changed);
    expect(h.areas).toEqual(c.areas);
    expect(h.maps).toEqual(c.maps);
    expect(h.photos).toEqual(c.photos);
  });

  it.each(CASES.client.map((c: any, i: number) => [i, c]))("the boards the dashboard gets %i", (_, c) => {
    const h = house(c.doc);
    const before = structuredClone(h);
    expect(clientDoc(h).areas).toEqual(c.areas);
    expect(h).toEqual(before); // (the house itself unchanged)
  });

  it("the frame in the panels' shape", () => {
    for (const [w, h, crop, box] of CASES.crop_box) expect([w, h, crop, cropBox(w, h, crop)]).toEqual([w, h, crop, box]);
  });
});
