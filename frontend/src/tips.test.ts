import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { placeBalloon, placeInView, resetTipStore, tips, type Tip } from "./tips";
import { ROLLER_TIPS, TIP_SCREENS, deep, screenTips } from "./tip-list";
import en from "../i18n/en.json";

const tip = (id: string, el: Element | null = document.body): Tip => ({ id, anchor: () => el });
const all = () => true;

describe("tips", () => {
  beforeEach(() => {
    localStorage.clear();
    resetTipStore();
  });
  afterEach(() => resetTipStore());

  it("shows the top screen's tips first, each once on this device", () => {
    tips().offer("tiles", [tip("tiles.a"), tip("tiles.b")]);
    tips().offer("menu", [tip("menu.a")]);
    expect(tips().next(all)?.tip.id).toBe("menu.a");
    tips().markSeen("menu.a");
    expect(tips().next(all)?.tip.id).toBe("tiles.a");
    tips().markSeen("tiles.a");
    // remembered: a new start (the same device) skips the seen ones
    resetTipStore();
    tips().offer("tiles", [tip("tiles.a"), tip("tiles.b")]);
    expect(tips().next(all)?.tip.id).toBe("tiles.b");
  });

  it("skips a tip whose anchor isn't on the screen - without using it up", () => {
    tips().offer("tiles", [tip("tiles.lights", null), tip("tiles.map")]);
    expect(tips().next(all)?.tip.id).toBe("tiles.map");
    expect(tips().seen("tiles.lights")).toBe(false);
    // covered (a dialog over it): not shown either
    expect(tips().next(() => false)).toBeUndefined();
  });

  it("a tip with a condition waits for it (landscape: held upright only)", () => {
    let upright = false;
    tips().offer("tiles", [{ ...tip("tiles.landscape"), when: () => upright }, tip("tiles.switch")]);
    expect(tips().next(all)?.tip.id).toBe("tiles.switch");
    upright = true;
    expect(tips().next(all)?.tip.id).toBe("tiles.landscape");
  });

  it("a closed screen's tips go with it", () => {
    tips().offer("tiles", [tip("tiles.a")]);
    tips().offer("menu", [tip("menu.a")]);
    tips().drop("menu");
    expect(tips().next(all)?.tip.id).toBe("tiles.a");
  });

  it("off: none; show again: all of them, on", () => {
    tips().offer("tiles", [tip("tiles.a")]);
    tips().on = false;
    expect(tips().next(all)).toBeUndefined();
    resetTipStore();
    expect(tips().on).toBe(false); // remembered
    tips().markSeen("tiles.a");
    tips().reset();
    expect(tips().on).toBe(true);
    expect(tips().anySeen).toBe(false);
    tips().offer("tiles", [tip("tiles.a")]);
    expect(tips().next(all)?.tip.id).toBe("tiles.a");
  });

  it("a broken saved list starts over", () => {
    localStorage.setItem("room-tiles:tips-seen", "{oops");
    expect(tips().anySeen).toBe(false);
  });

  it("every tip has its words", () => {
    const strings = (en as { strings: Record<string, string> }).strings;
    const screens = TIP_SCREENS;
    for (const s of screens)
      for (const tp of screenTips(s, document.body)) expect(strings[`tips.${tp.id}`], tp.id).toBeTruthy();
    for (const key of Object.values(ROLLER_TIPS)) expect(strings[`tips.${key}`], key).toBeTruthy();
  });

  it("the roller tip says what the roller sets on its tile", () => {
    const tile = (kind: string) => {
      const el = document.createElement("div");
      el.className = `tile kind-${kind} on`;
      const roller = document.createElement("rt-roller");
      el.append(roller);
      return roller;
    };
    const roller = screenTips("tiles", document.body).find((tp) => tp.id === "tiles.roller")!;
    expect(roller.text!(tile("dimmable_light"))).toBe("tiles.roller_light");
    expect(roller.text!(tile("climate"))).toBe("tiles.roller_heat");
    expect(roller.text!(tile("something_new"))).toBe("tiles.roller");
  });

  it("finds anchors inside shadow roots", () => {
    const host = document.createElement("div");
    const outer = host.attachShadow({ mode: "open" });
    const map = document.createElement("rt-map-x");
    outer.append(map);
    const inner = map.attachShadow({ mode: "open" });
    const zoom = document.createElement("div");
    zoom.className = "zoomwrap";
    inner.append(zoom);
    expect(deep(outer, "rt-map-x", ".zoomwrap")).toBe(zoom);
    expect(deep(outer, "rt-map-x", ".nope")).toBeNull();
  });
});

describe("where the balloon goes", () => {
  const a = { left: 100, top: 10, width: 40, height: 40 };

  it("under its anchor when there's room, the arrow at the anchor", () => {
    const p = placeBalloon(a, 300, 120, 1280, 800);
    expect(p.below).toBe(true);
    expect(p.top).toBe(62);
    expect(p.left + p.arrow).toBe(120);
  });

  it("above an anchor near the bottom", () => {
    const p = placeBalloon({ ...a, top: 740 }, 300, 120, 1280, 800);
    expect(p.below).toBe(false);
    expect(p.top).toBe(740 - 12 - 120);
  });

  it("a text field's help: over the field first, under it only when there's no room above", () => {
    const field = { left: 100, top: 400, width: 200, height: 40 };
    const up = placeBalloon(field, 300, 120, 1280, 800, 8, 12, true);
    expect(up.below).toBe(false);
    expect(up.top).toBe(400 - 12 - 120);
    const nearTop = placeBalloon({ ...field, top: 60 }, 300, 120, 1280, 800, 8, 12, true);
    expect(nearTop.below).toBe(true);
  });

  it("inside the window at the edges", () => {
    const p = placeBalloon({ left: 1250, top: 10, width: 30, height: 30 }, 300, 120, 1280, 800);
    expect(p.left).toBe(1280 - 8 - 300);
    expect(p.arrow).toBeLessThanOrEqual(300 - 16);
  });

  it("clear of a phone's notch and home bar (landscape iPhone)", () => {
    // 932 x 430, notch on the right (59), home bar at the bottom (21)
    const view = { left: 59, top: 0, width: 932 - 59 - 59, height: 430 - 21 };
    const p = placeInView({ left: 880, top: 380, width: 40, height: 40 }, 300, 160, view);
    expect(p.left + 300).toBeLessThanOrEqual(932 - 59 - 8);
    expect(p.top + 160).toBeLessThanOrEqual(430 - 21 - 8);
    expect(p.below).toBe(false);
    const q = placeInView({ left: 0, top: 10, width: 40, height: 40 }, 300, 160, view);
    expect(q.left).toBe(59 + 8);
  });
});
