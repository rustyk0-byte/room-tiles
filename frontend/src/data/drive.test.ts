import { describe, expect, it, vi } from "vitest";
import { DriveHouse } from "./drive";
import { EXPORT_DOC, LocalHouse, houseText, memoryStore, type HouseRemote } from "./local-shared";
import { makeZip } from "./zip";
import { emptyHouse } from "./local-shared";
import { SharedDataError, type SharedStatus } from "./shared-data";

/** Google Drive as far as drive.ts uses it: one account's files - as the
 *  real one behaved (2026-12-08, the app on two devices): a file is made with
 *  an id Drive handed out at most once (409 fileIdInUse), never with one it
 *  didn't (400 fileIdNotUsable), nor again after it's deleted (400 invalid). */
function fakeDrive() {
  type F = { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; body: Blob; createdTime: string; trashed: boolean };
  const files = new Map<string, F>();
  const handedOut = new Set<string>();
  const dead = new Set<string>();
  let n = 0;
  let down = false;
  const calls: string[] = [];
  const token = "tok";
  const t0 = Date.now() - 3600_000;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  const pick = (f: F, fields: string) => Object.fromEntries(fields.split(",").map((k) => [k, (f as never)[k]]));
  const make = (meta: Record<string, any>, id: string, body: Blob): F => {
    const f: F = { id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, body, createdTime: new Date(t0 + ++n * 1000).toISOString(), trashed: false };
    files.set(id, f);
    return f;
  };
  /** beforeSave: another device saves first; refuse: Drive refuses saves (403 with this reason) */
  const hooks: { beforeSave?: () => Promise<void>; refuse?: string } = {};
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (down) throw new TypeError("network");
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    if ((init.headers as Record<string, string>)?.Authorization !== `Bearer ${token}`) return json({}, 401);
    if (hooks.refuse && method === "POST" && !url.pathname.endsWith("/generateIds")) return json({ error: { code: 403, errors: [{ reason: hooks.refuse }] } }, 403);
    if (url.pathname.endsWith("/generateIds")) {
      const ids = Array.from({ length: Number(url.searchParams.get("count")) }, () => `g${++n}`);
      ids.forEach((i) => handedOut.add(i));
      return json({ ids });
    }
    const m = /\/files(?:\/([^/?]+))?$/.exec(url.pathname)!;
    const id = m[1] ? decodeURIComponent(m[1]) : undefined;
    if (url.pathname.startsWith("/upload/") && url.searchParams.get("uploadType") === "multipart") {
      const hook = hooks.beforeSave;
      hooks.beforeSave = undefined;
      await hook?.(); // (another device saves meanwhile)
      const boundary = /boundary=(.+)$/.exec((init.headers as Record<string, string>)["Content-Type"])![1];
      const parts = String(init.body).split(`--${boundary}`).slice(1, 3).map((p) => p.slice(p.indexOf("\r\n\r\n") + 4, -2));
      const meta = JSON.parse(parts[0]);
      if (files.has(meta.id)) return json({ error: { errors: [{ reason: "fileIdInUse" }] } }, 409);
      if (dead.has(meta.id)) return json({ error: { errors: [{ reason: "invalid" }] } }, 400);
      if (!handedOut.has(meta.id)) return json({ error: { errors: [{ reason: "fileIdNotUsable" }] } }, 400);
      make(meta, meta.id, new Blob([parts[1]]));
      return json({ id: meta.id });
    }
    if (url.pathname.startsWith("/upload/")) {
      files.get(id!)!.body = new Blob([init.body as BlobPart]);
      return json({ id });
    }
    if (!id && method === "GET") {
      const q = url.searchParams.get("q")!;
      const props = Object.fromEntries([...q.matchAll(/key='(\w+)' and value='([^']*)'/g)].map((x) => [x[1], x[2]]));
      const found = [...files.values()].filter((f) => !f.trashed && Object.entries(props).every(([k, v]) => f.appProperties[k] === v));
      found.sort((x, y) => x.createdTime.localeCompare(y.createdTime));
      if (url.searchParams.get("orderBy")?.endsWith(" desc")) found.reverse();
      const fields = /files\(([^)]*)\)/.exec(url.searchParams.get("fields")!)![1];
      return json({ files: found.slice(0, Number(url.searchParams.get("pageSize") ?? 1000)).map((f) => pick(f, fields)) });
    }
    if (!id && method === "POST") {
      const meta = JSON.parse(String(init.body));
      return json({ id: make(meta, `f${++n}`, new Blob([])).id });
    }
    const f = files.get(id!);
    if (!f) return json({}, 404);
    if (method === "DELETE") return files.delete(f.id), dead.add(f.id), new Response(null, { status: 204 });
    if (url.searchParams.get("alt") === "media") return new Response(f.body);
    return json(pick(f, url.searchParams.get("fields")!));
  });
  const versions = () => [...files.values()].filter((f) => f.appProperties.rtKind === "version");
  return {
    files,
    calls,
    hooks,
    versions,
    /** Drive won't take this id any more (ids handed out ahead may not last) */
    expire: (id: string) => void handedOut.delete(id),
    fetch: fetchFn as unknown as typeof fetch,
    setDown: (d: boolean) => void (down = d),
    house: (home = "aaaa") => new DriveHouse({ token: async () => token, home, folderName: "Room Tiles - Home", fetch: fetchFn as unknown as typeof fetch }),
  };
}

