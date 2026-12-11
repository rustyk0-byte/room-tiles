import { describe, expect, it, vi } from "vitest";
import { googleSource, type GooglePlugin } from "./google-source";
import type { GoogleHome } from "../host/google-home";
import { memoryStore, parseHouse } from "../data/local-shared";
import type { SharedDoc } from "../data/shared-data";
import type { HomeAssistant, RoomTilesDoc } from "../types";

/** Each home's house in memory (kept across connects, like the app's files). */
function stores() {
  const all = new Map<string, ReturnType<typeof memoryStore>>();
  const of = (id: string) => all.get(id) ?? all.set(id, memoryStore()).get(id)!;
  return { of, all };
}

const HOME: GoogleHome = {
  structure: { id: "s", name: "Home" },
  rooms: [{ id: "r", name: "Office" }],
  devices: [{ id: "l", name: "Desk Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } }],
};

/** The native plugin as the page sees it, with a way to fire its events. */
function fakePlugin(home: GoogleHome = HOME) {
  const listeners: Record<string, Set<(x?: any) => void>> = { change: new Set(), home: new Set() };
  const plugin = {
    available: async () => ({ available: true }),
    state: async () => ({ granted: true }),
    setUp: async () => ({ granted: true }),
    read: vi.fn(async () => structuredClone(home)),
    homes: async () => ({ homes: [home.structure] }),
    watch: async () => {},
    stop: async () => {},
    command: vi.fn(async () => {}),
    moveToRoom: vi.fn(async (o: { devices: string[] }) => ({ moved: o.devices.length })),
    addListener: async (event: string, cb: (x?: any) => void) => {
      listeners[event].add(cb);
      return { remove: async () => void listeners[event].delete(cb) };
    },
  } as unknown as GooglePlugin;
  return { plugin, fire: (event: string, x?: unknown) => listeners[event].forEach((cb) => cb(x)), listeners };
}

describe("a Google home in the app", () => {
  it("rooms or devices added / removed: the home opens again, once Google's burst of updates settles", async () => {
    vi.useFakeTimers();
    try {
      const { plugin, fire, listeners } = fakePlugin();
      const reopen = vi.fn();
      const home = await googleSource(plugin, "static", stores().of).connect(() => {}, reopen);
      await vi.advanceTimersByTimeAsync(0);
      fire("home");
      await vi.advanceTimersByTimeAsync(1000);
      fire("home"); // (another update right after)
      await vi.advanceTimersByTimeAsync(1999);
      expect(reopen).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(reopen).toHaveBeenCalledTimes(1);
      // closed: no more reopening
      home.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(listeners.home.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

const LIGHTS: GoogleHome = {
  ...HOME,
  devices: [
    { id: "l", name: "Desk Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
    { id: "c", name: "Ceiling", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
    { id: "g", name: "Office Lights", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } },
  ],
};

describe("a Google home's house", () => {
  it("kept in a file per home: a light group chosen for the lights button stays, the button switches just it", async () => {
    const { plugin } = fakePlugin(LIGHTS);
    const files = stores();
    let hass: HomeAssistant | undefined;
    const home = await googleSource(plugin, "static", files.of).connect((h) => (hass = h));
    let doc: SharedDoc | undefined;
    let view: Partial<RoomTilesDoc> = {};
    const sd = home.sharedData!((v) => (view = v));
    sd.subscribe({ data: (d) => (doc = d) });
    // at first: every light in the room; the new house is saved
    expect(view.area_lights!.r).toEqual(["light.ceiling", "light.desk_lamp", "light.office_lights"]);
    expect(doc!.areas[0]).toMatchObject({ id: "r", hidden: false, filled: true });
    const saved = parseHouse(files.of("s").text!);
    expect(saved !== "newer" && saved.home.ids).toEqual({ c: "light.ceiling", g: "light.office_lights", l: "light.desk_lamp" });

    await sd.edit("set_area_lights", { area: "r", entity: "light.office_lights", exclude: [] });
    expect(view.area_lights!.r).toEqual(["light.office_lights"]);
    expect(doc!.areas[0].lights).toBe("light.office_lights");

    await hass!.callService("room_tiles", "area_lights", { area: "r", action: "toggle" });
    expect(plugin.command).toHaveBeenCalledTimes(1);
    expect(plugin.command).toHaveBeenCalledWith({ device: "g", cmd: expect.objectContaining({ trait: "onOff", on: true }) });
    // the boards and the tile list: edited here, by the integration's rules
    await sd.edit("move_tile", { area: "r", layout: "5x2", from_slot: 0, to_slot: 5 });
    expect(doc!.areas[0].tiles["5x2"][5]).toEqual({ kind: "onoff_light", entity: "light.ceiling" });
    expect(doc!.areas[0].edited).toEqual(["5x2"]);
    await sd.edit("catalog_remove", { entity: "light.ceiling" });
    expect(await sd.edit("catalog_add", { entity: "light.ceiling" })).toMatchObject({ kind: "onoff_light", short_name: "Ceiling" });
    await sd.edit("auto_board", { area: "r" });
    expect(doc!.areas[0].tiles["5x2"][0]).toEqual({ kind: "onoff_light", entity: "light.ceiling" });
    expect(doc!.areas[0].edited).toEqual([]);
    // an edit this home can't make yet
    await expect(sd.edit("remove_pool", { pool: "p" })).rejects.toMatchObject({ code: "unsupported" });
    // a map: its first layer named in the app's language
    expect(await sd.edit("add_map", { name: "Upstairs" })).toEqual({ map: "upstairs" });
    expect((doc!.maps as { layers: { name: string }[] }[]).at(-1)!.layers[0].name).toBe("Main");
    await expect(sd.edit("set_area_lights", { area: "nowhere" })).rejects.toMatchObject({ code: "invalid" });
    sd.close();
    home.close();

    // opened again (or the app restarted): the choice stays
    const home2 = await googleSource(plugin, "static", files.of).connect(() => {});
    const sd2 = home2.sharedData!((v) => (view = v));
    expect(view.area_lights!.r).toEqual(["light.office_lights"]);
    // "None": no lights button
    await sd2.edit("set_area_lights", { area: "r", entity: "", exclude: [] });
    await sd2.edit("set_area_light_entity", { area: "r", enabled: false });
    expect(view.area_lights!.r).toEqual([]);
    sd2.close();
    home2.close();
  });

  it("Sync: not chosen on this device until the user picks (the first open asks); this device only is kept too", async () => {
    localStorage.clear();
    const { plugin } = fakePlugin(LIGHTS);
    const home = await googleSource(plugin, "static", stores().of, async () => "token").connect(() => {});
    const sync = home.sync!;
    expect([sync.chosen(), sync.target()]).toEqual([false, "device"]);
    sync.useDevice();
    expect([sync.chosen(), sync.target()]).toEqual([true, "device"]);
    expect(localStorage.getItem("room-tiles:sync:google:s")).toBe("device");
    home.close();
  });

  it("the account shares several homes: the one picked here is read (only its rooms and devices); signing out forgets it", async () => {
    localStorage.clear();
    const { plugin } = fakePlugin(LIGHTS);
    const source = googleSource(plugin, "static", stores().of);
    expect(source.chosenHome!()).toBeUndefined();
    source.chooseHome!("apartment");
    const home = await source.connect(() => {});
    expect(plugin.read).toHaveBeenCalledWith({ home: "apartment" });
    home.close();
    await source.leave();
    expect(source.chosenHome!()).toBeUndefined();
  });

  it("a file from a newer Room Tiles: kept as is, the dashboard says to update", async () => {
    const { plugin } = fakePlugin(LIGHTS);
    const files = stores();
    const newer = JSON.stringify({ key: "room_tiles", version: 2, minor_version: 1, data: {} });
    files.of("s").text = newer;
    const home = await googleSource(plugin, "static", files.of).connect(() => {});
    const sd = home.sharedData!(() => {});
    const seen: unknown[] = [];
    sd.subscribe({ data: (d) => seen.push(d), status: (st) => seen.push(st) });
    expect(seen).toEqual([expect.objectContaining({ mode: "view", why: "newer" })]);
    expect(files.of("s").text).toBe(newer);
    home.close();
  });
});

describe("Send feedback from a Google home (no Home Assistant to build it)", () => {
  it("built in the app: the home's names and ids masked, Room Tiles' version and Google Home said; other reports refused", async () => {
    const home: GoogleHome = {
      structure: { id: "struct-123", name: "Maplewood" },
      rooms: [{ id: "r", name: "Jamie's Office" }],
      devices: [{ id: "dev-abc", name: "Edith Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } }],
    };
    let hass: HomeAssistant | undefined;
    await googleSource(fakePlugin(home).plugin, "static", stores().of).connect((h) => (hass = h));
    const ask = (kind: string, draft: Record<string, unknown>) =>
      hass!.connection.sendMessagePromise!<any>({ type: "room_tiles/report_preview", kind, draft });
    const p = await ask("bug", {
      description: "The Edith Lamp tile at Maplewood",
      where: "dashboard",
      errors: [{ ago_s: 2, message: "light.edith_lamp failed (dev-abc) in Jamie's Office", where: "app.js:1:2" }],
    });
    expect(p.report).toMatchObject({ kind: "bug", room_tiles: expect.stringMatching(/^\d/), smart_home: "google_home" });
    expect(p.report.errors[0].message).toBe("<entity> failed (<name>) in <name>");
    expect(p.warnings.map((w: any) => w.text)).toEqual(["Edith Lamp", "Maplewood"]);
    expect(p.issue.title).toBe("Bug: The Edith Lamp tile at Maplewood");
    await expect(ask("model", {})).rejects.toThrow();
  });

  it("a question with device data: what Google reports of each device picked - its type, state and traits, never its name", async () => {
    const home: GoogleHome = {
      structure: { id: "struct-123", name: "Maplewood" },
      rooms: [{ id: "r", name: "Office" }],
      devices: [{ id: "dev-abc", name: "Edith Lamp", roomId: "r", type: "OnOffLight", manufacturer: "Acme", traits: { onOff: { on: true }, basicInformation: { vendorName: "Acme", productName: "Edith Lamp" } } }],
    };
    let hass: HomeAssistant | undefined;
    await googleSource(fakePlugin(home).plugin, "static", stores().of).connect((h) => (hass = h));
    const ask = (kind: string, draft: Record<string, unknown>) =>
      hass!.connection.sendMessagePromise!<any>({ type: "room_tiles/report_preview", kind, draft });
    const p = await ask("question", { description: "Why is it on?", devices_picked: ["light.edith_lamp", "light.gone"] });
    expect(p.report.devices).toHaveLength(1);
    const d = p.report.devices[0];
    expect(d).toMatchObject({ domain: "light", type: "OnOffLight", state: "on", device: { manufacturer: "Acme" }, traits: { on_off: { on: true } } });
    expect(JSON.stringify(p.report)).not.toMatch(/Edith|dev-abc|edith_lamp|Office/);
    expect(p.report.devices_picked).toBeUndefined();
    // an idea carries none
    expect((await ask("idea", { description: "x", devices_picked: ["light.edith_lamp"] })).report.devices).toBeUndefined();
  });

  it("Google access taken back: this device's Google homes are deleted - an error or no answer deletes nothing", async () => {
    const pins = await import("../pin-store");
    const forgetPins = vi.spyOn(pins, "forgetPins").mockImplementation(() => {});
    try {
      const source = (state: () => Promise<unknown>, forget = vi.fn(async () => true)) => {
        const { plugin } = fakePlugin();
        (plugin as any).state = state;
        return { source: googleSource(plugin, "static", stores().of, undefined, forget), forget };
      };
      localStorage.setItem("room-tiles:sync:google:s", "drive");
      localStorage.setItem("room-tiles:area", "office");

      // still allowed, or Google couldn't say, or no answer: everything kept
      for (const [state, ready] of [
        [async () => ({ granted: true, state: "granted" }), true],
        [async () => ({ granted: false, state: "unavailable" }), false],
        [async () => Promise.reject(new Error("timeout")), false],
      ] as const) {
        const { source: s, forget } = source(state);
        expect(await s.ready()).toBe(ready);
        expect(forget).not.toHaveBeenCalled();
      }
      expect(localStorage.getItem("room-tiles:sync:google:s")).toBe("drive");
      expect(forgetPins).not.toHaveBeenCalled();

      // taken back: the houses, the sync choices and the saved PINs go
      const gone = source(async () => ({ granted: false, state: "not_granted" }));
      expect(await gone.source.ready()).toBe(false);
      expect(gone.forget).toHaveBeenCalledOnce();
      expect(localStorage.getItem("room-tiles:sync:google:s")).toBeNull();
      expect(localStorage.getItem("room-tiles:area")).toBe("office");
      expect(forgetPins).toHaveBeenCalledOnce();

      // never set up here (no house): the PINs stay (they're other homes' locks)
      const never = source(async () => ({ granted: false, state: "not_granted" }), vi.fn(async () => false));
      await never.source.ready();
      expect(forgetPins).toHaveBeenCalledOnce();
    } finally {
      forgetPins.mockRestore();
      localStorage.clear();
    }
  });

  it("Remove on the Homes screen: only that home's house and settings on this device go", async () => {
    const { plugin } = fakePlugin();
    const setUp = vi.spyOn(plugin, "setUp");
    const forget = vi.fn(async () => true);
    const source = googleSource(plugin, "static", stores().of, undefined, forget);
    try {
      localStorage.setItem("room-tiles:google-home", "s");
      localStorage.setItem("room-tiles:sync:google:s", "drive");
      localStorage.setItem("room-tiles:sync:google:t", "drive");
      localStorage.setItem("room-tiles:area@google:s", "office");
      localStorage.setItem("room-tiles:lock-pins@google:s", "{}");
      localStorage.setItem("room-tiles:area@google:t", "den");
      localStorage.setItem("room-tiles:area", "kitchen"); // (Home Assistant's)
      await source.forgetHome!("s");
      expect(forget).toHaveBeenCalledWith("s");
      expect(localStorage.getItem("room-tiles:sync:google:s")).toBeNull();
      expect(localStorage.getItem("room-tiles:area@google:s")).toBeNull();
      expect(localStorage.getItem("room-tiles:lock-pins@google:s")).toBeNull();
      expect(localStorage.getItem("room-tiles:google-home")).toBeNull();
      expect(localStorage.getItem("room-tiles:sync:google:t")).toBe("drive");
      expect(localStorage.getItem("room-tiles:area@google:t")).toBe("den");
      expect(localStorage.getItem("room-tiles:area")).toBe("kitchen");
      // Add a home: Google's screen again
      await source.setUp(true);
      expect(setUp).toHaveBeenLastCalledWith({ again: true });
      await source.setUp();
      expect(setUp).toHaveBeenLastCalledWith(undefined);
    } finally {
      localStorage.clear();
    }
  });

  it("the home's name comes with it", async () => {
    let hass: HomeAssistant | undefined;
    await googleSource(fakePlugin().plugin, "static", stores().of).connect((h) => (hass = h));
    expect(hass?.config?.location_name).toBe("Home");
  });
});

describe("many devices in other rooms at once (a service linked again in Google Home)", () => {
  const rooms = [
    { id: "kitchen", name: "Kitchen" },
    { id: "office", name: "Office" },
    { id: "shed", name: "Shed" },
  ];
  const lamps = Array.from({ length: 6 }, (_, i) => ({ id: `d${i}`, name: `Lamp ${i}`, roomId: i < 3 ? "kitchen" : "office", type: "OnOffLight", traits: { onOff: { on: false } } }));
  const BEFORE: GoogleHome = { structure: { id: "s", name: "Home" }, rooms, devices: lamps };
  const RELINKED: GoogleHome = { ...BEFORE, devices: lamps.map((d) => ({ ...d, id: `new-${d.id}`, roomId: "shed" })) };
  type Row = { device: string; name: string; now: string | null; back: string };

  /** opens each home in turn with one house; pick: the devices the user ticks */
  async function opens(homes: GoogleHome[], pick: (rows: Row[]) => string[]) {
    const { plugin } = fakePlugin();
    const read = plugin.read as unknown as ReturnType<typeof vi.fn>;
    const ask = vi.fn(async (rows: Row[], _restored: boolean) => pick(rows));
    const failed = vi.fn(async () => {});
    const of = stores().of;
    for (const h of homes) {
      read.mockResolvedValueOnce(structuredClone(h));
      (await googleSource(plugin, "static", of).connect(() => {}, () => {}, { ask, failed })).close();
    }
    return { plugin, ask, failed, of, read };
  }
  const every = (rows: Row[]) => rows.map((r) => r.device);

  it("asked once with a row a device (its room now and the room it goes back to); Put back moves them", async () => {
    const { plugin, ask } = await opens([BEFORE, RELINKED], every);
    expect(ask).toHaveBeenCalledTimes(1);
    const [rows, restored] = ask.mock.calls[0];
    expect(restored).toBe(false);
    expect(rows[0]).toEqual({ device: "new-d0", name: "Lamp 0", now: "Shed", back: "Kitchen" });
    expect(rows).toHaveLength(6);
    expect(plugin.moveToRoom).toHaveBeenCalledWith({ home: "s", room: "kitchen", devices: ["new-d0", "new-d1", "new-d2"] });
    expect(plugin.moveToRoom).toHaveBeenCalledWith({ home: "s", room: "office", devices: ["new-d3", "new-d4", "new-d5"] });
  });

  it("only the ticked ones go back; the others keep their new rooms - not asked about again", async () => {
    // (Google moved the two back; the rest stay in the shed)
    const after: GoogleHome = { ...RELINKED, devices: RELINKED.devices.map((d) => (d.id === "new-d0" ? { ...d, roomId: "kitchen" } : d.id === "new-d3" ? { ...d, roomId: "office" } : d)) };
    const { plugin, ask } = await opens([BEFORE, RELINKED, after], () => ["new-d0", "new-d3"]);
    expect(plugin.moveToRoom).toHaveBeenCalledTimes(2);
    expect(plugin.moveToRoom).toHaveBeenCalledWith({ home: "s", room: "kitchen", devices: ["new-d0"] });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("Keep the new rooms: nothing moved, and the new rooms are what's kept (not asked again)", async () => {
    const { plugin, ask } = await opens([BEFORE, RELINKED, RELINKED], () => []);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(plugin.moveToRoom).not.toHaveBeenCalled();
  });

  it("the move failed: said so, and the home opens", async () => {
    const { plugin } = fakePlugin();
    (plugin.moveToRoom as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("no permission"));
    const read = plugin.read as unknown as ReturnType<typeof vi.fn>;
    const failed = vi.fn(async () => {});
    const of = stores().of;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const h of [BEFORE, RELINKED]) {
      read.mockResolvedValueOnce(structuredClone(h));
      (await googleSource(plugin, "static", of).connect(() => {}, () => {}, { ask: async (rows) => rows.map((r) => r.device), failed })).close();
    }
    warn.mockRestore();
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("a copy restored: asked about even one device in another room than in the copy", async () => {
    const { plugin } = fakePlugin();
    const read = plugin.read as unknown as ReturnType<typeof vi.fn>;
    const ask = vi.fn(async (rows: Row[], _restored: boolean) => rows.map((r) => r.device));
    const of = stores().of;
    const source = googleSource(plugin, "static", of);
    const view = () => {};
    // the copy: made while the lamps were in their rooms
    read.mockResolvedValueOnce(structuredClone(BEFORE));
    let home = await source.connect(() => {}, () => {}, { ask, failed: async () => {} });
    const copy = await home.sharedData!(view).exportFile();
    home.close();
    // one lamp moved by hand later (one: not asked on an everyday open)
    const one: GoogleHome = { ...BEFORE, devices: lamps.map((d) => (d.id === "d1" ? { ...d, roomId: "office" } : d)) };
    read.mockResolvedValueOnce(structuredClone(one));
    home = await source.connect(() => {}, () => {}, { ask, failed: async () => {} });
    expect(ask).not.toHaveBeenCalled();
    // the copy restored: the home opens again and asks
    const reopened = new Promise<void>((done) => {
      read.mockResolvedValueOnce(structuredClone(one));
      void home.sharedData!(view).importFile(copy).then(async () => {
        home.close();
        (await source.connect(() => {}, () => {}, { ask, failed: async () => {} })).close();
        done();
      });
    });
    await reopened;
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1]).toBe(true);
    expect(ask.mock.calls[0][0]).toEqual([{ device: "d1", name: "Lamp 1", now: "Office", back: "Kitchen" }]);
    expect(plugin.moveToRoom).toHaveBeenCalledWith({ home: "s", room: "kitchen", devices: ["d1"] });
  });
});
