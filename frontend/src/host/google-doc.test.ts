import { describe, expect, it } from "vitest";
import { render } from "lit";
import "../room-tiles-panel";
import { fakeGoogle, googleHass, type GoogleHome } from "./google-home";
import { deviceIds, deviceRooms, foundAppliances, homeView, keepIds, ownVacuumAreas, roomMoves, roomNames, backByRoom, syncHouse } from "./google-doc";
import { emptyHouse, type HomeBag } from "../data/local-shared";
import { applyEdit } from "../core/house";
import { houseHome } from "./google-doc";
import type { HomeAssistant } from "../types";

/** A new house for the home, by the integration's rules (what the app keeps). */
async function newHouse(home: GoogleHome, change: (h: HomeAssistant) => void = () => undefined) {
  const bag: HomeBag = {};
  const google = fakeGoogle(home);
  const { hass } = await googleHass(google, { ids: (d) => deviceIds(d, bag).ids, change });
  const doc = emptyHouse();
  syncHouse(doc, hass, [], "en", bag);
  return { google, hass, doc: doc as any, bag };
}

const HOME: GoogleHome = {
  structure: { id: "s", name: "Home" },
  rooms: [{ id: "office", name: "Office" }, { id: "empty", name: "Empty Room" }],
  devices: [
    { id: "l", name: "Main Light", roomId: "office", type: "DimmableLight", traits: { onOff: { on: true }, level: { level: 254 } } },
    { id: "f", name: "Ceiling Fan With A Long Name", roomId: "office", type: "Fan", traits: { onOff: { on: false }, fan: { percent: 0 } } },
    { id: "k", name: "Front Door", type: "DoorLock", traits: { lock: { state: "locked" } } },
  ],
};

describe("a Google home on the dashboard: the integration's starting rules", () => {
  it("rooms in order, automatic boards, short names; what's on a board is in the catalog", async () => {
    const { doc } = await newHouse(HOME);
    // by name; a room with nothing to show starts hidden
    expect(doc.areas.map((a: any) => [a.id, a.hidden, a.layout])).toEqual([["empty", true, null], ["office", false, "5x2"]]);
    const office = doc.areas[1];
    expect(office.tiles["5x2"].slice(0, 3)).toEqual([{ entity: "light.main_light", kind: "dimmable_light" }, { entity: "fan.ceiling_fan_with_a_long_name", kind: "fan" }, null]);
    expect(office.tiles["6x3"]).toHaveLength(18);
    // the lock is in no room: on no board, so not in the catalog either
    expect(doc.catalog.entries.map((e: any) => e.entity)).toEqual(["light.main_light", "fan.ceiling_fan_with_a_long_name"]);
    const fan = doc.catalog.entries[1];
    expect([fan.short_name, fan.review]).toEqual(["Clng Fan With A", true]);
  });

  it("many devices: every kind gets a place on the small board, lights first", async () => {
    const devices: GoogleHome["devices"] = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, name: `Lamp ${String.fromCharCode(76 - i)}`, roomId: "office", type: "OnOffLight", traits: { onOff: { on: false } } })),
      { id: "f", name: "Fan", roomId: "office", type: "Fan", traits: { onOff: { on: false }, fan: { percent: 0 } } },
      { id: "k", name: "Door", roomId: "office", type: "DoorLock", traits: { lock: { state: "locked" } } },
    ];
    const { doc } = await newHouse({ ...HOME, devices });
    const office = doc.areas.find((a: any) => a.id === "office");
    const kinds = office.tiles["5x2"].map((t: any) => t?.kind);
    expect(kinds).toEqual([...Array(8).fill("onoff_light"), "fan", "lock"]);
    expect(office.tiles["5x2"][0].entity).toBe("light.lamp_a");
    expect(office.layout).toBe("6x3");
  });

  it("the dashboard draws its tiles, and a tap reaches the device", async () => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const { google, hass, doc } = await newHouse(HOME, (h) => (panel.hass = h));
    panel.hass = hass;
    panel._doc = { ...doc, ...homeView(doc, hass) };
    const host = document.createElement("div");
    render(panel._renderTile({ kind: "dimmable_light", entity: "light.main_light" }), host);
    expect(host.querySelector(".tile .name")!.textContent!.trim()).toBe("Main Light");
    await hass.callService("light", "turn_off", {}, { entity_id: "light.main_light" });
    expect(google.devices.get("l")!.traits.onOff!.on).toBe(false);
    expect(panel.hass.states["light.main_light"].state).toBe("off");
  });
});

