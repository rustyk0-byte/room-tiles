// Placing markers (marker-edit.ts): the same editing on a map and on a room
// photo - a photo has its one layer and no map extras (layer ranges, bounds).
import { describe, expect, it } from "vitest";
import { MarkerEditor, PHOTO_LAYER, editViewOf, fitInside, savedMarkers, viewLayers, type MarkerEditDeps } from "./marker-edit";
import type { MapData, MapMarker } from "./map";
import type { HomeAssistant, PhotoData, RoomTilesDoc } from "./types";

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
const doc = { maps: [MAP], markers: [mk("m1", "house"), mk("m2", "house", 50, "lamps")], photos: [PHOTO] } as unknown as RoomTilesDoc;

function editor() {
  const calls: { service: string; data: Record<string, unknown> }[] = [];
  const hass = {
    callService: async (_d: string, service: string, data: Record<string, unknown>) => void calls.push({ service, data }),
  } as unknown as HomeAssistant;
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
    expect(savedMarkers(doc, "house").map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(savedMarkers(doc, PHOTO.id).map((m) => m.id)).toEqual(["p1"]);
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
    expect(me.session).toBeUndefined(); // (not "stay": the editor ends)
  });

  it("on a photo: its one layer, Save = set_markers only", async () => {
    const { me, calls } = editor();
    me.start({ kind: "photo", photo: PHOTO });
    expect(me.session).toMatchObject({ view: PHOTO.id, kind: "photo", layer: "house" });
    me.sel = ["p1"];
    me.deleteSelected();
    expect(me.session?.draft).toEqual([]);
    await me.save();
    expect(calls).toEqual([{ service: "set_markers", data: { map: PHOTO.id, markers: [] } }]);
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