const AREA = (id: string) => ({ id, name: id, floor: null, short_name: id, review: false, hidden: false, lights: null, lights_exclude: [], tiles: { "5x2": Array(10).fill(null), "6x3": Array(18).fill(null) }, filled: true, light_entity: true, layout: null, edited: [] });
const text = (areas = ["kitchen"]) => houseText({ ...emptyHouse(), areas: areas.map(AREA) } as never, {});

describe("DriveHouse", () => {
  it("a chain of versions: made once, each device reads only what's new, through any number of versions", async () => {
    const d = fakeDrive();
    const a = d.house();
    expect(await a.exists()).toBe(false);
    expect(await a.pull()).toBeNull();
    expect(await a.commit("one")).toBe(true);
    expect([...d.files.values()].map((f) => f.appProperties.rtKind).sort()).toEqual(["folder", "version"]);
    expect(await a.pull()).toBeNull(); // (its own: nothing new)
    const b = d.house();
    expect(await b.exists()).toBe(true);
    expect(await b.pull()).toBe("one");
    expect(await b.pull()).toBeNull();
    expect(await b.commit("two")).toBe(true);
    expect(await b.commit("three")).toBe(true);
    expect(await a.pull()).toBe("three");
    expect(await a.pull()).toBeNull();
    expect(d.versions().map((f) => f.appProperties.rtSeq)).toEqual(["1", "2", "3"]);
    // another home's files are another home's
    expect(await d.house("bbbb").exists()).toBe(false);
  });

  it("two devices saving at once: one gets the next version, the other reads it and saves after it", async () => {
    const d = fakeDrive();
    const a = d.house();
    await a.commit("one");
    const b = d.house();
    await b.pull();
    expect(await a.commit("A")).toBe(true);
    expect(await b.commit("B")).toBe(false); // (A's came first)
    expect(await b.pull()).toBe("A");
    expect(await b.commit("B")).toBe(true);
    expect(await a.pull()).toBe("B");
    expect(d.versions()).toHaveLength(3);
  });

  it("an id Drive won't take any more: saved under a new one; the other devices find it by listing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const d = fakeDrive();
      const a = d.house();
      await a.commit("one");
      const b = d.house();
      await b.pull();
      d.expire(d.versions()[0].appProperties.rtNext);
      expect(await a.commit("two")).toBe(true);
      expect(await a.pull()).toBeNull();
      expect(await b.pull()).toBeNull(); // (its next id: nothing there)
      vi.setSystemTime(Date.now() + 11 * 60_000);
      expect(await b.pull()).toBe("two");
      expect(await b.commit("three")).toBe(true);
      expect(await a.pull()).toBe("three");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a chain begun on two devices at once: the one begun first is the house", async () => {
    const d = fakeDrive();
    const a = d.house();
    const b = d.house();
    expect(await b.pull()).toBeNull(); // (looked: nothing yet)
    await a.commit("A1");
    await b.commit("B1"); // (its own chain - it didn't know of A's)
    expect(await b.pull()).toBe("A1"); // (begun here: listed again - A's is the house)
    expect(await b.commit("B2")).toBe(true);
    expect(await a.pull()).toBe("B2");
    expect(await d.house().pull()).toBe("B2");
  });

  it("older versions go as new ones come (the first stays); a device far behind still finds the newest", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const d = fakeDrive();
      const a = d.house();
      await a.commit("v1");
      const late = d.house();
      expect(await late.pull()).toBe("v1");
      for (let i = 2; i <= 45; i++) await a.commit(`v${i}`);
      const seqs = d.versions().map((f) => Number(f.appProperties.rtSeq));
      expect(seqs[0]).toBe(1);
      expect(Math.min(...seqs.slice(1))).toBe(21);
      expect(seqs).toHaveLength(26);
      vi.setSystemTime(Date.now() + 11 * 60_000);
      expect(await late.pull()).toBe("v45");
      expect(await late.commit("v46")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pictures by name, once; offline and signed out are told apart", async () => {
    const d = fakeDrive();
    const a = d.house();
    await a.putPicture("photo_a-01234567.jpg", new Blob(["jpeg"]));
    await a.putPicture("photo_a-01234567.jpg", new Blob(["jpeg"]));
    expect([...d.files.values()].filter((f) => f.appProperties.rtKind === "picture")).toHaveLength(1);
    const b = d.house();
    expect(await (await b.getPicture("photo_a-01234567.jpg"))!.text()).toBe("jpeg");
    expect(await b.getPicture("photo_b-01234567.jpg")).toBeNull();
    expect((await b.pictures()).map((p) => p.name)).toEqual(["photo_a-01234567.jpg"]);
    await b.dropPicture("photo_a-01234567.jpg");
    expect(await b.pictures()).toEqual([]);
    d.setDown(true);
    await expect(a.pull()).rejects.toMatchObject({ code: "offline" });
    await expect(a.commit("x")).rejects.toMatchObject({ code: "offline" });
    d.setDown(false);
    const out = new DriveHouse({ token: async () => "expired", home: "aaaa", folderName: "x", fetch: d.fetch });
    await expect(out.pull()).rejects.toMatchObject({ code: "not_allowed" });
    const none = new DriveHouse({ token: async () => Promise.reject(new Error("consent")), home: "aaaa", folderName: "x", fetch: d.fetch });
    await expect(none.pull()).rejects.toMatchObject({ code: "not_allowed" });
  });
});

