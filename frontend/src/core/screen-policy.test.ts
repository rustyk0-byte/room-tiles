// MIRRORED: firmware/tests/screen_policy_test.cpp - the same days, played on
// the panels' rules there and on these here (core/screen-policy.ts); a day
// added or changed on one side goes to the other too.
//
// Each test plays a screen's day: time passes, someone touches it, the
// room's lights switch, the smart home goes and comes back, an update runs -
// and checks what the screen shows.
import { describe, expect, it } from "vitest";
import { ScreenPolicy, facts, type Screen } from "./screen-policy";

// A screen: the policy, the facts as the page would gather them, and the
// time. The idle time is "since the last use".
class Panel {
  p = new ScreenPolicy();
  f = facts({ now: 1000, sleepMs: 60 * 1000, board: true, clock: true });
  usedAt = 1000;
  awaySince = 0;

  step(): Screen {
    this.f.idleMs = this.f.now - this.usedAt;
    this.f.awayMs = this.f.away ? this.f.now - this.awaySince : 0;
    return this.p.step(this.f);
  }
  // time passes, a step a second (as the page would, only coarser)
  wait(ms: number): Screen {
    let s = this.step();
    for (let t = 0; t < ms; t += 1000) {
      this.f.now += ms - t < 1000 ? ms - t : 1000;
      s = this.step();
    }
    return s;
  }
  // a touch: the idle time starts again, and a dark screen only wakes
  touch(): boolean {
    this.usedAt = this.f.now;
    const woke = this.p.touched();
    this.step();
    return woke;
  }
  lights(l: "on" | "off" | "unknown"): void {
    this.f.room = l;
    this.step();
  }
  haGone(): void {
    this.f.away = true;
    this.f.board = false;
    this.awaySince = this.f.now;
    this.step();
  }
  haBack(): void {
    this.f.away = false;
    this.f.board = true;
    this.step();
  }
}

const check = (what: string, got: Screen, want: Screen): void => expect(got, what).toBe(want);
const checkTrue = (what: string, got: boolean): void => expect(got, what).toBe(true);
const SLEEP = 60 * 1000,
  MIN = 60 * 1000;

