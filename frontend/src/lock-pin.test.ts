import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import { IN_HA, setHost } from "./host/host";
import { forgetPins, hasSavedPins, loadPin, savePin, setKeyBox } from "./pin-store";
import type { HomeAssistant } from "./types";

// A lock that wants its code (HA's code_format: to lock and to unlock; a
// Google lock that needs its PIN from the app: to unlock) asks for it first;
// the code is never kept.
describe("unlocking a lock that wants its PIN", () => {
  // (the browser's key: kept in a stand-in for IndexedDB)
  beforeEach(() => {
    let key: CryptoKey | undefined;
    setKeyBox({ get: async () => key, put: async (k) => void (key = k) });
  });
  afterEach(() => {
    localStorage.clear();
    setHost(IN_HA);
    vi.unstubAllGlobals();
  });
  const stored = () => JSON.parse(localStorage.getItem("room-tiles-lock-pins") ?? "{}");
  const settle = () => new Promise((r) => setTimeout(r, 20));
  const setup = (codeFormat?: string, refuse = false, extra: Record<string, unknown> = {}) => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const calls: unknown[][] = [];
    panel.hass = {
      states: { "lock.front": { entity_id: "lock.front", state: "locked", attributes: { friendly_name: "Front Door", ...(codeFormat ? { code_format: codeFormat } : {}), ...extra } } },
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

  it("asks for the PIN, then unlocks with it; a PIN only for unlocking: locking never asks", async () => {
    const { panel, tile, calls, dialog } = setup(".+", false, { pin_unlock_only: true });
    panel._onSwitch(tile, true);
    expect(calls).toEqual([["lock", "lock", { entity_id: "lock.front" }]]);
    panel._onSwitch(tile, false);
    expect(calls.length).toBe(1); // (not yet: the PIN first)
    const d = dialog();
    expect(d.textContent).toContain("Unlock Front Door");
    expect(d.querySelector("input")!.getAttribute("type")).toBe("password");
    expect(d.querySelector("input")!.getAttribute("inputmode")).toBe("text");
    await panel._sendWithPin("2468");
    expect(calls[1]).toEqual(["lock", "unlock", { entity_id: "lock.front", code: "2468" }, undefined, false]);
    expect(panel._pin).toBeUndefined();
  });

  it("HA's code: locking asks for it too, and locks with it", async () => {
    const { panel, tile, calls, dialog } = setup("^\\d{4}$");
    panel._onSwitch(tile, true);
    expect(calls).toEqual([]); // (the PIN first)
    const d = dialog();
    expect(d.textContent).toContain("Lock Front Door");
    expect(d.querySelector("button.primary")!.textContent).toBe("Lock");
    await panel._sendWithPin("2468");
    expect(calls).toEqual([["lock", "lock", { entity_id: "lock.front", code: "2468" }, undefined, false]]);
    expect(panel._pin).toBeUndefined();
  });

  it("a refused PIN asks again with a message; Cancel puts the tile back", async () => {
    const { panel, tile, dialog } = setup("^\\d{4}$", true);
    panel._onSwitch(tile, false);
    expect(dialog().querySelector("input")!.getAttribute("inputmode")).toBe("numeric");
    await panel._sendWithPin("0000");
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
    await ok.panel._sendWithPin("2468");
    expect(Object.keys(stored())).toEqual(["lock.front"]);
    expect(JSON.stringify(stored())).not.toContain("2468"); // (sealed, never in the clear)
    expect(await loadPin("lock.front")).toBe("2468");
    ok.panel._onSwitch(ok.tile, false);
    await settle();
    expect(ok.panel._pin).toBeUndefined(); // (no dialog)
    expect(ok.calls.at(-1)).toEqual(["lock", "unlock", { entity_id: "lock.front", code: "2468" }, undefined, false]);
    // the lock refuses it now: forgotten, and the dialog asks (Remember still ticked)
    const no = setup(".+", true);
    no.panel._onSwitch(no.tile, false);
    await settle();
    expect(stored()).toEqual({});
    expect([no.panel._pin.wrong, no.panel._pin.remember]).toEqual([true, true]);
  });

  it("a dashboard over plain http (no WebCrypto there): no Remember; the app's secure hardware still can", () => {
    vi.stubGlobal("isSecureContext", false);
    const { panel, tile, dialog } = setup(".+");
    panel._onSwitch(tile, false);
    expect(dialog().textContent).not.toContain("Remember on this device");
    setHost({ ...IN_HA, sealer: { seal: async (t) => t, open: async (s) => s } });
    expect(dialog().textContent).toContain("Remember on this device");
  });

  it("each home keeps its own PINs (two Google homes can both have lock.front); losing Google's access forgets every Google home's", async () => {
    const plain = { seal: async (x: string) => `s:${x}`, open: async (x: string) => x.slice(2) };
    setHost({ sealer: plain }); // (Home Assistant: no home key)
    await savePin("lock.front", "1111");
    setHost({ sealer: plain, homeKey: "google:a" });
    expect(hasSavedPins("lock.front")).toBe(false);
    await savePin("lock.front", "2222");
    setHost({ sealer: plain, homeKey: "google:b" });
    await savePin("lock.front", "3333");
    expect(await loadPin("lock.front")).toBe("3333");
    setHost({ sealer: plain, homeKey: "google:a" });
    expect(await loadPin("lock.front")).toBe("2222");
    forgetPins("google:");
    expect(hasSavedPins()).toBe(false);
    setHost({ sealer: plain });
    expect(await loadPin("lock.front")).toBe("1111"); // (Home Assistant's stay)
  });

  it("not ticked: nothing is kept", async () => {
    const { panel, tile } = setup(".+");
    panel._onSwitch(tile, false);
    await panel._sendWithPin("2468");
    expect(stored()).toEqual({});
  });

  it("in the app: sealed by the device's secure hardware (Host.sealer); one it can't open is forgotten", async () => {
    const sealed: string[] = [];
    setHost({ ...IN_HA, sealer: { seal: async (t) => (sealed.push(t), `hw:${sealed.length}`), open: async (s) => sealed[Number(s.slice(3)) - 1] } });
    const { panel, tile } = setup(".+");
    panel._onSwitch(tile, false);
    panel._pin = { ...panel._pin, remember: true };
    await panel._sendWithPin("2468");
    expect(stored()).toEqual({ "lock.front": "hw:1" });
    expect(await loadPin("lock.front")).toBe("2468");
    // its key gone (the app reinstalled): asked again
    setHost({ ...IN_HA, sealer: { seal: async () => "x", open: async () => Promise.reject(new Error("no key")) } });
    expect(await loadPin("lock.front")).toBeNull();
    expect(stored()).toEqual({});
  });
});
