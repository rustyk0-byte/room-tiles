// Robot vacuums in a Google home (google-vacuum.ts): the vacuum's HA state from
// Matter's RVC traits, its rooms matched to the home's, found vacuums, the
// robot sensors and the room queue - on two devices at once.
import { describe, expect, it } from "vitest";
import { fakeGoogle, stateOf, type GoogleCommand, type GoogleDevice, type GoogleVacuum } from "./google-home";
import { CATCH_UP_MS, SETTLE_MS, VacuumRunner, foundRobots, keptQueue, robotStates, vacuumAreaIds, vacuumAreas, vacuumError, vacuumState } from "./google-vacuum";
import type { HomeAssistant, RobotProfile } from "../types";
import { homeVacuums } from "./google-doc";

const KITCHEN = 2791336106;
const BEDROOM = 286192841;
const HALLWAY = 2366188099;
const BAR = 1472772133;

/** The Matic as Google reports it (2026-12-11, trimmed to four rooms). */
const matic = (): GoogleVacuum => ({
  state: 66,
  error: 0,
  accepts: [0, 3, 128],
  run: 0,
  runModes: [
    { mode: 0, label: "Idle", tags: [16384] },
    { mode: 1, label: "Cleaning", tags: [16385] },
    { mode: 2, label: "Mapping", tags: [16386] },
  ],
  clean: 7,
  cleanModes: ["Quick Vacuum", "Vacuum", "Deep Vacuum", "Quick Mop", "Mop", "Deep Mop", "Quick Vacuum+Mop", "Vacuum+Mop", "Deep Vacuum+Mop"].map((label, mode) => ({ mode, label, tags: [] })),
  areas: [
    { id: BEDROOM, name: "Bedroom", map: 3678563071 },
    { id: HALLWAY, name: "Hallway", map: 3678563071 },
    { id: KITCHEN, name: "Kitchen", map: 3678563071 },
    { id: BAR, name: "Bar", map: 3678563071 },
  ],
  maps: [{ id: 3678563071, name: "Floor 3" }],
  selected: [BEDROOM],
});

const ROOMS = [
  { id: "kitchen", name: "Kitchen" },
  { id: "bedroom", name: " bedroom " },
  { id: "hall", name: "Hall" },
];

describe("the vacuum's state (as HA's matter integration)", () => {
  it("reads Matter's operational state and run mode", () => {
    const v = matic();
    expect(vacuumState(v)).toBe("docked");
    expect(vacuumState({ ...v, state: 65 })).toBe("docked");
    expect(vacuumState({ ...v, state: 64 })).toBe("returning");
    expect(vacuumState({ ...v, state: 1, run: 1 })).toBe("cleaning");
    expect(vacuumState({ ...v, state: 1, run: 0 })).toBe("idle");
    expect(vacuumState({ ...v, state: 2 })).toBe("paused");
    expect(vacuumState({ ...v, state: 3 })).toBe("error");
    expect(vacuumState({ ...v, state: 0 })).toBe("idle");
    expect(vacuumState({})).toBe("unknown");
  });

  it("names Matter's errors as HA does", () => {
    expect(vacuumError(0)).toBe("no_error");
    expect(vacuumError(67)).toBe("dust_bin_full");
    expect(vacuumError(65)).toBe("stuck");
    expect(vacuumError(200)).toBe("error_200");
    expect(vacuumError(undefined)).toBe("no_error");
  });

  it("is HA's vacuum entity, with clean_area when it has rooms", () => {
    const d: GoogleDevice = { id: "m", name: "Matic", type: "RoboticVacuumCleaner", traits: { vacuum: { ...matic(), battery: 80, error: 67 } } };
    const st = stateOf(d, "vacuum.matic", false);
    expect(st.state).toBe("docked");
    expect(st.attributes.battery_level).toBe(80);
    expect(st.attributes.error).toBe("dust_bin_full");
    expect(Number(st.attributes.supported_features) & 16384).toBe(16384);
  });
});

/** A vacuum area drawn on the map (every vacuum's, its own id, any name). */
const BAR_AREA = "vacuum.*#bar1";
const DRAWN = [{ id: BAR_AREA, name: "The Bar" }];

