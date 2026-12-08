import { describe, expect, it } from "vitest";
import { render } from "lit";
import "../room-tiles-panel";
import { fakeGoogle, googleHass, type GoogleHome } from "./google-home";
import { deviceIds, homeView, keepIds, syncHouse } from "./google-doc";
import { emptyHouse, type HomeBag } from "../data/local-shared";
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

  it("a starter map: one Home map, a square per shown room, a room's one light as its marker", async () => {
    const { doc } = await newHouse(HOME);
    expect(doc.maps.map((m: any) => [m.id, m.name, m.generated, m.layers[0].name])).toEqual([["home", "Home", true, "Main"]]);
    expect(doc.maps[0].zones.map((z: any) => z.area)).toEqual(["office"]); // (a hidden room: no square)
    expect(doc.markers).toMatchObject([{ map: "home", entity: "light.main_light", layer: "house" }]);
    // two lights in the room: no marker (which would it switch?)
    const two = await newHouse({ ...HOME, devices: [...HOME.devices, { id: "l2", name: "Desk Lamp", roomId: "office", type: "OnOffLight", traits: { onOff: { on: false } } }] });
    expect(two.doc.markers).toEqual([]);
  });

  it("a room added later: hidden (auto add is off) and not filled until it's shown; a removed room goes", async () => {
    const { doc } = await newHouse(HOME);
    const later: GoogleHome = { ...HOME, rooms: [{ id: "office", name: "Office" }, { id: "den", name: "Den" }] };
    const { hass } = await googleHass(fakeGoogle(later), { change: () => undefined });
    expect(syncHouse(doc, hass, [], "en")).toBe(true);
    expect(doc.areas.map((a: any) => [a.id, a.hidden, a.filled])).toEqual([["office", false, true], ["den", true, false]]);
  });
});
