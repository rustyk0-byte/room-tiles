import { Auth, ERR_CANNOT_CONNECT, ERR_INVALID_AUTH } from "home-assistant-js-websocket";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addressOrder, browserTokens, displayEntities, findHa, isLocal, socketAtAny, takesSignIn } from "./ha-direct";

/** A stand-in for the browser's WebSocket: HA answers at the addresses in
 *  `answering` (auth_ok, or auth_invalid for "refused"), nothing elsewhere. */
function fakeSockets(answering: Record<string, "ok" | "refused">) {
  const tried: string[] = [];
  class FakeSocket extends EventTarget {
    constructor(public url: string) {
      super();
      tried.push(url);
      const answer = Object.entries(answering).find(([u]) => url.startsWith(u.replace(/^http/, "ws")))?.[1];
      if (answer)
        setTimeout(() => {
          this.dispatchEvent(new Event("open"));
          this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "auth_required" }) }));
        }, 0);
      this.answer = answer;
    }
    answer?: "ok" | "refused";
    send() {
      const type = this.answer === "ok" ? "auth_ok" : "auth_invalid";
      setTimeout(() => this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type, ha_version: "2026.12.0" }) })), 0);
    }
    close() {
      setTimeout(() => this.dispatchEvent(new Event("close")), 0);
    }
  }
  vi.stubGlobal("WebSocket", FakeSocket);
  return tried;
}

const signedIn = () =>
  new Auth({ hassUrl: "http://192.168.1.5:8123", clientId: "c", expires: Date.now() + 3_600_000, refresh_token: "r", access_token: "a", expires_in: 1800 });

describe("HA without HA's page", () => {
  it("finds HA at the first of its usual addresses that answers", async () => {
    const urls = ["http://homeassistant.local:8123", "http://homeassistant.local"];
    const at = (...up: string[]) => (u: string) => Promise.resolve(up.includes(u));
    expect(await findHa(urls, at(urls[1]))).toBe(urls[1]);
    expect(await findHa(urls, at(urls[0], urls[1]))).toBe(urls[0]);
    expect(await findHa(urls, at())).toBeNull();
    expect(await findHa(urls, (u) => (u === urls[0] ? Promise.reject(new Error()) : Promise.resolve(true)))).toBe(urls[1]);
    // HA's own port answering first: no waiting on the other
    expect(await findHa(urls, (u) => (u === urls[0] ? Promise.resolve(true) : new Promise<boolean>(() => {})))).toBe(urls[0]);
  });

  it("HA's display registry becomes hass.entities as HA's frontend gives it", () => {
    const got = displayEntities({
      entity_categories: { 0: "config", 1: "diagnostic" },
      entities: [
        { ei: "light.lamp", di: "dev1", ai: "living_room", pl: "hue" },
        { ei: "sensor.rssi", di: "dev1", ec: 1, hb: true, pl: "esphome" },
        { ei: "light.group" },
      ],
    });
    expect(got["light.lamp"]).toEqual({
      entity_id: "light.lamp",
      device_id: "dev1",
      area_id: "living_room",
      hidden: false,
      entity_category: null,
      platform: "hue",
    });
    expect(got["sensor.rssi"]).toMatchObject({ entity_category: "diagnostic", hidden: true, area_id: null });
    expect(got["light.group"]).toMatchObject({ device_id: null, area_id: null, platform: undefined });
  });

  it("the sign-in is kept in the browser until signed out", async () => {
    const t = browserTokens("test:auth");
    expect(await t.load()).toBeNull();
    const data = { hassUrl: "http://ha:8123", clientId: null, expires: 1, refresh_token: "r", access_token: "a", expires_in: 1800 };
    t.save(data);
    expect(await t.load()).toEqual(data);
    t.save(null);
    expect(await t.load()).toBeNull();
  });

  describe("HA at home or away", () => {
    afterEach(() => vi.unstubAllGlobals());
    const quick = { local: 20, away: 20 };

    it("home network addresses", () => {
      for (const u of ["http://192.168.68.76:8123", "http://10.0.0.2:8123", "http://172.20.1.1", "http://homeassistant.local:8123", "http://homeassistant:8123", "http://[fd00::1]:8123"])
        expect(isLocal(u), u).toBe(true);
      for (const u of ["https://ha.example.com", "https://abc.ui.nabu.casa", "http://100.64.1.2:8123", "http://172.32.0.1", "not an address"])
        expect(isLocal(u), u).toBe(false);
    });

    it("tries the home network's addresses first, then the ones for away, each once", () => {
      expect(
        addressOrder({
          home: "https://ha.example.com",
          away: "https://ha.example.com",
          ha: { internal: "http://192.168.1.5:8123", external: "https://ha.example.com", cloud: "https://x.ui.nabu.casa" },
        }),
      ).toEqual([
        { url: "http://192.168.1.5:8123", local: true },
        { url: "https://ha.example.com", local: false },
        { url: "https://x.ui.nabu.casa", local: false },
      ]);
      expect(addressOrder({ home: "http://ha:8123" })).toEqual([{ url: "http://ha:8123", local: true }]);
    });

    const at = (...urls: string[]) => () => urls.map((url) => ({ url, local: isLocal(url) }));

    it("connects at the first address that answers, and the sign-in moves there", async () => {
      const tried = fakeSockets({ "https://ha.example.com": "ok" });
      const auth = signedIn();
      const socket = socketAtAny(at("http://192.168.1.5:8123", "https://ha.example.com"), quick);
      await socket({ auth, setupRetry: 0, createSocket: socket });
      expect(tried).toEqual(["ws://192.168.1.5:8123/api/websocket", "wss://ha.example.com/api/websocket"]);
      expect(auth.data.hassUrl).toBe("https://ha.example.com");
    });

    it("nowhere answering: can't connect (the library tries again later)", async () => {
      fakeSockets({});
      const socket = socketAtAny(at("http://a:8123", "http://b:8123"), quick);
      await expect(socket({ auth: signedIn(), setupRetry: 0, createSocket: socket })).rejects.toBe(ERR_CANNOT_CONNECT);
    });

    it("another home's HA at the same local address: passed over, ours away takes the sign-in", async () => {
      fakeSockets({ "http://192.168.1.5:8123": "refused", "https://ha.example.com": "ok" });
      const auth = signedIn();
      const socket = socketAtAny(at("http://192.168.1.5:8123", "https://ha.example.com"), quick);
      await socket({ auth, setupRetry: 0, createSocket: socket });
      expect(auth.data.hassUrl).toBe("https://ha.example.com");
    });

    it("refused everywhere that answered: signed out", async () => {
      fakeSockets({ "http://a:8123": "refused" });
      const socket = socketAtAny(at("http://a:8123", "https://b.example.com"), quick);
      await expect(socket({ auth: signedIn(), setupRetry: 0, createSocket: socket })).rejects.toBe(ERR_INVALID_AUTH);
    });

    it("the way back home: only an HA that takes this sign-in counts", async () => {
      fakeSockets({ "http://192.168.1.5:8123": "ok", "http://192.168.9.9:8123": "refused" });
      expect(await takesSignIn(signedIn(), "http://192.168.1.5:8123", 50)).toBe(true);
      expect(await takesSignIn(signedIn(), "http://192.168.9.9:8123", 50)).toBe(false);
      expect(await takesSignIn(signedIn(), "http://192.168.7.7:8123", 50)).toBe(false); // (nothing there)
    });
  });
});
