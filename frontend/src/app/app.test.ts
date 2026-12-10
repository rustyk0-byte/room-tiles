import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HA_ID, addressLabel, homeLine, shownName, cleanAddress, haAt, haHomeKey, haKey, haServerId, homesOffered, newHomes, withHome, withoutHome, type HomeSource, type SavedHome } from "./app";

const ROOT = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("the app's page", () => {
  it("takes HA's address as people type it", () => {
    expect(cleanAddress(" homeassistant.local:8123/ ")).toBe("http://homeassistant.local:8123");
    expect(cleanAddress("https://my.example.com//")).toBe("https://my.example.com");
    expect(cleanAddress("HTTP://192.168.1.5:8123")).toBe("HTTP://192.168.1.5:8123");
  });

  it("offers Home Assistant first, then each smart home the platform brings", () => {
    const source = {} as HomeSource;
    expect(homesOffered({})).toEqual(["ha"]);
    expect(homesOffered({ homes: { google: source } })).toEqual(["ha", "google"]);
    expect(homesOffered({ homes: { apple: source, google: source } })).toEqual(["ha", "google", "apple"]);
  });

  it("the app's id and sign-in link are the same everywhere (else HA won't hand it a sign-in)", () => {
    const ids = read("app/src/ids.ts");
    const appId = /APP_ID = "([^"]+)"/.exec(ids)![1];
    const clientId = /CLIENT_ID = "([^"]+)"/.exec(ids)![1];
    expect(JSON.parse(read("app/capacitor.config.json")).appId).toBe(appId);
    expect(read("app/android/app/src/main/res/values/strings.xml")).toContain(`<string name="custom_url_scheme">${appId}</string>`);
    // the site's client page (served at CLIENT_ID) names the link
    expect(clientId).toBe("https://rustyk0-byte.github.io/room-tiles/app/");
    expect(read("tools/site/app/index.html")).toContain(`<link rel="redirect_uri" href="${appId}://auth-callback" />`);
    expect(read("app/android/app/src/main/AndroidManifest.xml")).toContain('android:scheme="@string/custom_url_scheme" android:host="auth-callback"');
  });

  it("keeps the homes on this device: one entry per home, names kept up to date", () => {
    const ha: SavedHome = { kind: "ha", id: "ha", name: "Home Assistant" };
    const lake: SavedHome = { kind: "google", id: "s1", name: "Lake House" };
    let list = withHome([], ha);
    list = withHome(list, lake);
    list = withHome(list, { ...ha, name: "Our House" });
    expect(list).toEqual([{ ...ha, name: "Our House" }, lake]);
    expect(withoutHome(list, { kind: "google", id: "s1" })).toEqual([{ ...ha, name: "Our House" }]);
    expect(withoutHome(list, { kind: "apple", id: "s1" })).toHaveLength(2);
    // Add a home: the ones shared with Room Tiles that aren't on this device
    const shared = [{ id: "s1", name: "Lake House" }, { id: "s2", name: "City Flat" }];
    expect(newHomes("google", shared, list)).toEqual([{ kind: "google", id: "s2", name: "City Flat" }]);
    expect(newHomes("google", shared.slice(0, 1), list)).toEqual([]);
  });
});

describe("several Home Assistants on one device", () => {
  const ha = (id: string, name = id): SavedHome => ({ kind: "ha", id, name });
  it("the first keeps the plain keys; others their own", () => {
    expect(haKey("ha-auth", HA_ID)).toBe("ha-auth");
    expect(haKey("ha-auth", "k3x9")).toBe("ha-auth@k3x9");
    expect(haHomeKey(HA_ID)).toBeUndefined();
    expect(haHomeKey("k3x9")).toBe("ha:k3x9");
  });

  it("a new one's id: HA_ID while free, else one no home has", () => {
    expect(haServerId([])).toBe(HA_ID);
    expect(haServerId([{ kind: "google", id: HA_ID, name: "x" }])).toBe(HA_ID);
    const ids = ["ha", "a1", "b2"];
    expect(haServerId([ha(HA_ID), ha("a1")], () => ids.shift()!)).toBe("b2");
  });

  it("the user's own name stays when the home's name changes", () => {
    const list = withHome([], { kind: "ha", id: HA_ID, name: "Home" });
    const named = withHome(list, { ...list[0], label: "Lake house" });
    const later = withHome(named, { kind: "ha", id: HA_ID, name: "Home 2" });
    expect(later).toEqual([{ kind: "ha", id: HA_ID, name: "Home 2", label: "Lake house" }]);
    expect(shownName(later[0])).toBe("Lake house");
    expect(shownName(withHome(later, { ...later[0], label: undefined })[0])).toBe("Home 2");
  });

  it("under the name: the home's own name when renamed, and its address", () => {
    const h: SavedHome = { kind: "ha", id: HA_ID, name: "Home" };
    expect(homeLine(h, "homeassistant.local:8123")).toBe("homeassistant.local:8123");
    expect(homeLine({ ...h, label: "Lake house" }, "homeassistant.local:8123")).toBe("Home · homeassistant.local:8123");
    expect(homeLine({ kind: "google", id: "s", name: "Cabin", label: "Flat" })).toBe("Cabin");
    expect(homeLine({ kind: "google", id: "s", name: "Cabin" })).toBeUndefined();
  });

  it("tells them apart by address", () => {
    expect(addressLabel("http://homeassistant.local:8123")).toBe("homeassistant.local:8123");
    expect(addressLabel("https://abc.ui.nabu.casa")).toBe("abc.ui.nabu.casa");
    expect(addressLabel(undefined)).toBeUndefined();
  });

  it("finds the one an address belongs to (any of its addresses)", () => {
    const books: Record<string, unknown> = {
      [HA_ID]: { home: "http://192.168.1.5:8123", ha: { cloud: "https://abc.ui.nabu.casa" } },
      lake: { home: "http://10.0.0.2:8123", away: "https://lake.example.com" },
    };
    const book = (id: string) => (books[id] as never) ?? null;
    const list = [ha(HA_ID), ha("lake"), { kind: "google" as const, id: "s", name: "G" }];
    expect(haAt(list, "http://192.168.1.5:8123/", book)?.id).toBe(HA_ID);
    expect(haAt(list, "https://ABC.ui.nabu.casa", book)?.id).toBe(HA_ID);
    expect(haAt(list, "https://lake.example.com", book)?.id).toBe("lake");
    expect(haAt(list, "http://10.0.0.9:8123", book)).toBeUndefined();
  });
});
