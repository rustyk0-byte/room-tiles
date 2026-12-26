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

// Skipping starts a paused player: the pause pressed just before, which HA
// has, must not be waited for again.
describe("a music tile's buttons", () => {
  afterEach(() => vi.useRealTimers());

  it("pause, then skip: playing, no stopwatch; a tap on the tile opens its volume", () => {
    vi.useFakeTimers();
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const calls: unknown[][] = [];
    const now = (state: string) =>
      (panel.hass = {
        states: { "media_player.a": { entity_id: "media_player.a", state, attributes: { friendly_name: "Kitchen", media_title: "Slow Tide", supported_features: 1 | 32 | 16384 } } },
        callService: async (...a: unknown[]) => void calls.push(a),
        connection: { subscribeMessage: async () => async () => {} },
      } as unknown as HomeAssistant);
    now("playing");
    panel._doc = { areas: [], catalog: { entries: [], hidden: [] } };
    const draw = () => {
      const el = document.createElement("div");
      render(panel._renderTile({ kind: "music", entity: "media_player.a" }), el);
      return el;
    };
    const button = () => draw().querySelector<HTMLElement>(".mus.main")!;
    button().click();
    expect(button().dataset.music).toBe("play"); // (at once)
    now("paused");
    draw().querySelector<HTMLElement>(".mus.side")!.click();
    now("playing");
    vi.advanceTimersByTime(1000);
    expect(button().dataset.music).toBe("pause");
    expect(draw().querySelector(".tile-wait")).toBeNull();
    expect(calls.map((c) => c[1])).toEqual(["media_pause", "media_next_track"]);
    expect(panel._music).toBeUndefined();
    draw().querySelector<HTMLElement>(".tile")!.click();
    expect(panel._music).toEqual({ entity: "media_player.a", name: "Kitchen" });
  });
});

// A vacuum queue command (add a room, start...) shows when the robot sensor
// changes; past a usual answer, the queue bar and the tapped room show the
// stopwatch until the queue or the vacuum changes.
describe("a vacuum queue command waiting for the vacuum", () => {
  afterEach(() => vi.useRealTimers());

  it("the stopwatch after a second, gone once the queue shows the change", () => {
    vi.useFakeTimers();
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const sensor = (queue: string[]) => ({ entity_id: "sensor.room_tiles_matic", state: "docked", attributes: { robot: "matic", vacuum: "vacuum.matic", clean_area: true, queue, current: "", tile: "docked|Docked||" } });
    panel.hass = {
      states: { "sensor.room_tiles_matic": sensor([]), "vacuum.matic": { entity_id: "vacuum.matic", state: "docked", attributes: {} } },
      callService: async () => {},
      connection: { subscribeMessage: async () => async () => {} },
    } as unknown as HomeAssistant;
    panel._doc = { areas: [{ id: "kitchen", name: "Kitchen" }], catalog: { entries: [], hidden: [] }, vacuums: { "vacuum.matic": { areas: ["kitchen"] } } };
    const q = () => ({ robot: "matic", sensor: "sensor.room_tiles_matic", vacuum: "vacuum.matic", name: "Matic", queue: panel.hass.states["sensor.room_tiles_matic"].attributes.queue, current: null, cleanable: ["kitchen"], cls: "docked", mode: "both", modes: [], vacuumed: [], dock: false });
    const draw = () => {
      const el = document.createElement("div");
      render(panel._renderQueueBar(q()), el);
      return el;
    };
    panel._queueTap(q(), "kitchen");
    expect(draw().querySelector(".rt-stopwatch")).toBeNull(); // (a usual answer: none)
    vi.advanceTimersByTime(1100);
    const el = draw();
    expect(el.querySelector(".qstatus .rt-stopwatch")).not.toBeNull();
    expect(el.querySelector(".qarea .rt-stopwatch")).not.toBeNull();
    panel.hass = { ...panel.hass, states: { ...panel.hass.states, "sensor.room_tiles_matic": sensor(["kitchen"]) } };
    expect(draw().querySelector(".rt-stopwatch")).toBeNull();
  });
});

// Not in step with Home Assistant (reconnecting, back from sleep) past a
// usual moment: a stopwatch over the screen.
describe("waiting for Home Assistant", () => {
  afterEach(() => vi.useRealTimers());

  it("the stopwatch after a second of hass.connected false, gone once in step", () => {
    vi.useFakeTimers();
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    panel.hass = { states: {}, connected: false } as unknown as HomeAssistant;
    const draw = () => {
      const el = document.createElement("div");
      render(panel._syncWait(), el);
      return el.querySelector(".sync-wait .rt-stopwatch");
    };
    expect(draw()).toBeNull();
    vi.advanceTimersByTime(1100);
    expect(draw()).not.toBeNull();
    panel.hass = { states: {}, connected: true } as unknown as HomeAssistant;
    expect(draw()).toBeNull();
  });

  it("the cleaning choice: only the vacuum's own choices; a tap sends it; rooms still to mop marked", () => {
    const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, any>;
    const calls: unknown[] = [];
    panel.hass = {
      states: { "vacuum.matic": { entity_id: "vacuum.matic", state: "returning", attributes: {} } },
      callService: async (_d: string, _s: string, data: unknown) => void calls.push(data),
      connection: { subscribeMessage: async () => async () => {} },
    } as unknown as HomeAssistant;
    panel._doc = { areas: [{ id: "kitchen", name: "Kitchen" }, { id: "hall", name: "Hall" }], catalog: { entries: [], hidden: [] } };
    const q = { robot: "matic", sensor: "sensor.room_tiles_matic", vacuum: "vacuum.matic", name: "Matic", queue: ["hall", "kitchen"], current: null, cleanable: ["kitchen", "hall"], cls: "returning", mode: "then", modes: ["vacuum", "mop", "then"], vacuumed: ["kitchen"], dock: true };
    const el = document.createElement("div");
    render(panel._renderQueueBar(q), el);
    const modes = [...el.querySelectorAll(".queue-mode .qmode")];
    expect(modes.map((b) => b.textContent!.trim())).toEqual(["Vacuum", "Mop", "Vacuum, then mop"]);
    expect(modes.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
    (modes[1] as HTMLElement).click();
    expect(calls).toEqual([{ robot: "matic", action: "mode", mode: "mop" }]);
    const chips = [...el.querySelectorAll(".queue-line .qchip")];
    expect(chips.map((c) => !!c.querySelector(".qmop"))).toEqual([false, true]);
    expect(el.querySelector(".queue-line .hint")!.textContent).toBe("Mopping starts at the dock");
    render(panel._renderQueueBar({ ...q, modes: [] }), el);
    expect(el.querySelector(".queue-mode")!.hasAttribute("hidden")).toBe(true);
  });
});
