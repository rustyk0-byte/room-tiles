import { afterEach, describe, expect, it, vi } from "vitest";

// The app's own connection to HA (ha-direct.ts connectHass): back from the
// background, the socket may be dead without knowing it - `connected` goes
// false until HA answers a ping; no answer: connect again, in step once the
// states come.
const fake = vi.hoisted(() => ({
  conn: undefined as any,
  onStates: undefined as ((s: unknown) => void) | undefined,
}));
vi.mock("home-assistant-js-websocket", async (orig) => ({
  ...(await orig<object>()),
  createConnection: async () => fake.conn,
  getUser: async () => ({ is_admin: true }),
  subscribeEntities: (_c: unknown, cb: (s: unknown) => void) => {
    fake.onStates = cb;
    cb({});
    return () => {};
  },
  subscribeConfig: () => () => {},
  subscribeServices: () => () => {},
}));

import { connectHass } from "./ha-direct";
import type { HomeAssistant } from "../types";

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("back from the background", () => {
  afterEach(() => {
    vi.useRealTimers();
    setHidden(false);
  });

  const connect = async (ping: () => Promise<void>) => {
    const listeners: Record<string, (() => void)[]> = {};
    fake.conn = {
      connected: true,
      addEventListener: (e: string, fn: () => void) => (listeners[e] ??= []).push(fn),
      sendMessagePromise: async () => ({}),
      subscribeEvents: async () => () => {},
      ping: vi.fn(ping),
      reconnect: vi.fn(),
      close: () => {},
    };
    let hass: HomeAssistant | undefined;
    const c = await connectHass({} as never, (h) => (hass = h));
    return { c, now: () => hass!, listeners };
  };

  it("HA answers the ping: in step again; no answer: connects again, in step once the states come", async () => {
    vi.useFakeTimers();
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => (queueMicrotask(() => cb(0)), 1));
    const a = await connect(async () => {});
    expect(a.now().connected).toBe(true);
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(fake.conn.ping).toHaveBeenCalled();
    expect(a.now().connected).toBe(true);
    a.c.close();

    const b = await connect(() => new Promise(() => {})); // (a dead socket: never answers)
    setHidden(true);
    vi.advanceTimersByTime(60_000);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(b.now().connected).toBe(false); // (the stopwatch, past a usual moment)
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fake.conn.reconnect).toHaveBeenCalledWith(true);
    fake.onStates!({}); // (connected again: the states)
    await vi.advanceTimersByTimeAsync(1);
    expect(b.now().connected).toBe(true);
    b.c.close();

    // a short trip away: no check
    const c = await connect(async () => {});
    setHidden(true);
    vi.advanceTimersByTime(1_000);
    setHidden(false);
    expect(fake.conn.ping).not.toHaveBeenCalled();
    c.c.close();
    raf.mockRestore();
  });
});
