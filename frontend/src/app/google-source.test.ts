import { describe, expect, it, vi } from "vitest";
import { googleSource, type GooglePlugin } from "./google-source";
import type { GoogleHome } from "../host/google-home";

const HOME: GoogleHome = {
  structure: { id: "s", name: "Home" },
  rooms: [{ id: "r", name: "Office" }],
  devices: [{ id: "l", name: "Desk Lamp", roomId: "r", type: "OnOffLight", traits: { onOff: { on: false } } }],
};

/** The native plugin as the page sees it, with a way to fire its events. */
function fakePlugin() {
  const listeners: Record<string, Set<(x?: any) => void>> = { change: new Set(), home: new Set() };
  const plugin = {
    available: async () => ({ available: true }),
    state: async () => ({ granted: true }),
    setUp: async () => ({ granted: true }),
    read: async () => structuredClone(HOME),
    watch: async () => {},
    stop: async () => {},
    command: async () => {},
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
      const home = await googleSource(plugin, "static").connect(() => {}, reopen);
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