describe("its rooms -> the home's rooms and its vacuum areas", () => {
  it("matches rooms by name; the rest: None, the dot until picked", () => {
    const a = vacuumAreas("vacuum.matic", "Matic", matic(), undefined, ROOMS, new Set(["bedroom", "kitchen"]));
    expect(a.areas).toEqual(["bedroom", "kitchen"]);
    expect(a.unmapped).toBe(true);
    expect(a.rooms!.map((r) => [r.name, r.to, r.auto, r.placed])).toEqual([
      ["Bedroom", "bedroom", true, true],
      ["Hallway", "none", true, false],
      ["Kitchen", "kitchen", true, true],
      ["Bar", "none", true, false],
    ]);
    // None picked on purpose: no dot
    const b = vacuumAreas("vacuum.matic", "Matic", matic(), { rooms: { [HALLWAY]: "none", [BAR]: "none" } }, ROOMS, new Set(["bedroom", "kitchen"]));
    expect(b.unmapped).toBe(false);
  });

  it("a vacuum area on the map is a choice like a room - several of its rooms can be one", () => {
    const placed = new Set(["bedroom", "kitchen", "hall", BAR_AREA]);
    const a = vacuumAreas("vacuum.matic", "Matic", matic(), { rooms: { [BAR]: BAR_AREA, [HALLWAY]: BAR_AREA } }, ROOMS, placed, DRAWN);
    expect(a.zones).toEqual(DRAWN);
    expect(a.areas).toEqual(["bedroom", BAR_AREA, "kitchen"]);
    expect(a.unmapped).toBe(false);
    expect(vacuumAreaIds("vacuum.matic", a, BAR_AREA).sort()).toEqual([BAR, HALLWAY].sort());
    expect(vacuumAreaIds("vacuum.matic", a, "kitchen")).toEqual([KITCHEN]);
  });

  it("drawn but not picked: listed, cleans nothing; picked then removed from the map: back to the dot", () => {
    const placed = new Set(["bedroom", "kitchen", BAR_AREA]);
    const a = vacuumAreas("vacuum.matic", "Matic", matic(), undefined, ROOMS, placed, DRAWN);
    expect(a.zones).toEqual(DRAWN);
    expect(a.areas).not.toContain(BAR_AREA);
    const gone = vacuumAreas("vacuum.matic", "Matic", matic(), { rooms: { [BAR]: BAR_AREA } }, ROOMS, new Set(["bedroom", "kitchen"]), []);
    expect(gone.rooms!.find((r) => r.name === "Bar")).toMatchObject({ to: "none", auto: true });
    expect(gone.unmapped).toBe(true);
  });

  it("takes the user's choices; a room picked that's gone: by name again", () => {
    const v = matic();
    v.areas!.push({ id: 99, name: "Pantry" });
    const a = vacuumAreas("vacuum.matic", "Matic", v, { rooms: { [HALLWAY]: "hall", [BAR]: "none", [BEDROOM]: "gone_room", [KITCHEN]: "none" } }, ROOMS, new Set(["bedroom", "hall"]));
    expect(a.rooms!.map((r) => [r.name, r.to, r.auto])).toEqual([
      ["Bedroom", "bedroom", true],
      ["Hallway", "hall", false],
      ["Kitchen", "none", false],
      ["Bar", "none", false],
      ["Pantry", "none", true],
    ]);
    expect(a.unmapped).toBe(true); // (Pantry)
  });

  it("apostrophes, case, spacing and punctuation don't count", () => {
    const v = matic();
    v.areas = [{ id: 1, name: "Alan's Office" }, { id: 2, name: "Rusty’s  office" }, { id: 3, name: "Living-Room" }];
    const rooms = [{ id: "alan", name: "Alan’s Office" }, { id: "rusty", name: "Rusty's Office" }, { id: "living", name: "living room" }];
    expect(vacuumAreas("vacuum.matic", "Matic", v, undefined, rooms).rooms!.map((r) => r.to)).toEqual(["alan", "rusty", "living"]);
  });

  it("two rooms with one name: not matched by name", () => {
    const a = vacuumAreas("vacuum.matic", "Matic", matic(), undefined, [...ROOMS, { id: "kitchen2", name: "kitchen" }]);
    expect(a.rooms!.find((r) => r.name === "Kitchen")!.to).toBe("none");
  });

  it("homeVacuums: the vacuum areas drawn for this vacuum are its choices; rooms on the maps count", () => {
    const hass = { states: { "vacuum.matic": { entity_id: "vacuum.matic", state: "docked", attributes: { friendly_name: "Matic" } } }, areas: Object.fromEntries(ROOMS.map((r) => [r.id, { area_id: r.id, name: r.name }])) } as unknown as HomeAssistant;
    const raw = () => ({ traits: { vacuum: matic() } }) as unknown as GoogleDevice;
    const maps = [
      { id: "m", zones: [{ area: "bedroom", vacuum: null, name: "Bedroom" }, { area: "kitchen", vacuum: null, name: "Kitchen" }, { area: BAR_AREA, vacuum: "vacuum.*", name: "The Bar" }] },
      { id: "n", zones: [{ area: "vacuum.other#x", vacuum: "vacuum.other", name: "Not ours" }, { area: "hall", vacuum: "vacuum.matic", name: "Hall corner" }] },
    ];
    const v = homeVacuums({ robots: [{ id: "matic", vacuum: "vacuum.matic", rooms: { [BAR]: BAR_AREA } }], maps } as never, hass, raw)["vacuum.matic"];
    expect(v.zones).toEqual([{ id: BAR_AREA, name: "The Bar" }]); // (a vacuum area with a room is that room's)
    expect(v.rooms!.map((r) => [r.name, r.to, r.placed])).toEqual([
      ["Bedroom", "bedroom", true],
      ["Hallway", "none", false],
      ["Kitchen", "kitchen", true],
      ["Bar", BAR_AREA, true],
    ]);
  });

  it("maps cleared and drawn again: the dot says what's missing until it's all back", () => {
    const profile = { rooms: { [HALLWAY]: "hall", [BAR]: BAR_AREA } };
    const all = new Set(["bedroom", "hall", "kitchen", BAR_AREA]);
    expect(vacuumAreas("vacuum.matic", "Matic", matic(), profile, ROOMS, all, DRAWN).unmapped).toBe(false);
    // cleared: the rooms' choices are kept, missing; the vacuum area is gone with its map - the Bar waits
    const cleared = vacuumAreas("vacuum.matic", "Matic", matic(), profile, ROOMS, new Set(), []);
    expect(cleared.unmapped).toBe(true);
    expect(cleared.rooms!.map((r) => [r.name, r.to, r.placed])).toEqual([
      ["Bedroom", "bedroom", false],
      ["Hallway", "hall", false],
      ["Kitchen", "kitchen", false],
      ["Bar", "none", false],
    ]);
    // rooms drawn again and a new vacuum area picked for the Bar: all back
    const NEW = "vacuum.*#bar2";
    const back = vacuumAreas("vacuum.matic", "Matic", matic(), { rooms: { ...profile.rooms, [BAR]: NEW } }, ROOMS, new Set(["bedroom", "hall", "kitchen", NEW]), [{ id: NEW, name: "Bar" }]);
    expect(back.unmapped).toBe(false);
    expect(vacuumAreaIds("vacuum.matic", back, NEW)).toEqual([BAR]);
  });
});

