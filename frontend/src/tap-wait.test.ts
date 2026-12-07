import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import { IN_HA, setHost } from "./host/host";
import type { HomeAssistant } from "./types";

// A tap shows its new value at once; the home's answer can take a while: the
// tile holds the value (rules.ts settleMs, at least Host.holdMs) and shows
// the stopwatch while it waits past a usual answer.
describe("a tap waiting for the device", () => {
  afterEach(() => {
    vi.useRealTimers();
    setHost(IN_HA);
  });

  const setup = () => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const calls: unknown[] = [];
    panel.hass = {
      states: { "light.desk": { entity_id: "light.desk", state: "off", attributes: { friendly_name: "Desk" } } },
      callService: async (...a: unknown[]) => void calls.push(a),
      connection: { subscribeMessage: async () => async () => {} },
    } as unknown as HomeAssistant;
    panel._doc = { areas: [], catalog: { entries: [], hidden: [] } };
    const tile = { kind: "onoff_light", entity: "light.desk" };
    const draw = () => {
      const el = document.createElement("div");
      render(panel._renderTile(tile), el);
      return el;
    };
    return { panel, tile, draw, calls };
  };

  it("no stopwatch for a usual answer; it shows when the answer is slow, and goes with it", () => {
    vi.useFakeTimers();
    const { panel, tile, draw, calls } = setup();
    panel._onSwitch(tile, true);
    expect(calls.length).toBe(1);
    expect(draw().querySelector("rt-switch")!.checked).toBe(true);
    expect(draw().querySelector(".tile-wait")).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(draw().querySelector(".tile-wait")).not.toBeNull();
    panel.hass = { ...panel.hass, states: { "light.desk": { ...panel.hass.states["light.desk"], state: "on" } } };
    expect(draw().querySelector(".tile-wait")).toBeNull();
  });

  it("a home with slow devices holds the tap longer (Google: 20 s)", () => {
    vi.useFakeTimers();
    setHost({ ...IN_HA, holdMs: 20_000 });
    const { panel, tile, draw } = setup();
    panel._onSwitch(tile, true);
    vi.advanceTimersByTime(10_000); // (a light's own window: 3 s)
    expect(draw().querySelector("rt-switch")!.checked).toBe(true);
    vi.advanceTimersByTime(10_100);
    expect(draw().querySelector("rt-switch")!.checked).toBe(false);
    expect(draw().querySelector(".tile-wait")).toBeNull();
  });
});
