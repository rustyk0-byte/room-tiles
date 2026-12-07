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

describe("a Google home on the dashboard (first step: a board per room)", () => {
  it("each room with devices gets a board of them; every device is in the catalog", async () => {
    let feed: ReturnType<typeof starterFeed> | undefined;
    const { hass } = await googleHass(fakeGoogle(HOME), { feed: () => feed!, change: () => undefined });
    feed = starterFeed(hass);
    const doc = (feed as { data: any }).data;
    expect(doc.areas.map((a: any) => a.id)).toEqual(["office"]);
    expect(doc.areas[0].tiles["5x2"].slice(0, 3)).toEqual([{ entity: "light.main_light", kind: "dimmable_light" }, { entity: "fan.ceiling_fan_with_a_long_name", kind: "fan" }, null]);
    expect(doc.catalog.entries.map((e: any) => e.entity)).toContain("lock.front_door");
    expect(doc.catalog.entries.find((e: any) => e.entity.startsWith("fan.")).short_name.length).toBeLessThanOrEqual(15);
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
