// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RtMusic, musicView, scrollPlan, SCROLL_GAP, SCROLL_HOLD_S, SCROLL_SPEED } from "./music";
import type { HassEntity, HomeAssistant } from "./types";

const ALL = 1 | 4 | 16 | 32 | 4096 | 16384;
const player = (state: string, attributes: Record<string, unknown> = {}): HassEntity =>
  ({ entity_id: "media_player.a", state, attributes: { supported_features: ALL, ...attributes } }) as unknown as HassEntity;
const song = { media_title: "Slow Tide", media_artist: "Harbor Lights", volume_level: 0.354 };

describe("what a music tile shows", () => {
  it("playing: the song, pause, skip and the volume", () => {
    expect(musicView(player("playing", song))).toEqual({
      playing: true,
      title: "Slow Tide",
      artist: "Harbor Lights",
      button: "pause",
      canPress: true,
      canNext: true,
      canPrevious: true,
      volume: 35,
      canVolume: true,
    });
    expect(musicView(player("buffering", song)).playing).toBe(true);
  });

  it("paused: the song stays, play", () => {
    expect(musicView(player("paused", song))).toMatchObject({ playing: false, title: "Slow Tide", button: "play", canPress: true, canNext: true });
  });

  it("idle, off or gone: nothing playing, whatever it last played", () => {
    for (const s of ["idle", "off", "standby", "on", "unavailable"]) {
      expect(musicView(player(s, song))).toMatchObject({ playing: false, title: "", artist: "", canNext: false, canPrevious: false });
    }
    expect(musicView(undefined)).toMatchObject({ playing: false, title: "", canPress: false, canVolume: false, volume: undefined });
  });

  it("a station or a show when there's no song or artist; never the same line twice", () => {
    expect(musicView(player("playing", { media_channel: "Jazz FM" }))).toMatchObject({ title: "Jazz FM", artist: "" });
    expect(musicView(player("playing", { media_title: "Part 2", media_series_title: "The Show" }))).toMatchObject({ title: "Part 2", artist: "The Show" });
    expect(musicView(player("playing", { media_title: " ", media_artist: "" }))).toMatchObject({ title: "Playing", artist: "" });
  });

  it("only what the player can: stop for a live stream, no button it doesn't have", () => {
    expect(musicView(player("playing", { supported_features: 4096 }))).toMatchObject({ button: "stop", canPress: true, canNext: false });
    expect(musicView(player("playing", { supported_features: 0, volume_level: 0.5 }))).toMatchObject({ button: "pause", canPress: false, canVolume: false, volume: 50 });
    expect(musicView(player("playing", { volume_level: null }))).toMatchObject({ volume: undefined, canVolume: false });
  });

  it("the user's press until Home Assistant has it", () => {
    expect(musicView(player("playing", song), false)).toMatchObject({ button: "play", title: "Slow Tide" });
    expect(musicView(player("idle", {}), true)).toMatchObject({ button: "pause", title: "Playing" });
  });
});

describe("scrolling text", () => {
  it("still when both lines fit", () => {
    expect(scrollPlan([174, 20], 174)).toBeUndefined();
    expect(scrollPlan([], 174)).toBeUndefined();
  });

  it("only the line that doesn't fit; the round is the longest's", () => {
    const end = (w: number) => SCROLL_HOLD_S + (w + SCROLL_GAP) / SCROLL_SPEED;
    expect(scrollPlan([300, 90], 174)).toEqual({ round: end(300), lines: [{ distance: 300 + SCROLL_GAP, end: end(300) }, undefined] });
    const both = scrollPlan([300, 400], 174)!;
    expect(both.round).toBe(end(400));
    expect(both.lines.map((l) => l!.end)).toEqual([end(300), end(400)]);
  });
});

describe("the dialog's volume", () => {
  const calls: unknown[][] = [];
  const hassAt = (volume_level: number) =>
    ({ states: { "media_player.a": player("playing", { ...song, volume_level }) }, callService: (...a: unknown[]) => calls.push(a) }) as unknown as HomeAssistant;
  let el: RtMusic;
  const slide = async (v: number, done = false) => {
    const input = el.renderRoot.querySelector("input")!;
    input.value = String(v);
    input.dispatchEvent(new Event(done ? "change" : "input"));
    await el.updateComplete;
  };
  const sent = () => calls.map((c) => (c[2] as { volume_level: number }).volume_level);
  const shown = () => el.renderRoot.querySelector(".val")!.textContent;

  beforeEach(async () => {
    vi.useFakeTimers();
    calls.length = 0;
    el = document.createElement("rt-music") as RtMusic;
    Object.assign(el, { hass: hassAt(0.3), entity: "media_player.a", name: "Kitchen", playing: true });
    document.body.append(el);
    await el.updateComplete;
  });
  afterEach(() => {
    el.remove();
    vi.useRealTimers();
  });

  it("sent now and then while sliding, the last value when let go", async () => {
    await slide(31);
    vi.advanceTimersByTime(1);
    for (const v of [32, 33, 34]) {
      await slide(v);
      vi.advanceTimersByTime(50);
    }
    expect(sent()).toEqual([0.31]);
    vi.advanceTimersByTime(500);
    expect(sent()).toEqual([0.31, 0.34]);
    await slide(40, true);
    expect(sent()).toEqual([0.31, 0.34, 0.4]);
    vi.advanceTimersByTime(5000);
    expect(calls).toHaveLength(3);
  });

  it("the user's value stays until Home Assistant has it, then Home Assistant's", async () => {
    await slide(60, true);
    el.hass = hassAt(0.3); // (an older report on its way)
    await el.updateComplete;
    expect(shown()).toBe("60%");
    el.hass = hassAt(0.6);
    await el.updateComplete;
    el.hass = hassAt(0.2);
    await el.updateComplete;
    expect(shown()).toBe("20%");
  });

  it("not taken by the player: back to its own after a few seconds", async () => {
    await slide(60, true);
    vi.advanceTimersByTime(4100);
    await el.updateComplete;
    expect(shown()).toBe("30%");
  });

  it("closed in mid-slide: the last value still goes", async () => {
    await slide(31);
    vi.advanceTimersByTime(1);
    await slide(45);
    el.remove();
    expect(sent()).toEqual([0.31, 0.45]);
  });
});