describe("found vacuums", () => {
  it("offers every vacuum not set up, ignored ones apart", () => {
    const hass = {
      states: {
        "vacuum.matic": { entity_id: "vacuum.matic", state: "docked", attributes: { friendly_name: "Matic", supported_features: 16384 | 4096 } },
        "vacuum.other": { entity_id: "vacuum.other", state: "docked", attributes: { friendly_name: "Matic", supported_features: 4096 } },
        "vacuum.old": { entity_id: "vacuum.old", state: "docked", attributes: { friendly_name: "Old" } },
        "light.x": { entity_id: "light.x", state: "on", attributes: {} },
      },
    } as unknown as HomeAssistant;
    const got = foundRobots({ robots: [{ id: "matic", name: "Matic", vacuum: "vacuum.set_up", error: null, preset: "matter" }], ignored: ["vacuum.old"] }, hass);
    expect(got.offered.map((f) => [f.id, f.vacuum, f.clean_area])).toEqual([
      ["matic_2", "vacuum.matic", true],
      ["matic_3", "vacuum.other", false],
    ]);
    expect(got.ignored.map((f) => f.vacuum)).toEqual(["vacuum.old"]);
  });
});

// ---- the room queue on two devices ------------------------------------------------------

/** A home with the Matic, and devices that share the house's queues (the
 *  newest copy first, as LocalHouse.update does). */