describe("a Google home's house as the home changes", () => {
  it("a renamed device keeps its entity id (the boards name it); a new one joins the tile list, not a board", async () => {
    const { hass, doc, bag } = await newHouse(HOME);
    keepIds(bag, new Map(Object.entries(hass.entities!).map(([ent, e]) => [e.device_id!, ent])));
    const renamed: GoogleHome = {
      ...HOME,
      devices: [
        { ...HOME.devices[0], name: "Big Lamp" },
        ...HOME.devices.slice(1),
        { id: "n", name: "New Lamp", roomId: "office", type: "OnOffLight", traits: { onOff: { on: false } } },
      ],
    };
    const got = deviceIds(renamed.devices, bag);
    expect(got.ids.get("l")).toBe("light.main_light");
    expect(got.added).toEqual(["light.new_lamp"]);
    const { hass: h2 } = await googleHass(fakeGoogle(renamed), { ids: () => got.ids, change: () => undefined });
    expect(doc.catalog.entries.find((e: any) => e.entity === "light.main_light").short_name).toBe("Main Light");
    expect(syncHouse(doc, h2, got.added, "en", bag)).toBe(true);
    const office = doc.areas.find((a: any) => a.id === "office");
    expect(office.tiles["5x2"][0].entity).toBe("light.main_light");
    // its short name follows the new name (as Home Assistant does on a rename)
    expect(doc.catalog.entries.find((e: any) => e.entity === "light.main_light").short_name).toBe("Big Lamp");
    expect(office.tiles["5x2"].some((t: any) => t?.entity === "light.new_lamp")).toBe(false);
    expect(doc.catalog.entries.find((e: any) => e.entity === "light.new_lamp")).toMatchObject({ auto: true, short_name: "New Lamp" });
    // nothing new: nothing changes
    expect(syncHouse(doc, h2, [], "en", bag)).toBe(false);
  });

  it("a starter map: one Home map, a square per shown room, a room's one light as its marker, its tiles on Rooms", async () => {
    const { doc } = await newHouse(HOME);
    expect(doc.maps.map((m: any) => [m.id, m.name, m.generated, m.layers.map((l: any) => [l.name, l.min_zoom, l.max_zoom])])).toEqual([
      ["home", "Home", true, [["Main", 1, 2], ["Rooms", 2, null]]],
    ]);
    expect(doc.maps[0].zones.map((z: any) => z.area)).toEqual(["office"]); // (a hidden room: no square)
    const office = doc.areas.find((a: any) => a.id === "office");
    const board = office.tiles["5x2"].filter((t: any) => t?.entity).map((t: any) => t.entity);
    expect(doc.markers.filter((m: any) => m.layer === "house")).toMatchObject([{ map: "home", entity: "light.main_light" }]);
    expect(doc.markers.filter((m: any) => m.layer === "rooms").map((m: any) => m.entity)).toEqual(board);
    // two lights in the room: no lights marker (which would it switch?) - its tiles still on Rooms
    const two = await newHouse({ ...HOME, devices: [...HOME.devices, { id: "l2", name: "Desk Lamp", roomId: "office", type: "OnOffLight", traits: { onOff: { on: false } } }] });
    expect(two.doc.markers.filter((m: any) => m.layer === "house")).toEqual([]);
    expect(two.doc.markers.filter((m: any) => m.layer === "rooms").length).toBeGreaterThan(1);
  });

  it("a room added later: hidden (auto add is off) and not filled until it's shown; a removed room goes", async () => {
    const { doc } = await newHouse(HOME);
    const later: GoogleHome = { ...HOME, rooms: [{ id: "office", name: "Office" }, { id: "den", name: "Den" }] };
    const { hass } = await googleHass(fakeGoogle(later), { change: () => undefined });
    expect(syncHouse(doc, hass, [], "en")).toBe(true);
    expect(doc.areas.map((a: any) => [a.id, a.hidden, a.filled])).toEqual([["office", false, true], ["den", true, false]]);
  });
});

