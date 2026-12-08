import { afterEach, describe, expect, it } from "vitest";
import { render } from "lit";
import { savedPins } from "./room-tiles-panel";
import type { HomeAssistant } from "./types";

// A lock that wants its code (HA's code_format; a Google lock that needs its
// PIN from the app) asks for it before unlocking; the code is never kept.
describe("unlocking a lock that wants its PIN", () => {
  afterEach(() => localStorage.clear());
  const setup = (codeFormat?: string, refuse = false) => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const calls: unknown[][] = [];
    panel.hass = {
      states: { "lock.front": { entity_id: "lock.front", state: "locked", attributes: { friendly_name: "Front Door", ...(codeFormat ? { code_format: codeFormat } : {}) } } },
      callService: async (...a: unknown[]) => {
        calls.push(a);
        if (refuse) throw new Error("wrong code");
      },
      connection: { subscribeMessage: async () => async () => {} },
    } as unknown as HomeAssistant;
    panel._doc = { areas: [], catalog: { entries: [], hidden: [] } };
    const tile = { kind: "lock", entity: "lock.front" };
    const dialog = () => {
      const el = document.createElement("div");
      render(panel._renderPin(), el);
      return el;
    };
    return { panel, tile, calls, dialog };
  };

  it("no code wanted: unlocks at once, as before", () => {
    const { panel, tile, calls } = setup();
    panel._onSwitch(tile, false);
    expect(calls).toEqual([["lock", "unlock", { entity_id: "lock.front" }]]);
    expect(panel._pin).toBeUndefined();
  });

  it("asks for the PIN, then unlocks with it; locking never asks", async () => {
    const { panel, tile, calls, dialog } = setup(".+");
    panel._onSwitch(tile, true);
    expect(calls).toEqual([["lock", "lock", { entity_id: "lock.front" }]]);
    panel._onSwitch(tile, false);
    expect(calls.length).toBe(1); // (not yet: the PIN first)
    const d = dialog();
    expect(d.textContent).toContain("Unlock Front Door");
    expect(d.querySelector("input")!.getAttribute("type")).toBe("password");
    expect(d.querySelector("input")!.getAttribute("inputmode")).toBe("text");
    await panel._unlockWithPin("2468");
    expect(calls[1]).toEqual(["lock", "unlock", { entity_id: "lock.front", code: "2468" }, undefined, false]);
    expect(panel._pin).toBeUndefined();
  });

  it("a refused PIN asks again with a message; Cancel puts the tile back", async () => {
    const { panel, tile, dialog } = setup("^\\d{4}$", true);
    panel._onSwitch(tile, false);
    expect(dialog().querySelector("input")!.getAttribute("inputmode")).toBe("numeric");
    await panel._unlockWithPin("0000");
    expect(panel._pin.wrong).toBe(true);
    expect(dialog().querySelector("[role=alert]")!.textContent).toContain("Check the PIN");
    expect(panel._pending["lock.front"]).toBeUndefined();
    panel._cancelPin();
    expect(panel._pin).toBeUndefined();
    expect(panel._pending["lock.front"]).toBeUndefined();
  });

  it("Remember on this device: the next unlock needs no PIN; a refused one is forgotten and asked again", async () => {
    const ok = setup(".+");
    ok.panel._onSwitch(ok.tile, false);
    expect(ok.dialog().textContent).toContain("Remember on this device");
    ok.panel._pin = { ...ok.panel._pin, remember: true };
    await ok.panel._unlockWithPin("2468");
    expect(savedPins()).toEqual({ "lock.front": "2468" });
    ok.panel._onSwitch(ok.tile, false);
    await Promise.resolve();
    expect(ok.panel._pin).toBeUndefined(); // (no dialog)
    expect(ok.calls.at(-1)).toEqual(["lock", "unlock", { entity_id: "lock.front", code: "2468" }, undefined, false]);
    // the lock refuses it now: forgotten, and the dialog asks (Remember still ticked)
    const no = setup(".+", true);
    no.panel._onSwitch(no.tile, false);
    await new Promise((r) => setTimeout(r));
    expect(savedPins()).toEqual({});
    expect([no.panel._pin.wrong, no.panel._pin.remember]).toEqual([true, true]);
  });

  it("not ticked: nothing is kept", async () => {
    const { panel, tile } = setup(".+");
    panel._onSwitch(tile, false);
    await panel._unlockWithPin("2468");
    expect(savedPins()).toEqual({});
  });
});
