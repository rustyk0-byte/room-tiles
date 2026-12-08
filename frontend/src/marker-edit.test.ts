// Placing markers (marker-edit.ts): the same editing on a map and on a room
// photo - a photo has its one layer and no map extras (layer ranges, bounds).
import { describe, expect, it } from "vitest";
import { MarkerEditor, PHOTO_LAYER, editViewOf, fitInside, savedMarkers, viewLayers, type MarkerEditDeps } from "./marker-edit";
import type { MapData, MapMarker } from "./map";
import type { HomeAssistant, PhotoData, RoomTilesDoc } from "./types";
import { setShared } from "./data/current";
import { editsVia } from "./data/testing";

const mk = (id: string, map: string, x = 10, layer = "house"): MapMarker => ({ id, map, entity: `light.${id}`, x, y: 20, layer, show_name: false });

const MAP: MapData = {
  id: "house",
  name: "House",
  bounds: [0, 0, 1000, 600],
  ha_floor: null,
  generated: false,
  wall_width: 6,
  walls: [],
  windows: [],
  openings: [],
  shapes: [],
  zones: [],
  links: [],
  layers: [
    { id: "house", name: "House", min_zoom: 1 },
    { id: "lamps", name: "Lamps", min_zoom: 2 },
  ],
};
const PHOTO: PhotoData = {
  id: "photo_a1b2c3d4",
  name: "Desk",
  file: "photo_a1b2c3d4-0123abcd.jpg",
  size: [2560, 1920],
  crop: [0, 270, 2560, 1380],
  area: "office",
  markers: [mk("p1", "photo_a1b2c3d4", 900)],
  links: [],
  pins: [],
  tiles: [],
};
// (a link to the hall's photo on the desk photo and on the map's Lamps layer)
const HALL: PhotoData = {
  ...PHOTO,
  id: "photo_hall0001",
  name: "Hall",
  area: "hall",
  markers: [],
  pins: [
    { map: PHOTO.id, x: 2000, y: 700, layer: "house" },
    { map: "house", x: 300, y: 200, layer: "lamps" },
  ],
};
const doc = { maps: [MAP], markers: [mk("m1", "house"), mk("m2", "house", 50, "lamps")], photos: [PHOTO, HALL] } as unknown as RoomTilesDoc;

function editor() {
  const calls: { service: string; data: Record<string, unknown> }[] = [];
  const hass = {
    callService: async (_d: string, service: string, data: Record<string, unknown>) => void calls.push({ service, data }),
  } as unknown as HomeAssistant;
  setShared(editsVia({ hass }));
  const host = { addController: () => undefined, removeController: () => undefined, requestUpdate: () => undefined, updateComplete: Promise.resolve(true), renderRoot: document.createElement("div") };
  const deps: MarkerEditDeps = {
    hass: () => hass,
    doc: () => doc,
    theme: () => "default" as never,
    rtMap: () => null,
    shortName: () => undefined,
    shownLayer: () => "lamps",
    fallbackArea: () => undefined,
    started: () => undefined,
    cancel: () => undefined,
    openLayerSettings: () => undefined,
  };
  return { me: new MarkerEditor(host, deps), calls };
}

describe("a view: a map or a photo", () => {
  it("found by id, with its markers and layers", () => {
    expect(editViewOf(doc, "house")?.kind).toBe("map");
    expect(editViewOf(doc, PHOTO.id)?.kind).toBe("photo");
    expect(editViewOf(doc, "nope")).toBeUndefined();
    expect(savedMarkers(doc, "house").map((m) => m.id)).toEqual(["m1", "m2", "photo:photo_hall0001"]);
    expect(savedMarkers(doc, PHOTO.id).map((m) => m.id)).toEqual(["p1", "photo:photo_hall0001"]);
    expect(viewLayers({ kind: "photo", photo: PHOTO })).toEqual([PHOTO_LAYER]);
  });
});

