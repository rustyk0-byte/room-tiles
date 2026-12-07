import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startApp, type HomeSource } from "./app";

// A smart home set up on this device before, whose access is gone (signed out
// on the device, a new password): the app asks to sign in again - with a way
// to another smart home - instead of starting over at the choice.
describe("a smart home whose access is gone", () => {
  beforeEach(() => {
    const page = readFileSync(join(__dirname, "..", "..", "..", "app", "index.html"), "utf8");
    document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(page)![1].replace(/<img[^>]*>|<script[\s\S]*?<\/script>/g, ""); // (nothing to load here)
    localStorage.clear();
    localStorage.setItem("room-tiles:app-home", JSON.stringify("google"));
  });

  const source = (setUp: () => Promise<boolean>): HomeSource => ({
    staticBase: "static",
    ready: async () => false,
    setUp,
    connect: async () => ({ close() {} }),
    leave: async () => {},
  });
  const visible = () => [...document.querySelectorAll<HTMLElement>("[data-screen]")].find((el) => !el.hidden)!.id;
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("asks to sign in again; Sign in runs the sign-in, leaving it comes back here", async () => {
    let asked = 0;
    await startApp({ homes: { google: source(async () => (asked++, false)) } } as any, {});
    expect(visible()).toBe("app-status");
    const status = document.getElementById("app-status")!;
    expect(status.querySelector(".text")!.textContent).toBe("Please sign in to Google Home again.");
    const [back, again] = [status.querySelector<HTMLButtonElement>(".back")!, status.querySelector<HTMLButtonElement>(".again")!];
    expect(again.textContent).toBe("Sign in");
    expect(back.textContent).toBe("Choose another smart home");
    again.click();
    await settle();
    expect(asked).toBe(1);
    expect(visible()).toBe("app-status"); // (left Google's screens: asked again, not the choice)
    back.click();
    await settle();
    expect(visible()).toBe("app-choose");
  });
});