describe("A Google home's appliances (the Appliances page)", () => {
  const LAUNDRY: GoogleHome = {
    structure: { id: "s", name: "Home" },
    rooms: [{ id: "garage", name: "Garage" }],
    devices: [
      { id: "w", name: "Washer", roomId: "garage", type: "LaundryWasher", traits: { operational: { state: "stopped" } } },
      { id: "d", name: "Dryer", roomId: "garage", type: "LaundryDryer", traits: { operational: { state: "running" } } },
    ],
  };

  it("one washer and one dryer: offered as one Laundry tile, the dryer on top; set up: their tile", async () => {
    let appliances: any[] = [];
    let latest: HomeAssistant | undefined;
    const google = fakeGoogle(LAUNDRY);
    const g = await googleHass(google, { change: (h) => (latest = h), appliances: () => appliances });
    const doc: any = emptyHouse();
    const found = foundAppliances(doc, g.hass, "en");
    expect(found.offered.map((f) => [f.id, f.name, f.units.map((u) => [u.id, u.preset, u.status])])).toEqual([
      ["laundry", "Laundry", [["dryer", "matter_dryer", "sensor.dryer"], ["washer", "matter_washer", "sensor.washer"]]],
    ]);
    expect(homeView(doc, g.hass).appliance_found).toEqual(found.offered);
    // set up as offered: no longer found, and its tile is in the home
    appliances = doc.appliances = found.offered.map(({ notes: _n, ...a }) => a);
    expect(foundAppliances(doc, g.hass, "en").offered).toEqual([]);
    g.refresh();
    const st = latest!.states["sensor.room_tiles_laundry"];
    expect(st.attributes.tile).toBe("Dryer|drying|Running|shirt|;Washer|idle||shirt|");
    expect(latest!.entities!["sensor.room_tiles_laundry"].device_id).toBe("d"); // (its room: the top machine's)
    g.stop();
  });

  it("set up through the house's edits: on the room's board; together, then apart again", async () => {
    const { hass, doc } = await newHouse(LAUNDRY);
    const home = () => houseHome(hass, "en", doc);
    const garage = () => doc.areas.find((a: any) => a.id === "garage");
    expect(garage().tiles["5x2"].filter(Boolean)).toEqual([]); // (the raw machines are no tiles)
    const offered = homeView(doc, hass).appliance_found!.map(({ notes: _n, ...a }: any) => a);
    // apart: two tiles
    for (const u of offered[0].units) {
      const r: any = applyEdit(doc, "set_appliance", { appliance: { id: u.id, name: u.label, units: [{ ...u, finished: "done", clear: [] }] } }, home());
      expect(r.answer).toEqual({ entity: `sensor.room_tiles_${u.id}`, ask: [] });
    }
    expect(garage().tiles["5x2"].filter(Boolean).map((t: any) => t.entity)).toEqual(["sensor.room_tiles_dryer", "sensor.room_tiles_washer"]);
    // together: one Laundry tile
    applyEdit(doc, "combine_appliances", { appliance: "dryer", with: "washer" }, home());
    expect(doc.appliances.map((a: any) => [a.id, a.name, a.units.map((u: any) => [u.id, u.finished, u.clear])])).toEqual([
      ["dryer", "Laundry", [["dryer", "done", []], ["washer", "waiting", ["unit:dryer"]]]],
    ]);
    expect(garage().tiles["5x2"].filter(Boolean).map((t: any) => t.entity)).toEqual(["sensor.room_tiles_dryer"]);
    expect(doc.catalog.entries.find((e: any) => e.entity === "sensor.room_tiles_dryer").short_name).toBe("Laundry"); // (the tile is renamed too)
    // apart again
    const r: any = applyEdit(doc, "split_appliance", { appliance: "dryer", unit: "washer" }, home());
    expect(r.answer.entity).toBe("sensor.room_tiles_washer");
    expect(doc.catalog.entries.map((e: any) => e.entity).sort()).toEqual(["sensor.room_tiles_dryer", "sensor.room_tiles_washer"]);
  });

  it("a dishwasher: offered on its own; set up: a running cycle on its tile, on its room's board", async () => {
    const KITCHEN: GoogleHome = {
      structure: { id: "s", name: "Home" },
      rooms: [{ id: "kitchen", name: "Kitchen" }],
      devices: [
        { id: "dw", name: "Dishwasher", roomId: "kitchen", type: "Dishwasher", traits: { operational: { state: "running", phases: ["Pre-wash", "Main wash", "Rinse", "Dry"], phase: 1, countdown: 1800 } } },
      ],
    };
    const { hass, doc } = await newHouse(KITCHEN);
    const found = homeView(doc, hass).appliance_found!;
    expect(found.map((f) => [f.id, f.name, f.units.map((u) => [u.id, u.label, u.preset, u.status])])).toEqual([
      ["dishwasher", "Dishwasher", [["dishwasher", "Dishwasher", "matter_dishwasher", "sensor.dishwasher"]]],
    ]);
    const r: any = applyEdit(doc, "set_appliance", { appliance: (({ notes: _n, ...a }) => a)(found[0]) }, houseHome(hass, "en", doc));
    expect(r.answer).toEqual({ entity: "sensor.room_tiles_dishwasher", ask: [] });
    expect(doc.areas.find((a: any) => a.id === "kitchen").tiles["5x2"].filter(Boolean).map((t: any) => t.entity)).toContain("sensor.room_tiles_dishwasher");
    const g = await googleHass(fakeGoogle(KITCHEN), { change: () => undefined, appliances: () => doc.appliances });
    const st = g.hass.states["sensor.room_tiles_dishwasher"];
    expect([st.state, st.attributes.tile]).toEqual(["active", "Dishwasher|washing|Main wash|plate|~30m"]);
    g.stop();
  });

  it("two dishwashers (a double drawer): each named after its machine; one tile together - Dishwashers", async () => {
    const DRAWERS: GoogleHome = {
      structure: { id: "s", name: "Home" },
      rooms: [{ id: "kitchen", name: "Kitchen" }],
      devices: [
        { id: "up", name: "Upper Drawer", roomId: "kitchen", type: "Dishwasher", traits: { operational: { state: "stopped" } } },
        { id: "lo", name: "Lower Drawer", roomId: "kitchen", type: "Dishwasher", traits: { operational: { state: "stopped" } } },
      ],
    };
    const { hass, doc } = await newHouse(DRAWERS);
    const found = homeView(doc, hass).appliance_found!;
    expect(found.map((f) => [f.id, f.name])).toEqual([["dishwasher", "Lower Drawer"], ["dishwasher_2", "Upper Drawer"]]);
    for (const f of found) applyEdit(doc, "set_appliance", { appliance: (({ notes: _n, ...a }) => a)(f) }, houseHome(hass, "en", doc));
    applyEdit(doc, "combine_appliances", { appliance: "dishwasher_2", with: "dishwasher" }, houseHome(hass, "en", doc));
    expect(doc.appliances.map((a: any) => [a.id, a.name, a.units.map((u: any) => u.id)])).toEqual([["dishwasher_2", "Dishwashers", ["dishwasher", "dishwasher_2"]]]);
    const g = await googleHass(fakeGoogle(DRAWERS), { change: () => undefined, appliances: () => doc.appliances });
    expect(g.hass.states["sensor.room_tiles_dishwasher_2"].attributes.tile).toBe("Upper Drawer|idle||plate|;Lower Drawer|idle||plate|");
    g.stop();
  });

  it("each on its own otherwise, named after the machine when two share a name; ignored ones apart", async () => {
    const home: GoogleHome = { ...LAUNDRY, devices: [...LAUNDRY.devices, { id: "w2", name: "Basement Washer", type: "LaundryWasher", traits: {} }] };
    const g = await googleHass(fakeGoogle(home), { change: () => undefined });
    const doc: any = emptyHouse();
    const found = foundAppliances(doc, g.hass, "en");
    expect(found.offered.map((f) => [f.id, f.name])).toEqual([["washer", "Basement Washer"], ["dryer", "Dryer"], ["washer_2", "Washer"]]);
    doc.ignored = ["sensor.basement_washer"];
    const again = foundAppliances(doc, g.hass, "en");
    expect(again.ignored.map((f) => f.name)).toEqual(["Basement Washer"]);
    expect(again.offered.map((f) => f.id)).toEqual(["dryer", "washer_2"]);
    g.stop();
  });
});