function home() {
  const fake = fakeGoogle({ structure: { id: "s", name: "Home" }, rooms: [], devices: [{ id: "m", name: "Matic", type: "RoboticVacuumCleaner", manufacturer: "Matic Robots", traits: { vacuum: matic() } }] });
  let shared: Record<string, unknown> = {};
  let clock = 1_000_000;
  const sent: GoogleCommand[] = [];
  const timers: (() => void)[] = [];
  /** the commands the vacuum refuses now */
  let refuse: (cmd: GoogleCommand) => boolean = () => false;
  const robot: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: null, preset: "matter", rooms: { [HALLWAY]: "hall", [BAR]: BAR_AREA } };
  const device = (): GoogleDevice => fake.devices.get("m")!;
  const runner = () =>
    new VacuumRunner({
      robots: () => [robot],
      vacuums: () => ({ "vacuum.matic": vacuumAreas("vacuum.matic", "Matic", device().traits.vacuum!, robot, ROOMS, new Set(), DRAWN) }),
      device: () => device(),
      state: () => stateOf(device(), "vacuum.matic", false),
      queues: () => shared,
      async update(fn) {
        const q = structuredClone(shared);
        if (!fn(q)) return false;
        shared = q;
        return true;
      },
      command: async (id, cmd) => {
        sent.push(cmd);
        if (refuse(cmd)) throw new Error("Command errors encountered");
        await fake.command(id, cmd);
      },
      now: () => clock,
      later: (fn) => void timers.push(fn),
    });
  const a = runner();
  const b = runner();
  fake.onChange((d) => {
    a.onDevice(d);
    b.onDevice(d);
  });
  // (each device has seen the vacuum once)
  a.onDevice(device());
  b.onDevice(device());
  /** the vacuum by itself (its own state change) */
  const vacuum = async (state: number) => {
    device().traits.vacuum!.state = state;
    await fake.command("m", { trait: "vacuum", action: "areas", areas: device().traits.vacuum!.selected ?? [] });
    await new Promise((r) => setTimeout(r, 0));
  };
  /** someone else's command (Google Home's own app) */
  const other = async (cmd: GoogleCommand) => {
    await fake.command("m", cmd);
    await new Promise((r) => setTimeout(r, 0));
  };
  /** a device opening now (it hasn't seen the vacuum yet) */
  const open = async () => {
    const c = runner();
    c.onDevice(device());
    await new Promise((r) => setTimeout(r, 0));
    return c;
  };
  /** the vacuum's state changed unseen (no device watching) */
  const quietly = (state: number) => {
    device().traits.vacuum!.state = state;
  };
  /** the timers due now (the minute after a room went out) */
  const due = async () => {
    for (const fn of timers.splice(0)) fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { a, b, sent, vacuum, other, open, quietly, due, refuse: (fn: (cmd: GoogleCommand) => boolean) => (refuse = fn), device, queue: () => keptQueue(shared.matic), tick: (ms: number) => (clock += ms) };
}