describe("a house shared through a remote", () => {
  const device = async (d: ReturnType<typeof fakeDrive>, areas?: string[]) => {
    const store = memoryStore(areas ? text(areas) : null);
    const h = await LocalHouse.open(store);
    return { h, store, sd: h.shared() };
  };

  it("the first device's house goes to Drive; the next one takes it; edits on either show on both", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen", "hall"]);
    await one.h.attach(d.house(), "pull"); // (nothing there yet: this one goes)
    const two = await device(d, ["garage"]);
    await two.h.attach(d.house(), "pull");
    expect(two.h.data.areas.map((a) => a.id)).toEqual(["kitchen", "hall"]);
    expect(JSON.parse(two.store.text!).data.areas.map((a: { id: string }) => a.id)).toEqual(["kitchen", "hall"]); // (the device's copy too)

    await one.sd.edit("set_area", { area: "kitchen", hidden: true });
    await two.h.sync();
    expect(two.h.data.areas.find((a) => a.id === "kitchen")!.hidden).toBe(true);
    // an edit is made to the newest house: the other device's change isn't lost
    await two.sd.edit("set_area", { area: "hall", hidden: true });
    await one.sd.edit("set_area", { area: "kitchen", hidden: false });
    await two.h.sync();
    expect(two.h.data.areas.map((a) => [a.id, a.hidden])).toEqual([["kitchen", false], ["hall", true]]);
  });

  it("two devices saving at the same moment: both changes kept, the same on both", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen", "hall"]);
    await one.h.attach(d.house(), "pull");
    const two = await device(d);
    await two.h.attach(d.house(), "pull");
    // while one saves, two saves first
    d.hooks.beforeSave = async () => void (await two.sd.edit("set_area", { area: "hall", hidden: true }));
    await one.sd.edit("set_area", { area: "kitchen", hidden: true });
    await two.h.sync();
    for (const x of [one, two]) expect(x.h.data.areas.map((a) => [a.id, a.hidden])).toEqual([["kitchen", true], ["hall", true]]);
    expect(d.versions()).toHaveLength(3);
  });

  it("a batch is one save: another device gets all of it; one edit refused: none of it", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen", "hall"]);
    await one.h.attach(d.house(), "pull");
    const two = await device(d);
    await two.h.attach(d.house(), "pull");
    const got = await one.sd.batch(async (edit) => {
      await edit("set_area", { area: "kitchen", hidden: true });
      await edit("set_area", { area: "hall", hidden: true });
      return "done";
    });
    expect(got).toBe("done");
    expect(d.versions()).toHaveLength(2);
    await two.h.sync();
    expect(two.h.data.areas.map((a) => a.hidden)).toEqual([true, true]);
    const refused = one.sd.batch(async (edit) => {
      await edit("set_area", { area: "kitchen", hidden: false });
      await edit("set_area", { area: "attic", hidden: true });
    });
    await expect(refused).rejects.toMatchObject({ code: "invalid" });
    expect(d.versions()).toHaveLength(2);
    expect(one.h.data.areas.map((a) => a.hidden)).toEqual([true, true]);
    expect(JSON.parse(one.store.text!).data.areas.map((a: { hidden: boolean }) => a.hidden)).toEqual([true, true]);
  });

  it("a batch is made again on the newer house when another device saved first", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen", "hall", "garage"]);
    await one.h.attach(d.house(), "pull");
    const two = await device(d);
    await two.h.attach(d.house(), "pull");
    d.hooks.beforeSave = async () => void (await two.sd.edit("set_area", { area: "garage", hidden: true }));
    let runs = 0;
    await one.sd.batch(async (edit) => {
      runs++;
      await edit("set_area", { area: "kitchen", hidden: true });
      await edit("set_area", { area: "hall", hidden: true });
    });
    expect(runs).toBe(2);
    await two.h.sync();
    for (const x of [one, two]) expect(x.h.data.areas.map((a) => a.hidden)).toEqual([true, true, true]);
  });

  it("push: this device's house replaces Drive's", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen"]);
    await one.h.attach(d.house(), "pull");
    const two = await device(d, ["garage"]);
    await two.h.attach(d.house(), "push");
    await one.h.sync();
    expect(one.h.data.areas.map((a) => a.id)).toEqual(["garage"]);
  });

  it("Drive out of reach: the last copy, looked at only; back: edits again", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen"]);
    await one.h.attach(d.house(), "pull");
    const seen: SharedStatus[] = [];
    one.sd.subscribe({ data: () => {}, status: (s) => seen.push(s) });
    d.setDown(true);
    await one.h.sync();
    expect(one.h.status()).toMatchObject({ mode: "view", why: "offline", sync: "offline" });
    await expect(one.sd.edit("set_area", { area: "kitchen", hidden: true })).rejects.toMatchObject({ code: "offline" });
    expect(one.h.data.areas[0].hidden).toBe(false);
    d.setDown(false);
    await one.h.sync();
    expect(one.h.status()).toMatchObject({ mode: "edit", sync: "ok" });
    expect(seen.map((s) => s.mode)).toEqual(["edit", "view", "edit"]);
  });

  it("Drive full: that save refused and said so, still synced; too busy: not told as signed out", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen"]);
    await one.h.attach(d.house(), "pull");
    d.hooks.refuse = "storageQuotaExceeded";
    await expect(one.sd.edit("set_area", { area: "kitchen", hidden: true })).rejects.toMatchObject({ code: "full" });
    expect(one.h.data.areas[0].hidden).toBe(false);
    expect(one.h.status()).toMatchObject({ mode: "edit", sync: "ok" });
    d.hooks.refuse = "userRateLimitExceeded";
    await expect(one.sd.edit("set_area", { area: "kitchen", hidden: true })).rejects.toMatchObject({ code: "failed" });
    d.hooks.refuse = "insufficientFilePermissions";
    await expect(one.sd.edit("set_area", { area: "kitchen", hidden: true })).rejects.toMatchObject({ code: "not_allowed" });
    expect(one.h.status()).toMatchObject({ mode: "view", why: "signed_out" });
    d.hooks.refuse = undefined;
    await one.h.sync();
    await one.sd.edit("set_area", { area: "kitchen", hidden: true });
    expect(one.h.data.areas[0].hidden).toBe(true);
  });

  it("signed out of Google: view only, says so", async () => {
    const remote: HouseRemote = {
      pull: () => Promise.reject(new SharedDataError("not_allowed", "consent")),
      commit: async () => true,
      pictures: async () => [],
      putPicture: async () => {},
      getPicture: async () => null,
      dropPicture: async () => {},
    };
    const one = await device(fakeDrive(), ["kitchen"]);
    await expect(one.h.attach(remote, "pull")).rejects.toMatchObject({ code: "not_allowed" });
    expect(one.h.status()).toMatchObject({ mode: "edit" }); // (refused: not shared, as before)
  });

  it("photos: their pictures go to Drive and come to the other device; a removed one leaves Drive", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen"]);
    await one.h.attach(d.house(), "pull");
    const two = await device(d);
    await two.h.attach(d.house(), "pull");
    const file = "photo_abcd1234-0123abcd.jpg";
    const photo = { id: "photo_abcd1234", name: "Desk", file, size: [100, 100], area: "kitchen", crop: [0, 0, 100, 54], markers: [], links: [], pins: [], tiles: [] };
    const doc = houseText({ ...emptyHouse(), areas: [AREA("kitchen")], photos: [photo] } as never, {});
    await one.sd.importFile(makeZip([[EXPORT_DOC, new TextEncoder().encode(doc)], [`photos/${file}`, new TextEncoder().encode("jpeg")]]));
    expect([...d.files.values()].filter((f) => f.appProperties.rtKind === "picture").map((f) => f.name)).toEqual([file]);
    await two.h.sync();
    expect(two.h.data.photos!.map((p) => p.id)).toEqual(["photo_abcd1234"]);
    expect(await (await two.store.photos.read(file))!.text()).toBe("jpeg");
    await two.sd.edit("remove_photo", { photo: "photo_abcd1234" });
    expect([...d.files.values()].filter((f) => f.appProperties.rtKind === "picture")).toEqual([]); // (an hour old: gone from Drive)
    await one.h.sync();
    expect(one.h.data.photos).toEqual([]);
    expect(await one.store.photos.read(file)).toBeNull();
  });

  it("detach: the device's own copy, edits here only", async () => {
    const d = fakeDrive();
    const one = await device(d, ["kitchen"]);
    await one.h.attach(d.house(), "pull");
    one.h.detach();
    d.setDown(true);
    await one.sd.edit("set_area", { area: "kitchen", hidden: true });
    expect(one.h.data.areas[0].hidden).toBe(true);
  });
});
