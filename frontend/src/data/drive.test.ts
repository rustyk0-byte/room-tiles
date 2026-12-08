import { describe, expect, it, vi } from "vitest";
import { DriveHouse } from "./drive";
import { EXPORT_DOC, LocalHouse, houseText, memoryStore, type HouseRemote } from "./local-shared";
import { makeZip } from "./zip";
import { emptyHouse } from "./local-shared";
import { SharedDataError, type SharedStatus } from "./shared-data";

/** Google Drive as far as drive.ts uses it: one account's files. */
function fakeDrive() {
  type F = { id: string; name: string; mimeType: string; parents: string[]; appProperties: Record<string, string>; body: Blob; version: number; createdTime: string; trashed: boolean };
  const files = new Map<string, F>();
  let n = 0;
  let down = false;
  const calls: string[] = [];
  const token = "tok";
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  const pick = (f: F, fields: string) => Object.fromEntries(fields.split(",").map((k) => [k, k === "version" ? String(f.version) : (f as never)[k]]));
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (down) throw new TypeError("network");
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    if ((init.headers as Record<string, string>)?.Authorization !== `Bearer ${token}`) return json({}, 401);
    const m = /\/files(?:\/([^/?]+))?$/.exec(url.pathname)!;
    const id = m[1] ? decodeURIComponent(m[1]) : undefined;
    if (url.pathname.startsWith("/upload/")) {
      const f = files.get(id!)!;
      f.body = new Blob([init.body as BlobPart]);
      f.version++;
      return json({ id: f.id, version: String(f.version) });
    }
    if (!id && method === "GET") {
      const q = url.searchParams.get("q")!;
      const props = Object.fromEntries([...q.matchAll(/key='(\w+)' and value='([^']*)'/g)].map((x) => [x[1], x[2]]));
      const found = [...files.values()].filter((f) => !f.trashed && Object.entries(props).every(([k, v]) => f.appProperties[k] === v));
      const fields = /files\(([^)]*)\)/.exec(url.searchParams.get("fields")!)![1];
      return json({ files: found.map((f) => pick(f, fields)) });
    }
    if (!id && method === "POST") {
      const meta = JSON.parse(String(init.body));
      const f: F = { id: `f${++n}`, name: meta.name, mimeType: meta.mimeType, parents: meta.parents ?? [], appProperties: meta.appProperties ?? {}, body: new Blob([]), version: 1, createdTime: new Date(Date.now() - 3600_000).toISOString(), trashed: false };
      files.set(f.id, f);
      return json({ id: f.id });
    }
    const f = files.get(id!);
    if (!f) return json({}, 404);
    if (method === "DELETE") return files.delete(f.id), new Response(null, { status: 204 });
    if (url.searchParams.get("alt") === "media") return new Response(f.body);
    return json(pick(f, url.searchParams.get("fields")!));
  });
  return {
    files,
    calls,
    fetch: fetchFn as unknown as typeof fetch,
    setDown: (d: boolean) => void (down = d),
    house: (home = "aaaa") => new DriveHouse({ token: async () => token, home, folderName: "Room Tiles - Home", fetch: fetchFn as unknown as typeof fetch }),
  };
}

const AREA = (id: string) => ({ id, name: id, floor: null, short_name: id, review: false, hidden: false, lights: null, lights_exclude: [], tiles: { "5x2": Array(10).fill(null), "6x3": Array(18).fill(null) }, filled: true, light_entity: true, layout: null, edited: [] });
const text = (areas = ["kitchen"]) => houseText({ ...emptyHouse(), areas: areas.map(AREA) } as never, {});

describe("DriveHouse", () => {
  it("makes its folder and house file once, reads only what changed, finds them on another device", async () => {
    const d = fakeDrive();
    const a = d.house();
    expect(await a.exists()).toBe(false);
    expect(await a.pull()).toBeNull();
    await a.push("one");
    const kinds = [...d.files.values()].map((f) => f.appProperties.rtKind).sort();
    expect(kinds).toEqual(["folder", "house"]);
    expect(await a.pull()).toBeNull(); // (its own write: nothing new)
    const b = d.house();
    expect(await b.exists()).toBe(true);
    expect(await b.pull()).toBe("one");
    expect(await b.pull()).toBeNull();
    await b.push("two");
    expect(await a.pull()).toBe("two");
    // another home's files are another home's
    expect(await d.house("bbbb").exists()).toBe(false);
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
    d.setDown(false);
    const out = new DriveHouse({ token: async () => "expired", home: "aaaa", folderName: "x", fetch: d.fetch });
    await expect(out.pull()).rejects.toMatchObject({ code: "not_allowed" });
    const none = new DriveHouse({ token: async () => Promise.reject(new Error("consent")), home: "aaaa", folderName: "x", fetch: d.fetch });
    await expect(none.pull()).rejects.toMatchObject({ code: "not_allowed" });
  });

  it("a house file deleted in Drive is made again", async () => {
    const d = fakeDrive();
    const a = d.house();
    await a.push("one");
    const house = [...d.files.values()].find((f) => f.appProperties.rtKind === "house")!;
    d.files.delete(house.id);
    expect(await a.pull()).toBeNull();
    await a.push("two");
    expect(await d.house().pull()).toBe("two");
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

  it("signed out of Google: view only, says so", async () => {
    const remote: HouseRemote = {
      pull: () => Promise.reject(new SharedDataError("not_allowed", "consent")),
      push: async () => {},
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