describe("the room queue (one room at a time, any device moves it on)", () => {
  it("sends a room, then the next when the vacuum heads home - once, not once per device", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    expect(h.queue().current).toBe("kitchen");
    // (its clean mode is Vacuum+Mop already: rooms, then cleaning)
    expect(h.sent).toEqual([
      { trait: "vacuum", action: "areas", areas: [KITCHEN] },
      { trait: "vacuum", action: "run", mode: 1 },
    ]);
    await h.b.action({ robot: "matic", action: "add", area: "hall" });
    expect(h.queue().queue).toEqual(["hall"]);
    h.sent.length = 0;
    await h.vacuum(1); // cleaning (already)
    h.tick(SETTLE_MS + 1000);
    await h.vacuum(64); // the kitchen done: heading home
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
    // (the vacuum going back to cleaning, and heading home again just after: the room before, seen late)
    h.sent.length = 0;
    await h.vacuum(1);
    await h.vacuum(64);
    expect(h.queue().current).toBe("hall");
    // the hall done: nothing waits - the queue is done
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    await h.vacuum(64);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.queue()).toMatchObject({ current: null, queue: [] });
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([]);
  });

  it("times each room, pauses left out; a room that ended unseen isn't timed (MIRRORED: test_robot_ha.py the queue times its rooms)", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(300_000);
    await h.vacuum(2); // paused 5 min
    h.tick(300_000);
    await h.b.action({ robot: "matic", action: "start" }); // (resume)
    await h.vacuum(1);
    h.tick(300_000);
    await h.vacuum(64); // the kitchen done: 10 min of cleaning
    await new Promise((r) => setTimeout(r, 0));
    expect(h.queue().current).toBe("hall");
    expect(h.queue().times.times).toEqual({ "kitchen|both": [600] });
    expect(h.queue().times.run).toMatchObject({ area: "hall", spoiled: false });
    // the hall ends while no device watches: not timed
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    h.quietly(66); // docked
    await h.open();
    expect(h.queue().current).toBe(null);
    expect(h.queue().times.times).toEqual({ "kitchen|both": [600] });
  });

  it("a vacuum area sends the vacuum's rooms matched to it", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: BAR_AREA, start: true });
    expect(h.sent[0]).toEqual({ trait: "vacuum", action: "areas", areas: [BAR] });
  });

  it("lets go when something else picks the vacuum's rooms", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(30_000);
    // (Google Home's own app sends it to the bedroom)
    await h.other({ trait: "vacuum", action: "areas", areas: [BEDROOM] });
    expect(h.queue()).toMatchObject({ current: null, queue: [], taken_over: true });
  });

  it("its own rooms picked again just after our command: ours, not a takeover", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.other({ trait: "vacuum", action: "areas", areas: [BEDROOM] });
    expect(h.queue().current).toBe("kitchen");
  });

  it("skip sends it home; heading home moves on at once", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1);
    h.sent.length = 0;
    await h.b.action({ robot: "matic", action: "skip" });
    expect(h.sent).toEqual([{ trait: "vacuum", action: "home" }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
  });

  it("a room that ended while no device watched: the next one goes out when a device opens", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(30 * 60_000);
    h.quietly(66); // (the kitchen done, back on its dock - seen by no one)
    h.sent.length = 0;
    await h.open();
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
  });

  it("ended unseen more than 2 hours after it went out: the queue is cleared, nothing sent", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(CATCH_UP_MS + 60_000);
    h.quietly(66);
    h.sent.length = 0;
    await h.open();
    expect(h.queue()).toMatchObject({ current: null, queue: [], taken_over: false });
    expect(h.sent).toEqual([]);
  });

  it("still cleaning more than 2 hours on: nothing changes", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(CATCH_UP_MS + 60_000);
    await h.open();
    expect(h.queue()).toMatchObject({ current: "kitchen", queue: ["hall"] });
  });

  it("the last room ended unseen: the queue is done; still cleaning: nothing changes", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.vacuum(1);
    h.tick(30 * 60_000);
    h.sent.length = 0;
    await h.open();
    expect(h.queue()).toMatchObject({ current: "kitchen" });
    h.quietly(66);
    await h.open();
    expect(h.queue()).toMatchObject({ current: null, queue: [], taken_over: false });
    expect(h.sent).toEqual([]);
  });

  it("stopped in its own app while no device watched (the Matic idle): the queue lets go", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(30 * 60_000);
    h.quietly(0);
    h.sent.length = 0;
    await h.open();
    expect(h.queue()).toMatchObject({ current: null, queue: [], taken_over: true });
    expect(h.sent).toEqual([]);
  });

  it("stopped in the room's first minute: seen once the minute is over", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(20_000);
    await h.vacuum(0); // (stopped in its own app: inside the minute, not counted yet)
    expect(h.queue().current).toBe("kitchen");
    h.tick(SETTLE_MS);
    await h.due();
    expect(h.queue()).toMatchObject({ current: null, queue: [], taken_over: true });
  });

  it("still cleaning once the minute is over: the timer changes nothing", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    h.sent.length = 0;
    await h.due();
    expect(h.queue()).toMatchObject({ current: "kitchen", queue: ["hall"] });
    expect(h.sent).toEqual([]);
  });

  it("the clean mode is set as a job starts, never between rooms", async () => {
    const h = home();
    h.device().traits.vacuum!.clean = 4; // (Mop at the dock)
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    expect(h.sent.slice(0, 2)).toEqual([
      { trait: "vacuum", action: "clean", mode: 7 },
      { trait: "vacuum", action: "areas", areas: [KITCHEN] },
    ]);
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    h.device().traits.vacuum!.clean = 4; // (it switched to Mop by itself, mid-job)
    h.sent.length = 0;
    await h.vacuum(64);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action !== "run")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
  });

  it("vacuum, then mop: every room vacuumed, then mopped - the mode changed only at the dock (MIRRORED: test_robot_ha.py two passes)", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "mode", mode: "then" });
    expect(h.queue()).toMatchObject({ mode: "then", two_pass: true });
    await h.a.action({ robot: "matic", action: "add", area: "kitchen" });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.a.action({ robot: "matic", action: "start" });
    expect(h.sent.slice(0, 2)).toEqual([
      { trait: "vacuum", action: "clean", mode: 1 },
      { trait: "vacuum", action: "areas", areas: [KITCHEN] },
    ]);
    expect(h.queue()).toMatchObject({ current: "kitchen", queue: ["hall", "kitchen"], vacuumed: ["kitchen"] });
    const roomDone = async () => {
      await h.vacuum(1);
      h.tick(SETTLE_MS + 1000);
      h.sent.length = 0;
      await h.vacuum(64);
      await new Promise((r) => setTimeout(r, 0));
    };
    await roomDone(); // kitchen vacuumed: hall's vacuum pass, no mode change
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action !== "run")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
    await roomDone(); // hall vacuumed: the mop passes wait for the dock
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action !== "run")).toEqual([]);
    expect(h.queue()).toMatchObject({ waiting: true, queue: ["kitchen", "hall"] });
    h.tick(SETTLE_MS + 1000);
    await h.vacuum(66);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action !== "run")).toEqual([
      { trait: "vacuum", action: "clean", mode: 4 },
      { trait: "vacuum", action: "areas", areas: [KITCHEN] },
    ]);
    expect(h.queue()).toMatchObject({ current: "kitchen", current_mode: "mop", queue: ["hall"], waiting: false });
  });

  it("a clean mode change refused as a job starts: the room still goes out", async () => {
    const h = home();
    h.device().traits.vacuum!.clean = 4;
    h.refuse((c) => c.trait === "vacuum" && c.action === "clean");
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([{ trait: "vacuum", action: "areas", areas: [KITCHEN] }]);
    expect(h.queue().current).toBe("kitchen");
  });

  it("the next room refused on the way home: sent again once it's docked", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    h.refuse((c) => c.trait === "vacuum" && c.action === "areas");
    h.sent.length = 0;
    await h.vacuum(64);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
    // (a minute on, still heading home: the room isn't taken for done)
    h.tick(SETTLE_MS + 1000);
    await h.due();
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
    h.refuse(() => false);
    h.sent.length = 0;
    await h.vacuum(66);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.sent.filter((c) => c.trait === "vacuum" && c.action === "areas")).toEqual([{ trait: "vacuum", action: "areas", areas: [HALLWAY] }]);
    expect(h.queue()).toMatchObject({ current: "hall", queue: [] });
  });

  it("refused at the dock too: left out of the queue", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.vacuum(1);
    h.tick(SETTLE_MS + 1000);
    h.refuse((c) => c.trait === "vacuum" && c.action === "areas");
    await h.vacuum(64);
    await new Promise((r) => setTimeout(r, 0));
    await h.vacuum(66);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.queue()).toMatchObject({ current: null, queue: [] });
  });

  it("stop clears the queue and sends it home", async () => {
    const h = home();
    await h.a.action({ robot: "matic", action: "add", area: "kitchen", start: true });
    await h.a.action({ robot: "matic", action: "add", area: "hall" });
    await h.b.action({ robot: "matic", action: "stop" });
    expect(h.queue()).toMatchObject({ current: null, queue: [] });
    expect(h.sent.at(-1)).toEqual({ trait: "vacuum", action: "home" });
  });
});

