import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setHost } from "../host/host";
import type { FeedMessage, HomeAssistant } from "../types";
import { ANSWERS, haSharedData, RESET_WAIT_MS, RETRY_FIRST_MS } from "./ha-shared";
import { EDITS, HOME_ACTIONS, isEdit, QUERIES, SHARED_SECTIONS, SharedDataError, sharedPart } from "./shared-data";

// the integration's actions and whether each answers (services.py)
const py = readFileSync(join(__dirname, "../../../custom_components/room_tiles/services.py"), "utf8");
const registered = new Map<string, boolean>();
for (const m of py.matchAll(/\("([a-z_]+)", _[a-z_]+, [A-Z_]+, (SupportsResponse\.([A-Z]+)|optional)\)/g))
  registered.set(m[1], m[3] !== "NONE");
for (const m of py.matchAll(/async_register_admin_service\(hass, DOMAIN, "([a-z_]+)", _[a-z_]+, [A-Z_]+, optional\)/g))
  registered.set(m[1], true);
registered.set("export_data", true).set("import_data", true); // (registered by constant: SERVICE_EXPORT / SERVICE_IMPORT)

// the stored document's sections (model.py RoomTilesData) and the panel's own edits (panels.py EDIT_SERVICES)
const model = readFileSync(join(__dirname, "../../../custom_components/room_tiles/model.py"), "utf8");
const dataClass = model.slice(model.indexOf("class RoomTilesData"), model.indexOf("    @classmethod", model.indexOf("class RoomTilesData")));
const stored = [...dataClass.matchAll(/^    ([a-z_]+): .* = field\(/gm)].map((m) => m[1]);
const panelsPy = readFileSync(join(__dirname, "../../../custom_components/room_tiles/panels.py"), "utf8");
const panelBlock = panelsPy.slice(panelsPy.indexOf("EDIT_SERVICES: dict"), panelsPy.indexOf("}\n", panelsPy.indexOf("EDIT_SERVICES: dict")));
const panelEdits = [...panelBlock.matchAll(/^    "([a-z_]+)":/gm)].map((m) => m[1]);

describe("the edits match the integration's actions", () => {
  it("every action is an edit, a query, a home action or named as not shared data", () => {
    expect(registered.size).toBeGreaterThan(40); // (the regex still finds them)
    const known = new Set<string>([
      ...Object.keys(EDITS),
      ...Object.keys(QUERIES),
      ...HOME_ACTIONS,
      "suggest_short_name", // a rule (core/short-name.ts)
      "export_data", // SharedData.exportFile / importFile
      "import_data",
    ]);
    expect([...registered.keys()].filter((n) => !known.has(n))).toEqual([]);
    expect([...known].filter((n) => !registered.has(n))).toEqual([]);
  });

  it("ANSWERS lists exactly the edits / queries whose action answers", () => {
    const answering = [...registered].filter(([n, a]) => a && (n in EDITS || n in QUERIES)).map(([n]) => n);
    expect([...ANSWERS].sort()).toEqual(answering.sort());
  });

  it("isEdit takes only edit names (not inherited object keys)", () => {
    expect(isEdit("set_tile")).toBe(true);
    expect(isEdit("area_lights")).toBe(false);
    expect(isEdit("toString")).toBe(false);
    expect(isEdit("__proto__")).toBe(false);
  });
});

describe("the shared sections match the stored document", () => {
  it("SHARED_SECTIONS = model.py RoomTilesData's fields but the panels", () => {
    expect(stored.length).toBeGreaterThan(8); // (the regex still finds them)
    expect([...SHARED_SECTIONS].sort()).toEqual(stored.filter((f) => f !== "panels").sort());
  });

  it("every edit a panel may make is an edit here, by the same name", () => {
    expect(panelEdits).toEqual(["set_tile", "clear_tile", "move_tile"]);
    for (const e of panelEdits) expect(isEdit(e)).toBe(true);
  });
});

describe("the dashboard edits only through SharedData", () => {
  it("no part outside data/ calls an edit / query as an HA action", () => {
    const names = [...Object.keys(EDITS), ...Object.keys(QUERIES)].join("|");
    const direct = new RegExp(`callService\\(\\s*"room_tiles",\\s*"(${names})"|service:\\s*"(${names})"\\s*,`);
    const src = join(__dirname, "..");
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.startsWith("data") && !f.startsWith("langs"),
    );
    expect(files.length).toBeGreaterThan(40);
    expect(files.filter((f) => direct.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
  });
});

describe("sharedPart", () => {
  it("keeps the shared sections only", () => {
    const doc = { areas: [], maps: [], version: "1", area_lights: {}, themes: undefined, photos: [] };
    expect(Object.keys(sharedPart(doc as never)).sort()).toEqual(["areas", "maps", "photos"]);
    expect(SHARED_SECTIONS).not.toContain("panels");
  });
});

function fakeHass() {
  let feed: ((m: FeedMessage) => void) | undefined;
  const unsub = vi.fn(async () => {});
  const hass = {
    callService: vi.fn(async () => ({ response: { id: "m1" } })),
    connection: {
      subscribeMessage: vi.fn(async (cb: (m: FeedMessage) => void) => ((feed = cb), unsub)),
    },
    fetchWithAuth: vi.fn(async () => new Response(JSON.stringify({ ok: true, photo: "photo_1" }))),
  } as unknown as HomeAssistant;
  return { hass, send: (m: FeedMessage) => feed!(m), unsub };
}

const full = (data: object, schema = 1) => ({ type: "full", schema, data }) as FeedMessage;
const tick = async () => {
  for (let i = 0; i < 3; i++) await Promise.resolve();
};

/** a subscribed haSharedData with its first full feed */
async function ready(data: object = { areas: [] }) {
  const f = fakeHass();
  const sd = haSharedData(() => f.hass);
  const got = vi.fn();
  sd.subscribe({ data: got });
  await tick();
  f.send(full(data));
  return { ...f, sd, got };
}

describe("haSharedData", () => {
  afterEach(() => {
    setHost({});
    vi.useRealTimers();
  });

  it("view only until the first data; then the shared part, updates merged, home-only updates ignored", async () => {
    const { hass, send } = fakeHass();
    const sd = haSharedData(() => hass);
    expect(sd.status()).toMatchObject({ mode: "view", why: "offline" });
    const data = vi.fn();
    sd.subscribe({ data });
    await tick();
    send(full({ areas: [{ id: "a" }], maps: [], version: "1" }));
    expect(data).toHaveBeenLastCalledWith({ areas: [{ id: "a" }], maps: [] });
    send({ type: "update", schema: 1, data: { maps: [{ id: "m" }] } });
    expect(data).toHaveBeenLastCalledWith({ areas: [{ id: "a" }], maps: [{ id: "m" }] });
    send({ type: "update", schema: 1, data: { area_lights: {} } });
    expect(data).toHaveBeenCalledTimes(2);
    expect(sd.status()).toMatchObject({ mode: "edit", sync: "ok" });
    expect(sd.status().why).toBeUndefined();
  });

  it("an update before any full feed is not handed on as the whole", async () => {
    const { hass, send } = fakeHass();
    const sd = haSharedData(() => hass);
    const data = vi.fn();
    sd.subscribe({ data });
    await tick();
    send({ type: "update", schema: 1, data: { maps: [] } });
    expect(data).not.toHaveBeenCalled();
  });

  it("passes edits on, asking for an answer only where the action gives one", async () => {
    const { hass, sd } = await ready();
    await sd.edit("set_tile", { area: "a" });
    expect(hass.callService).toHaveBeenLastCalledWith("room_tiles", "set_tile", { area: "a" }, undefined, false, false);
    expect(await sd.edit("add_map", {})).toEqual({ id: "m1" });
    expect(hass.callService).toHaveBeenLastCalledWith("room_tiles", "add_map", {}, undefined, false, true);
  });

  it("a batch: Home Assistant gets each edit in turn, each answer handed on", async () => {
    const { hass, sd } = await ready();
    const got = await sd.batch(async (edit) => {
      const made = await edit("add_map", {});
      await edit("set_map", { map: made?.id });
      return made?.id;
    });
    expect(got).toBe("m1");
    expect((hass.callService as ReturnType<typeof vi.fn>).mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ["add_map", {}],
      ["set_map", { map: "m1" }],
    ]);
  });

  it("refuses names that aren't edits - nothing reaches HA", async () => {
    const { hass, sd } = await ready();
    for (const bad of ["area_lights", "export_data", "turn_on", "__proto__", "toString"])
      await expect(sd.edit(bad as never, {})).rejects.toMatchObject({ code: "unknown_edit" });
    await expect(sd.query("set_tile" as never, {})).rejects.toBeInstanceOf(SharedDataError);
    expect(hass.callService).not.toHaveBeenCalled();
  });

  it("refuses an edit whose feature this home lacks, and leaves that feature's data out", async () => {
    setHost({ features: { pool: "none" } });
    const { hass, sd, got } = await ready({ areas: [], pools: [{ id: "p" }] });
    expect(got).toHaveBeenLastCalledWith({ areas: [], pools: [] });
    await expect(sd.edit("set_pool", {})).rejects.toMatchObject({ code: "unsupported" });
    expect(hass.callService).not.toHaveBeenCalled();
  });

  it("a newer integration: no data, view only (update the app), edits refused", async () => {
    const { hass, send } = fakeHass();
    const sd = haSharedData(() => hass);
    const data = vi.fn();
    sd.subscribe({ data });
    await tick();
    send(full({ areas: [] }, 99));
    expect(data).not.toHaveBeenCalled();
    expect(sd.status()).toMatchObject({ mode: "view", why: "newer" });
    await expect(sd.edit("set_tile", {})).rejects.toMatchObject({ code: "view_only" });
    await expect(sd.addPhoto(new Blob(), { area: "a", name: "n", crop: [0, 0, 1, 1] })).rejects.toMatchObject({
      code: "view_only",
    });
  });

  it("an older Room Tiles in HA than the app needs: no data, view only (update it there)", async () => {
    setHost({ needsRoomTiles: "0.1.14" });
    const { hass, send } = fakeHass();
    const sd = haSharedData(() => hass);
    const data = vi.fn();
    sd.subscribe({ data });
    await tick();
    send(full({ areas: [], version: "0.1.10" }));
    send({ type: "update", schema: 1, data: { maps: [] } });
    expect(data).not.toHaveBeenCalled();
    expect(sd.status()).toMatchObject({ mode: "view", why: "older" });
    send(full({ areas: [], version: "0.1.14" })); // (updated + restarted)
    expect(sd.status()).toMatchObject({ mode: "edit" });
    expect(data).toHaveBeenCalledTimes(1);
  });

  it("HA's refusals: invalid / not_allowed with its message", async () => {
    const { hass, sd } = await ready();
    const cs = hass.callService as ReturnType<typeof vi.fn>;
    cs.mockRejectedValueOnce({ code: "service_validation_error", message: "no such area" });
    await expect(sd.edit("set_area", {})).rejects.toMatchObject({ code: "invalid", message: "no such area" });
    cs.mockRejectedValueOnce({ code: "unauthorized", message: "Unauthorized" });
    await expect(sd.edit("regenerate_maps", {})).rejects.toMatchObject({ code: "not_allowed" });
    cs.mockRejectedValueOnce(new Error("connection lost"));
    await expect(sd.edit("set_area", {})).rejects.toMatchObject({ code: "failed" });
  });

  it("adds a photo through the upload; refusals by what HA answered", async () => {
    const { hass, sd } = await ready();
    const fw = hass.fetchWithAuth as ReturnType<typeof vi.fn>;
    expect(await sd.addPhoto(new Blob(["x"]), { area: "a b", name: "Kitchen", crop: [0, 0, 1, 1] })).toBe("photo_1");
    expect(fw.mock.calls[0][0]).toBe("/api/room_tiles/photo?name=Kitchen&area=a+b&crop=0.00000%2C0.00000%2C1.00000%2C1.00000");
    const add = () => sd.addPhoto(new Blob(), { area: "a", name: "n", crop: [0, 0, 1, 1] });
    fw.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "too_big" })));
    await expect(add()).rejects.toMatchObject({ code: "invalid", message: "too_big" });
    fw.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "admin" }), { status: 403 }));
    await expect(add()).rejects.toMatchObject({ code: "not_allowed" });
    fw.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "not_set_up" }), { status: 503 }));
    await expect(add()).rejects.toMatchObject({ code: "failed" });
    fw.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));
    await expect(add()).rejects.toMatchObject({ code: "failed", message: "502" });
  });

  it("back up and restore: admins only; the download and the upload; refusals by what HA answered", async () => {
    const { hass, sd } = await ready();
    expect(sd.status()).toMatchObject({ canExport: false, canImport: false });
    const admin = fakeHass();
    (admin.hass as { user?: object }).user = { is_admin: true };
    const sa = haSharedData(() => admin.hass);
    sa.subscribe({ data: vi.fn() });
    await tick();
    admin.send(full({ areas: [] }));
    expect(sa.status()).toMatchObject({ canExport: true, canImport: true });

    const fw = hass.fetchWithAuth as ReturnType<typeof vi.fn>;
    fw.mockResolvedValueOnce(new Response(new Blob(["PK"]), { status: 200 }));
    expect(await (await sd.exportFile()).text()).toBe("PK");
    expect(fw.mock.calls.at(-1)![0]).toBe("/api/room_tiles/export");
    fw.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(sd.exportFile()).rejects.toMatchObject({ code: "not_allowed" });

    const file = new Blob(["{}"]);
    fw.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true })));
    await sd.importFile(file);
    expect(fw.mock.calls.at(-1)).toEqual(["/api/room_tiles/import", { method: "POST", body: file }]);
    for (const [answer, status, want] of [
      [{ ok: false, error: "newer" }, 200, { code: "invalid", message: "newer" }],
      [{ ok: false, error: "too_big" }, 200, { code: "invalid", message: "too_big" }],
      [{ ok: false, error: "invalid", message: "area: no id" }, 200, { code: "invalid", message: "area: no id" }],
      [{ ok: false, error: "admin" }, 403, { code: "not_allowed" }],
      [{ ok: false, error: "not_set_up" }, 503, { code: "failed" }],
    ] as const) {
      fw.mockResolvedValueOnce(new Response(JSON.stringify(answer), { status }));
      await expect(sd.importFile(file)).rejects.toMatchObject(want);
    }
    fw.mockRejectedValueOnce(new TypeError("network"));
    await expect(sd.importFile(file)).rejects.toMatchObject({ code: "offline" });
  });

  it("a reset subscribes again after a moment; the feed stops with the last listener", async () => {
    vi.useFakeTimers();
    const { hass, send, unsub, sd } = await ready();
    send({ type: "reset" });
    expect(sd.status()).toMatchObject({ mode: "view", why: "offline" });
    expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RESET_WAIT_MS);
    expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(2);
    sd.close();
    await tick();
    expect(unsub).toHaveBeenCalledTimes(2);
  });

  it("a failed subscription is tried again, waiting longer each time", async () => {
    vi.useFakeTimers();
    const { hass } = fakeHass();
    const sm = hass.connection.subscribeMessage as ReturnType<typeof vi.fn>;
    sm.mockRejectedValueOnce(new Error("not set up")).mockRejectedValueOnce(new Error("not set up"));
    const sd = haSharedData(() => hass);
    sd.subscribe({ data: () => {} });
    await tick();
    expect(sd.status()).toMatchObject({ sync: "problem" });
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(sm).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(sm).toHaveBeenCalledTimes(2); // (now waits twice as long)
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(sm).toHaveBeenCalledTimes(3);
  });

  it("connected again (HA restarted): the feed subscribes again, until Room Tiles is up", async () => {
    vi.useFakeTimers();
    const { hass, unsub } = fakeHass();
    let onReady: (() => void) | undefined;
    const conn = hass.connection as unknown as Record<string, unknown>;
    conn.addEventListener = vi.fn((ev: string, fn: () => void) => ev === "ready" && (onReady = fn));
    conn.removeEventListener = vi.fn();
    const sm = hass.connection.subscribeMessage as ReturnType<typeof vi.fn>;
    const sd = haSharedData(() => hass);
    sd.subscribe({ data: () => {} });
    await tick();
    expect(sm).toHaveBeenCalledTimes(1);
    expect(sm.mock.calls[0][2]).toEqual({ resubscribe: false }); // (the connection's own: one try, lost)
    sm.mockRejectedValueOnce(new Error("unknown command")); // HA is up, Room Tiles not yet
    onReady!();
    await tick();
    expect(unsub).toHaveBeenCalled();
    expect(sm).toHaveBeenCalledTimes(2);
    expect(sd.status()).toMatchObject({ sync: "problem" });
    await vi.advanceTimersByTimeAsync(RETRY_FIRST_MS);
    expect(sm).toHaveBeenCalledTimes(3);
    sd.close();
    expect(conn.removeEventListener).toHaveBeenCalledWith("ready", onReady);
  });

  it("no HA connection yet: subscribes once it's there", async () => {
    vi.useFakeTimers();
    const { hass } = fakeHass();
    let h: HomeAssistant | undefined;
    const sd = haSharedData(() => h);
    sd.subscribe({ data: () => {} });
    h = hass;
    await vi.advanceTimersByTimeAsync(RESET_WAIT_MS);
    expect(hass.connection.subscribeMessage).toHaveBeenCalledTimes(1);
  });
});
