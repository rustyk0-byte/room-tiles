import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaults } from "./idle-settings";
import "./idle";
import type { RtIdle } from "./idle";

// The When idle settings open (hold): the screen never goes idle under them -
// only Show now shows the idle screen.
// MIRRORED: firmware board.h holds_idle (room_tiles.cpp: idle time 0 while it holds).
describe("rt-idle while the idle settings are open", () => {
  let el: RtIdle;
  const screen = () => (el as unknown as { _screen: string })._screen;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "performance"] });
    el = document.createElement("rt-idle") as RtIdle;
    el.settings = { ...defaults(), sleepS: 10, mode: "digital" };
    document.body.append(el);
  });
  afterEach(() => {
    el.remove();
    vi.useRealTimers();
  });

  it("goes idle after the sleep time when nothing holds it", () => {
    vi.advanceTimersByTime(12_000);
    expect(screen()).toBe("clock");
  });

  it("stays lit past the sleep time while held", () => {
    el.hold = true;
    vi.advanceTimersByTime(60_000);
    expect(screen()).toBe("lit");
  });

  it("Show now still shows it while held, and a touch brings the settings back", () => {
    el.hold = true;
    el.showNow();
    expect(screen()).toBe("clock");
    vi.advanceTimersByTime(30_000);
    expect(screen()).toBe("clock"); // (until used)
    window.dispatchEvent(new Event("pointerdown"));
    window.dispatchEvent(new Event("pointerup"));
    vi.advanceTimersByTime(60_000);
    expect(screen()).toBe("lit");
  });

  it("counts from the dialog's close once it lets go", () => {
    el.hold = true;
    vi.advanceTimersByTime(60_000);
    el.hold = false;
    window.dispatchEvent(new Event("pointerdown")); // (Done)
    vi.advanceTimersByTime(5_000);
    expect(screen()).toBe("lit");
    vi.advanceTimersByTime(7_000);
    expect(screen()).toBe("clock");
  });
});
