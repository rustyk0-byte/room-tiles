import { describe, expect, it } from "vitest";
import { render } from "lit";
import "../room-tiles-panel";
import { fakeGoogle, googleHass, type GoogleHome } from "./google-home";
import { starterFeed } from "./google-doc";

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
    let feed: ReturnType<typeof starterFeed> | undefined;
    const { hass } = await googleHass(fakeGoogle(HOME), { feed: () => feed!, change: () => undefined });
    feed = starterFeed(hass);
    const doc = (feed as { data: any }).data;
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
    let feed: ReturnType<typeof starterFeed> | undefined;
    const { hass } = await googleHass(fakeGoogle({ ...HOME, devices }), { feed: () => feed!, change: () => undefined });
    feed = starterFeed(hass);
    const office = (feed as { data: any }).data.areas.find((a: any) => a.id === "office");
    const kinds = office.tiles["5x2"].map((t: any) => t?.kind);
    expect(kinds).toEqual([...Array(8).fill("onoff_light"), "fan", "lock"]);
    expect(office.tiles["5x2"][0].entity).toBe("light.lamp_a");
    expect(office.layout).toBe("6x3");
  });

  it("the dashboard draws its tiles, and a tap reaches the device", async () => {
    const google = fakeGoogle(HOME);
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    let feed: ReturnType<typeof starterFeed> | undefined;
    const { hass } = await googleHass(google, { feed: () => feed!, change: (h) => (panel.hass = h) });
    feed = starterFeed(hass);
    panel.hass = hass;
    panel._doc = (feed as { data: unknown }).data;
    const host = document.createElement("div");
    render(panel._renderTile({ kind: "dimmable_light", entity: "light.main_light" }), host);
    expect(host.querySelector(".tile .name")!.textContent!.trim()).toBe("Main Light");
    await hass.callService("light", "turn_off", {}, { entity_id: "light.main_light" });
    expect(google.devices.get("l")!.traits.onOff!.on).toBe(false);
    expect(panel.hass.states["light.main_light"].state).toBe("off");
  });
});