describe("devices moved to other rooms in Google Home (a service linked again)", () => {
  const sum = (m: ReturnType<typeof roomMoves>) => ({ ask: m.ask, count: m.moves.length });
  /** every device moved, by the room it goes back to */
  const all = (m: ReturnType<typeof roomMoves>) => backByRoom(m.moves, m.moves.map((x) => x.device));
  const rooms = [
    { id: "kitchen", name: "Kitchen" },
    { id: "office", name: "Office" },
    { id: "porch", name: "Porch" },
    { id: "shed", name: "Shed" },
  ];
  const lamp = (id: string, name: string, roomId?: string) => ({ id, name, roomId, type: "OnOffLight", traits: { onOff: { on: false } } });
  /** 20 lamps: 8 in the kitchen, 8 in the office, 4 on the porch */
  const devices = Array.from({ length: 20 }, (_, i) => lamp(`d${i}`, `Lamp ${i}`, i < 8 ? "kitchen" : i < 16 ? "office" : "porch"));
  const HOUSE: GoogleHome = { structure: { id: "s", name: "Home" }, rooms, devices };
  /** the home opened: its hass and ids (the bag as the house keeps it) */
  async function open(home: GoogleHome, bag: HomeBag) {
    const got = deviceIds(home.devices, bag);
    const { hass } = await googleHass(fakeGoogle(home), { ids: () => got.ids, change: () => undefined });
    return { hass, ids: got.ids };
  }
  /** a bag that saw HOUSE once (ids and rooms kept) */
  async function seen(): Promise<HomeBag> {
    const bag: HomeBag = {};
    const { hass, ids } = await open(HOUSE, bag);
    keepIds(bag, ids);
    bag.rooms = deviceRooms(hass, ids);
    bag.roomNames = roomNames(hass);
    return bag;
  }

  it("each device's room is kept by its entity id (stays the same when Google gives the device a new id)", async () => {
    const bag = await seen();
    expect(bag.rooms).toMatchObject({ "light.lamp_0": "kitchen", "light.lamp_8": "office", "light.lamp_19": "porch" });
  });

  it("nothing kept yet (the first open): nothing to ask", async () => {
    const bag: HomeBag = {};
    const { hass, ids } = await open(HOUSE, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: false, count: 0 });
  });

  it("one or two moved: the user did that - followed, no question", async () => {
    const bag = await seen();
    const moved = { ...HOUSE, devices: devices.map((d) => (d.id === "d0" || d.id === "d9" ? { ...d, roomId: "porch" } : d)) };
    const { hass, ids } = await open(moved, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: false, count: 2 });
  });

  it("linked again: every device back with a new id, all in one room - asked; each goes back to its own room", async () => {
    const bag = await seen();
    const relinked = { ...HOUSE, devices: devices.map((d) => ({ ...d, id: `new-${d.id}`, roomId: "shed" })) };
    const { hass, ids } = await open(relinked, bag);
    expect(ids.get("new-d0")).toBe("light.lamp_0"); // (the same entity: named alike)
    const m = roomMoves(bag, hass, ids);
    expect(m.ask).toBe(true);
    expect(m.moves.length).toBe(20);
    expect(all(m).get("kitchen")).toEqual(["new-d0", "new-d1", "new-d2", "new-d3", "new-d4", "new-d5", "new-d6", "new-d7"]);
    expect(all(m).get("porch")).toEqual(["new-d16", "new-d17", "new-d18", "new-d19"]);
    expect(all(m).has("shed")).toBe(false);
  });

  it("some devices linked again (new ids) land in no room: asked", async () => {
    const bag = await seen();
    const relinked = { ...HOUSE, devices: devices.map((d, i) => (i < 4 ? { ...d, id: `new-${d.id}`, roomId: undefined } : d)) };
    const { hass, ids } = await open(relinked, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: true, count: 4 });
  });

  it("the user sets up a new room and moves a few lamps into it: no question", async () => {
    const bag = await seen();
    const den = { ...HOUSE, rooms: [...rooms, { id: "den", name: "Den" }], devices: devices.map((d, i) => (i < 5 ? { ...d, roomId: "den" } : d)) };
    const { hass, ids } = await open(den, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: false, count: 5 });
  });

  it("five moved into a room that was there before: asked; a third of the home moved: asked", async () => {
    const bag = await seen();
    const five = { ...HOUSE, devices: devices.map((d, i) => (i < 5 ? { ...d, roomId: "porch" } : d)) };
    const a = await open(five, bag);
    expect(sum(roomMoves(bag, a.hass, a.ids))).toEqual({ ask: true, count: 5 });
    const rooms2 = [...rooms, { id: "den", name: "Den" }, { id: "hall", name: "Hall" }];
    const spread = { ...HOUSE, rooms: rooms2, devices: devices.map((d, i) => (i < 6 ? { ...d, roomId: i % 2 ? "den" : "hall" } : d)) };
    const b = await open(spread, bag);
    expect(sum(roomMoves(bag, b.hass, b.ids))).toEqual({ ask: true, count: 6 });
  });

  it("a room deleted and made again with the same name (a new id): its devices go back to the new one", async () => {
    const bag = await seen();
    const again = {
      ...HOUSE,
      rooms: [...rooms.filter((r) => r.id !== "kitchen"), { id: "kitchen-2", name: "kitchen " }],
      devices: devices.map((d) => ({ ...d, id: `new-${d.id}`, roomId: "shed" })),
    };
    const { hass, ids } = await open(again, bag);
    const m = roomMoves(bag, hass, ids);
    expect(sum(m)).toEqual({ ask: true, count: 20 });
    expect(all(m).get("kitchen-2")).toHaveLength(8);
    expect(all(m).has("kitchen")).toBe(false);
    // (already in the room made again: not moved)
    const stayed = { ...again, devices: devices.map((d) => ({ ...d, roomId: d.roomId === "kitchen" ? "kitchen-2" : d.roomId })) };
    const b = await open(stayed, bag);
    expect(sum(roomMoves(bag, b.hass, b.ids))).toEqual({ ask: false, count: 0 });
  });

  it("two rooms with that name now: which one is unclear - its devices aren't counted", async () => {
    const bag = await seen();
    const two = {
      ...HOUSE,
      rooms: [...rooms.filter((r) => r.id !== "kitchen"), { id: "k1", name: "Kitchen" }, { id: "k2", name: "Kitchen" }],
      devices: devices.map((d) => (d.roomId === "kitchen" ? { ...d, roomId: "shed" } : d)),
    };
    const { hass, ids } = await open(two, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: false, count: 0 });
  });

  it("each row: the device's name, the room it's in now and the one it goes back to - by name", async () => {
    const bag = await seen();
    const moved = { ...HOUSE, devices: devices.map((d) => (d.id === "d9" ? { ...d, roomId: undefined } : d.id === "d0" ? { ...d, roomId: "porch" } : d)) };
    const { hass, ids } = await open(moved, bag);
    expect(roomMoves(bag, hass, ids).moves).toEqual([
      { device: "d0", entity: "light.lamp_0", name: "Lamp 0", now: "porch", back: "kitchen" },
      { device: "d9", entity: "light.lamp_9", name: "Lamp 9", now: null, back: "office" },
    ]);
  });

  it("after a restore: asked for even one device in another room; none: nothing asked", async () => {
    const bag = await seen();
    const one = { ...HOUSE, devices: devices.map((d) => (d.id === "d0" ? { ...d, roomId: "porch" } : d)) };
    const a = await open(one, bag);
    expect(sum(roomMoves(bag, a.hass, a.ids, { any: true }))).toEqual({ ask: true, count: 1 });
    const b = await open(HOUSE, bag);
    expect(sum(roomMoves(bag, b.hass, b.ids, { any: true }))).toEqual({ ask: false, count: 0 });
  });

  it("only the devices picked go back, one move per room", async () => {
    const bag = await seen();
    const relinked = { ...HOUSE, devices: devices.map((d) => ({ ...d, roomId: "shed" })) };
    const { hass, ids } = await open(relinked, bag);
    const m = roomMoves(bag, hass, ids);
    expect([...backByRoom(m.moves, ["d0", "d1", "d9", "nope"])]).toEqual([
      ["kitchen", ["d0", "d1"]],
      ["office", ["d9"]],
    ]);
  });

  it("a device whose room was removed isn't counted (there's no room to put it back in)", async () => {
    const bag = await seen();
    const gone = { ...HOUSE, rooms: rooms.filter((r) => r.id !== "kitchen"), devices: devices.map((d) => (d.roomId === "kitchen" ? { ...d, roomId: "shed" } : d)) };
    const { hass, ids } = await open(gone, bag);
    expect(sum(roomMoves(bag, hass, ids))).toEqual({ ask: false, count: 0 });
  });
});

