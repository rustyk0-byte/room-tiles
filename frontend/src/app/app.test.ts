import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanAddress, homesOffered, newHomes, withHome, withoutHome, type HomeSource, type SavedHome } from "./app";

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