describe("placing markers", () => {
  it("on a map: the layer showing, undo / redo, Save = set_markers then set_map's bounds", async () => {
    const { me, calls } = editor();
    me.start({ kind: "map", map: MAP }, undefined, false);
    expect(me.session?.layer).toBe("lamps");
    me.sel = ["m1"];
    me.nudge(1, 0, false, 10);
    expect(me.session?.draft.find((m) => m.id === "m1")?.x).toBe(20);
    me.undo();
    expect(me.session?.draft.find((m) => m.id === "m1")?.x).toBe(10);
    me.redo();
    me.moved(["m2"], 2000, 0); // (outside the map: its bounds grow)
    expect(me.changed).toBe(true);
    expect(await me.save()).toBe(true);
    expect(calls.map((c) => c.service)).toEqual(["set_markers", "set_map"]);
    expect(calls[0].data.map).toBe("house");
    expect(calls[0].data.photos).toEqual([{ photo: HALL.id, x: 300, y: 200, layer: "lamps", label: "" }]);
    expect(me.session).toBeUndefined(); // (not "stay": the editor ends)
  });

  it("on a photo: its one layer, Save = set_markers only", async () => {
    const { me, calls } = editor();
    me.start({ kind: "photo", photo: PHOTO });
    expect(me.session).toMatchObject({ view: PHOTO.id, kind: "photo", layer: "house" });
    me.sel = ["p1"];
    me.deleteSelected();
    expect(me.session?.draft.map((m) => m.id)).toEqual(["photo:photo_hall0001"]);
    await me.save();
    expect(calls).toEqual([{ service: "set_markers", data: { map: PHOTO.id, markers: [], photos: [{ photo: HALL.id, x: 2000, y: 700, layer: "house", label: "" }] } }]);
  });

  it("a photo link moves and goes like a marker: saved as set_markers' photos, apart from the markers", async () => {
    const { me, calls } = editor();
    me.start({ kind: "photo", photo: PHOTO });
    me.moved(["photo:photo_hall0001"], -100, 10);
    await me.save(true);
    expect(calls[0].data).toMatchObject({ markers: [{ id: "p1", entity: "light.p1" }], photos: [{ photo: HALL.id, x: 1900, y: 710 }] });
    me.sel = ["photo:photo_hall0001"];
    me.deleteSelected();
    await me.save();
    expect(calls[1].data.photos).toEqual([]);
  });
});

describe("the Link tool (the Map Editor's map links' way)", () => {
  it("a tap puts a link to a photo not linked there yet, selected, the tool staying; none left: nothing", async () => {
    const { me, calls } = editor();
    me.start({ kind: "map", map: MAP }, "house", false);
    me.tool = "link";
    me.place(120.4, 80.6);
    const link = me.session?.draft.find((m) => m.id === "photo:photo_a1b2c3d4");
    expect(link).toMatchObject({ photo: PHOTO.id, x: 120, y: 81, layer: "house", label: "" });
    expect(me.sel).toEqual(["photo:photo_a1b2c3d4"]);
    expect(me.tool).toBe("link"); // (stays for the next)
    const before = me.session?.draft.length;
    me.place(10, 10); // (both photos are linked on the map now)
    expect(me.session?.draft.length).toBe(before);
    await me.save();
    expect(calls[0].data.photos).toEqual([
      { photo: HALL.id, x: 300, y: 200, layer: "lamps", label: "" },
      { photo: PHOTO.id, x: 120, y: 81, layer: "house", label: "" },
    ]);
  });
});

describe("editing a photo link", () => {
  it("a new label alone is saved", async () => {
    const { me, calls } = editor();
    me.start({ kind: "photo", photo: PHOTO });
    me.change((d) => d.map((m) => (m.id === "photo:photo_hall0001" ? { ...m, label: "Spin Around" } : m)));
    await me.save();
    expect(calls[0].data.photos).toEqual([{ photo: HALL.id, x: 2000, y: 700, layer: "house", label: "Spin Around" }]);
  });
});

describe("new markers stay inside", () => {
  const box: [number, number, number, number] = [0, 0, 1000, 600];
  it("a ring over the edge moves in as a group, its shape kept", () => {
    const ring: [number, number][] = [[990, 300], [950, 300], [1030, 300]];
    expect(fitInside(ring, box, 20)).toEqual([[940, 300], [900, 300], [980, 300]]);
  });
  it("already inside: unchanged", () => {
    expect(fitInside([[500, 300], [540, 300]], box, 20)).toEqual([[500, 300], [540, 300]]);
  });
  it("bigger than the box: each one pushed in", () => {
    expect(fitInside([[-100, 10], [1200, 590]], [0, 0, 1000, 600], 20)).toEqual([[20, 20], [980, 580]]);
  });
});