describe("screen policy", () => {
  // ---- the usual cycle ----------------------------------------------------
  it("used: lit until the sleep time, then the clock", () => {
    const t = new Panel();
    check("just used", t.step(), "lit");
    check("under the sleep time", t.wait(SLEEP - 2000), "lit");
    check("past it", t.wait(3000), "clock");
  });
  it("a touch on the clock: lit (the clock's own release takes it down)", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    checkTrue("not a wake", !t.touch());
    check("touched", t.step(), "lit");
  });
  it("screen off mode: dark when idle, a touch only wakes", () => {
    const t = new Panel();
    t.f.clock = false;
    check("idle", t.wait(SLEEP + 2000), "dark");
    checkTrue("the reason", t.p.why() === "idle");
    check("stays", t.wait(30 * MIN), "dark");
    checkTrue("the touch only wakes", t.touch());
    check("woken", t.step(), "lit");
    check("idle again", t.wait(SLEEP + 2000), "dark");
  });
  it("tiles mode: the tiles stay up dimmed when idle - dark only with the room's lights off", () => {
    const t = new Panel();
    t.f.clock = false;
    t.f.tiles = true;
    check("idle", t.wait(SLEEP + 2000), "dimmed");
    check("hours later", t.wait(120 * MIN), "dimmed");
    checkTrue("a touch isn't a wake", !t.touch());
    check("touched", t.step(), "lit");
    t.wait(SLEEP + 2000);
    t.lights("on");
    check("the lights on", t.step(), "dimmed");
    t.lights("off");
    check("the lights off: dark", t.step(), "dark");
    checkTrue("the room's", t.p.why() === "room");
    t.lights("on");
    check("they come on: the tiles again", t.step(), "dimmed");
  });
  it("sleep time never: always lit", () => {
    const t = new Panel();
    t.f.sleepMs = 0;
    check("hours later", t.wait(120 * MIN), "lit");
  });
  it("show now: idle at once - with the sleep time at never too - until used", () => {
    const t = new Panel();
    t.f.sleepMs = 0;
    t.wait(5000);
    t.touch(); // (the Show now tap)
    t.p.showNow();
    check("at once", t.wait(1000), "clock");
    check("stays", t.wait(10 * MIN), "clock");
    t.touch();
    check("used: lit", t.step(), "lit");
    check("never idle again by itself", t.wait(120 * MIN), "lit");
  });
  it("show now with the screen off set: dark, a touch only wakes", () => {
    const t = new Panel();
    t.f.clock = false;
    t.p.showNow();
    check("dark at once", t.wait(1000), "dark");
    checkTrue("a touch only wakes", t.touch());
    check("lit", t.step(), "lit");
  });
  it("show now with the room's lights off: what's chosen (a preview) - then their rule again", () => {
    const t = new Panel();
    t.lights("off");
    t.touch(); // (the Show now tap)
    t.p.showNow();
    check("the clock, not dark", t.wait(1000), "clock");
    t.touch();
    check("used: lit", t.step(), "lit");
    check("idle by itself: dark, the room's", t.wait(SLEEP + 2000), "dark");
    checkTrue("the room's", t.p.why() === "room");
  });
  it("show now with a tile animating: what's chosen (a preview) - then the tiles again", () => {
    const t = new Panel();
    t.f.animating = true;
    t.touch(); // (the Show now tap)
    t.p.showNow();
    check("the clock, not the tiles", t.wait(1000), "clock");
    t.touch();
    check("used: lit", t.step(), "lit");
    check("idle by itself: the tiles, dimmed", t.wait(SLEEP + 2000), "dimmed");
  });
  it("the When idle settings open: never idle by itself - Show now over them, a touch back to them", () => {
    const t = new Panel();
    t.f.held = true;
    check("held: lit", t.wait(SLEEP + 5000), "lit");
    t.touch(); // (the Show now tap)
    t.p.showNow();
    check("show now: the clock", t.wait(3000), "clock");
    t.usedAt = t.f.now; // (a touch on the clock: the idle time starts again, nothing more)
    check("touched: the settings again", t.step(), "lit");
    check("and they stay", t.wait(SLEEP + 5000), "lit");
    t.f.held = false;
    check("closed: idle as ever", t.wait(SLEEP + 2000), "clock");
  });
  it("sleep time never: dark by choice still stays dark until touched", () => {
    const t = new Panel();
    t.f.sleepMs = 0;
    t.p.switched(false);
    check("switched off", t.wait(5 * MIN), "dark");
    t.touch();
    check("touched", t.step(), "lit");
  });

  // ---- animations ---------------------------------------------------------
  it("an animation keeps the board up, dimmed - its end brings the clock", () => {
    const t = new Panel();
    t.f.animating = true;
    check("idle, animating", t.wait(SLEEP + 2000), "dimmed");
    t.f.animating = false;
    check("it stopped", t.wait(1000), "clock");
  });
  it("an animation starting on the clock: the board, dimmed", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.f.animating = true;
    check("animating", t.wait(1000), "dimmed");
  });
  it("an animation starting while dark doesn't wake it", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    t.f.animating = true;
    check("animating", t.wait(5000), "dark");
  });
  it("screen off mode with an animation: kept up dimmed while it runs", () => {
    const t = new Panel();
    t.f.clock = false;
    t.f.animating = true;
    check("animating", t.wait(SLEEP + 2000), "dimmed");
    t.f.animating = false;
    check("stopped", t.wait(1000), "dark");
  });

  // ---- the room's lights ----------------------------------------------------
  it("room lights off while idle: dark; on: the clock", () => {
    const t = new Panel();
    t.lights("on");
    check("idle, lights on", t.wait(SLEEP + 2000), "clock");
    t.lights("off");
    check("lights off", t.wait(1000), "dark");
    checkTrue("the reason", t.p.why() === "room");
    t.lights("on");
    check("lights on", t.wait(1000), "clock");
  });
  it("room lights off while in use: lit until idle, then dark", () => {
    const t = new Panel();
    t.lights("off");
    check("in use", t.wait(5000), "lit");
    check("idle", t.wait(SLEEP), "dark");
  });
  it("room lights on, screen off mode: stays dark", () => {
    const t = new Panel();
    t.f.clock = false;
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.lights("on");
    check("lights on", t.wait(1000), "dark");
  });
  it("room lights on with an animation: the board, dimmed", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.f.animating = true;
    t.lights("on");
    check("lights on", t.wait(1000), "dimmed");
  });
  it("after an update made while dark: lights on bring the clock (the 0.1.6 bug)", () => {
    const t = new Panel();
    t.f.board = false;  // (starting: the boot screen)
    t.p.startDark("room");
    t.usedAt = t.f.now;  // (LVGL's idle time starts at the boot)
    check("starting", t.step(), "dark");
    t.f.board = true;
    check("the board up", t.wait(3000), "dark");
    t.lights("off");  // (the states come in)
    check("lights known off", t.wait(20 * MIN), "dark");
    t.lights("on");
    check("lights on - before the sleep time would be up, too", t.step(), "clock");
  });
  it("after an update made while dark, lights on within the first seconds: still the clock", () => {
    const t = new Panel();
    t.p.startDark("idle");
    t.lights("off");
    t.wait(5000);
    t.lights("on");
    check("lights on", t.step(), "clock");
  });
  it("after an update made while dark, the lights already on: stays dark", () => {
    const t = new Panel();
    t.f.clock = false;
    t.p.startDark("idle");
    t.lights("on");
    check("lights on all along", t.wait(30 * MIN), "dark");
  });
  it("after an update made while dark: a touch, then the usual sleep time", () => {
    const t = new Panel();
    t.p.startDark("idle");
    t.wait(10 * MIN);
    t.touch();
    check("touched", t.step(), "lit");
    check("a moment later", t.wait(10 * 1000), "lit");
    check("after the sleep time", t.wait(SLEEP), "clock");
  });
  it("lights not known yet (a restart): not counted as off", () => {
    const t = new Panel();
    check("idle", t.wait(SLEEP + 2000), "clock");
  });
  it("lights unknown between off and on (unavailable): still came on", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.lights("unknown");
    check("unknown", t.wait(1000), "dark");
    t.lights("on");
    check("on", t.wait(1000), "clock");
  });
  it("lights on wake a screen dark for any reason (switched off in HA)", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.p.switched(false);
    t.lights("on");
    check("lights on", t.wait(1000), "clock");
  });
  it("lights on wake a screen dark because HA was gone", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.haGone();
    t.wait(20 * MIN);
    t.haBack();
    check("back, lights still off", t.wait(30 * 1000), "dark");
    t.lights("on");
    check("lights on", t.wait(1000), "clock");
  });

  // ---- Home Assistant gone ------------------------------------------------
  it("HA gone while on the clock: Connecting dimmed, then dark after 10 min", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.haGone();
    check("gone", t.step(), "dimmed");
    check("9 min", t.wait(9 * MIN), "dimmed");
    check("11 min", t.wait(2 * MIN), "dark");
    checkTrue("the reason", t.p.why() === "away");
  });
  it("an HA restart while on the clock: never dark", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.haGone();
    check("restarting", t.wait(90 * 1000), "dimmed");
    t.haBack();
    check("back", t.wait(1000), "clock");
  });
  it("HA back after it made the screen dark: the clock again", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.haGone();
    t.wait(30 * MIN);
    t.haBack();
    check("back", t.step(), "clock");
  });
  it("HA back after it made the screen dark: an animation arriving within 15 s", () => {
    const t = new Panel();
    t.f.clock = false;
    t.f.animating = true;
    t.wait(SLEEP + 2000);  // (the board kept up, dimmed)
    t.haGone();
    t.f.animating = false;
    t.wait(30 * MIN);
    t.haBack();
    check("back, no states yet", t.wait(5000), "dark");
    t.f.animating = true;
    check("the states in", t.wait(1000), "dimmed");
  });
  it("HA back after it made the screen dark, nothing to show: stays dark", () => {
    const t = new Panel();
    t.f.animating = true;
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    t.haGone();
    t.f.animating = false;
    t.wait(30 * MIN);
    t.haBack();
    check("back", t.wait(20 * 1000), "dark");
    t.f.animating = true;
    check("an animation after the window", t.wait(1000), "dark");
  });
  it("HA gone while dark by choice (screen off): stays dark, back too", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    t.haGone();
    check("gone", t.wait(1000), "dark");
    t.haBack();
    check("back", t.wait(1000), "dark");
  });
  it("HA gone while the room is dark: stays dark (not Connecting)", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.haGone();
    check("gone", t.wait(1000), "dark");
  });
  it("HA gone while in use: lit, then Connecting dimmed once idle", () => {
    const t = new Panel();
    t.haGone();
    check("gone", t.wait(5000), "lit");
    check("idle", t.wait(SLEEP), "dimmed");
  });
  it("a touch while HA is gone (dark): lit for the sleep time, not 10 min", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.haGone();
    t.wait(20 * MIN);
    t.touch();
    check("touched", t.step(), "lit");
    check("after the sleep time", t.wait(SLEEP + 2000), "dark");
  });
  it("HA back while in use: lit (its return isn't a touch, nor a reason to dim)", () => {
    const t = new Panel();
    t.haGone();
    t.wait(5000);
    t.haBack();
    check("back", t.step(), "lit");
  });
  it("the boot screen while setting up / downloading: lit", () => {
    const t = new Panel();
    t.f.board = false;
    check("long untouched", t.wait(30 * MIN), "lit");
  });

  // ---- updates ------------------------------------------------------------
  it("an update while lit: lit until it's done", () => {
    const t = new Panel();
    t.p.updating(true, true);
    check("writing", t.wait(10 * MIN), "lit");
    t.p.updating(false, false);
    check("done (failed)", t.wait(1000), "clock");
  });
  it("an update while on the clock: lit for its progress", () => {
    const t = new Panel();
    t.wait(SLEEP + 2000);
    t.p.updating(true, true);
    check("writing", t.step(), "lit");
  });
  it("an update made while dark (automatic): stays dark", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    t.p.updating(true, false);
    check("writing", t.wait(2 * MIN), "dark");
    checkTrue("its reason kept", t.p.why() === "idle");
  });
  it("an update that wakes a dark screen: lit, then idle as usual after a failure", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    t.p.updating(true, true);
    check("writing", t.step(), "lit");
    t.p.updating(false, false);
    check("done, still idle", t.wait(1000), "dark");
  });
  it("the room's lights during a quiet update: it stays dark until done", () => {
    const t = new Panel();
    t.lights("off");
    t.wait(SLEEP + 2000);
    t.p.updating(true, false);
    t.lights("on");
    check("writing", t.wait(1000), "dark");
  });

  // ---- the backlight switched in HA -----------------------------------------
  it("switched off in HA: dark until touched", () => {
    const t = new Panel();
    t.p.switched(false);
    check("off", t.wait(5 * MIN), "dark");
    checkTrue("the reason", t.p.why() === "choice");
    checkTrue("a touch only wakes", t.touch());
    check("touched", t.step(), "lit");
  });
  it("switched off, then on in HA: lit", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);  // (dark: screen off mode)
    t.p.switched(true);
    t.usedAt = t.f.now;  // (the panel counts it as use)
    check("on", t.step(), "lit");
    check("a moment later - not dark again at once", t.wait(5000), "lit");
  });
  it("the panel's own switching is never a choice", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);  // (dark: idle)
    t.p.switched(false);   // (its own light turned off: the callback)
    checkTrue("still idle's", t.p.why() === "idle");
    t.touch();
    t.p.switched(true);  // (its own light turned on)
    check("lit", t.step(), "lit");
  });

  // ---- the knob (the round panel) -------------------------------------------
  it("the knob: wakes a dark screen, turns nothing", () => {
    const t = new Panel();
    t.f.clock = false;
    t.wait(SLEEP + 2000);
    checkTrue("only wakes", t.touch());
    checkTrue("then turns", !t.touch());
    check("lit", t.step(), "lit");
  });
});