describe("the robot sensor", () => {
  it("has the integration's attributes: the tile text, the queue, the room's name", () => {
    const d: GoogleDevice = { id: "m", name: "Matic", type: "RoboticVacuumCleaner", traits: { vacuum: { ...matic(), state: 1, run: 1 } } };
    const states = { "vacuum.matic": stateOf(d, "vacuum.matic", false) };
    const rb: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: null, preset: "matter" };
    const areas = { "vacuum.matic": vacuumAreas("vacuum.matic", "Matic", d.traits.vacuum!, rb, ROOMS, new Set(), DRAWN) };
    const doc = { areas: [{ id: "kitchen", name: "Kitchen" }] } as any;
    const out = robotStates([rb], states, { matic: { queue: ["bedroom"], current: "kitchen" } }, areas, doc, "en")["sensor.room_tiles_matic"];
    expect(out.state).toBe("cleaning");
    expect(out.attributes).toMatchObject({ robot: "matic", vacuum: "vacuum.matic", clean_area: true, queue: ["bedroom"], current: "kitchen", status: "Cleaning Kitchen" });
    expect(out.attributes.tile).toBe("cleaning|Cleaning Kitchen|kitchen|bedroom||");
  });

  it("asks about an error code Room Tiles has no words for", () => {
    const d: GoogleDevice = { id: "m", name: "Matic", type: "RoboticVacuumCleaner", traits: { vacuum: { ...matic(), error: 200 } } };
    const states = { "vacuum.matic": stateOf(d, "vacuum.matic", false) };
    const rb: RobotProfile = { id: "matic", name: "Matic", vacuum: "vacuum.matic", error: null, preset: "matter" };
    const out = robotStates([rb], states, {}, {}, undefined, "en")["sensor.room_tiles_matic"];
    expect(out.attributes.questions).toEqual([{ code: "error_200" }]);
    expect(robotStates([{ ...rb, overrides: { error_200: "none" } }], states, {}, {}, undefined, "en")["sensor.room_tiles_matic"].attributes.questions).toEqual([]);
  });
});

describe("a vacuum area of its own (MIRRORED: model.py validate)", () => {
  it("is allowed on that vacuum's zone only", async () => {
    const { validateHouse } = await import("../core/model");
    const house = (zone: Record<string, unknown>) => ({
      areas: [{ id: "kitchen" }],
      maps: [{ id: "home", zones: [{ id: "z1", ...zone }], links: [], layers: [{ id: "house" }] }],
    });
    expect(() => validateHouse(house({ area: "vacuum.*#bar1", vacuum: "vacuum.*" }))).not.toThrow();
    expect(() => validateHouse(house({ area: "vacuum.*#bar1", vacuum: "vacuum.matic" }))).toThrow(/unknown area/);
    expect(() => validateHouse(house({ area: "vacuum.matic#1472772133", vacuum: "vacuum.matic" }))).not.toThrow();
    expect(() => validateHouse(house({ area: "vacuum.matic#1472772133", vacuum: "vacuum.other" }))).toThrow(/unknown area/);
    expect(() => validateHouse(house({ area: "vacuum.matic#1472772133" }))).toThrow(/unknown area/);
  });
});
