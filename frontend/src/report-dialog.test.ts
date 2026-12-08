import { describe, expect, it } from "vitest";
import "./report";
import type { HomeAssistant } from "./types";

// The check step never waits forever: a home that can't build the report
// (nothing back) says so.
describe("Check before sending", () => {
  it("nothing back: a message, not Preparing forever", async () => {
    const el = document.createElement("rt-report") as HTMLElement & Record<string, any>;
    el.hass = { connection: { sendMessagePromise: async () => ({}) } } as unknown as HomeAssistant;
    el.kind = "bug";
    await el._check();
    expect(el._error).toBe("The report could not be prepared. Please try again.");
    expect(el._preview).toBeUndefined();
  });
});