describe("A Google home's robot vacuum", () => {
  const HOME_VAC: GoogleHome = {
    structure: { id: "s", name: "Home" },
    rooms: [{ id: "office", name: "Office" }],
    devices: [
      { id: "l", name: "Desk Lamp", roomId: "office", type: "OnOffLightDevice", traits: { onOff: { on: false } } },
      { id: "v", name: "Matic", roomId: "office", type: "RoboticVacuumCleaner", traits: { vacuum: { state: 66, areas: [{ id: 1, name: "Office" }] } } },
    ],
  } as unknown as GoogleHome;

  it("the vacuum itself is never a tile; set up: one vacuum tile, its own", async () => {
    const { hass, doc } = await newHouse(HOME_VAC);
    const office = () => doc.areas.find((a: any) => a.id === "office");
    const tiles = () => office().tiles["5x2"].filter(Boolean).map((t: any) => t.entity);
    expect(tiles().some((e: string) => e.startsWith("vacuum."))).toBe(false);
    expect(doc.catalog.entries.some((e: any) => e.entity.startsWith("vacuum."))).toBe(false);
    const vacuum = Object.keys(hass.states).find((e) => e.startsWith("vacuum."))!;
    expect(hass.entities![vacuum].device_id).toBeTruthy(); // (the vacuum is in the home, in the Office)
    const r: any = applyEdit(doc, "set_robot", { robot: { id: "matic", name: "Matic", vacuum, error: null, preset: "matter" } }, houseHome(hass, "en", doc));
    expect(r.answer.entity).toBe("sensor.room_tiles_matic");
    expect(tiles().filter((e: string) => e === "sensor.room_tiles_matic" || e.startsWith("vacuum."))).toEqual(["sensor.room_tiles_matic"]);
  });
});

describe("A Google home's vacuum areas are every vacuum's and stand for themselves", () => {
  it("one drawn for one vacuum or with a room gets an id of its own; matches to its old id follow it", () => {
    const house = {
      robots: [{ id: "matic", vacuum: "vacuum.matic", rooms: { "1": "vacuum.matic#bar", "2": "kitchen" } }],
      maps: [
        {
          zones: [
            { id: "a", vacuum: "vacuum.matic", area: "kitchen" },
            { id: "b", vacuum: "vacuum.matic", area: null },
            { id: "c", vacuum: "vacuum.matic", area: "vacuum.matic#bar" },
            { id: "d", vacuum: null, area: "kitchen" },
            { id: "e", vacuum: "vacuum.*", area: "vacuum.*#ok" },
          ],
        },
        { zones: [{ id: "c2", vacuum: "vacuum.matic", area: "vacuum.matic#bar" }] },
      ],
    };
    expect(ownVacuumAreas(house as never)).toBe(true);
    const [a, b, c, d, e] = house.maps[0].zones;
    for (const z of [a, b, c]) expect(z).toMatchObject({ vacuum: "vacuum.*", area: expect.stringMatching(/^vacuum\.\*#/) });
    expect(new Set([a.area, b.area, c.area]).size).toBe(3);
    expect(house.maps[1].zones[0].area).toBe(c.area); // (the same area on another map: still one)
    expect(house.robots[0].rooms).toEqual({ "1": c.area, "2": "kitchen" });
    expect(d).toMatchObject({ vacuum: null, area: "kitchen" }); // (a room stays a room)
    expect(e).toMatchObject({ vacuum: "vacuum.*", area: "vacuum.*#ok" });
    expect(ownVacuumAreas(house as never)).toBe(false);
  });
});
