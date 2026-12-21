import { afterEach, describe, expect, it, vi } from "vitest";
import "./panels-page";
import { panelPoint, Rate, type RtRemote } from "./remote-view";

describe("remote control (a developer build)", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("maps a pointer on the picture to the panel's pixels, clamped", () => {
    const box = { left: 100, top: 50, width: 512, height: 300 }; // (1024 x 600 shown at half size)
    expect(panelPoint(box, 1024, 600, 100, 50)).toEqual([0, 0]);
    expect(panelPoint(box, 1024, 600, 356, 200)).toEqual([512, 300]);
    expect(panelPoint(box, 1024, 600, 612, 350)).toEqual([1023, 599]);
    expect(panelPoint(box, 1024, 600, 0, 9999)).toEqual([0, 599]);
    expect(panelPoint({ left: 0, top: 0, width: 0, height: 0 }, 1024, 600, 5, 5)).toEqual([0, 0]);
  });

  it("counts pictures and KB a second over the last 3 seconds", () => {
    const r = new Rate();
    r.add(0, 1024 * 30);
    r.add(1000, 1024 * 30);
    r.add(2000, 1024 * 30);
    expect(r.read(2000)).toEqual({ fps: 1, kb: 30 });
    expect(r.read(4500)).toEqual({ fps: 0.3, kb: 10 });
    expect(r.read(9000)).toEqual({ fps: 0, kb: 0 });
  });

  it("only a developer build's panels page has it", async () => {
    const el = document.createElement("rt-panels") as HTMLElement & { updateComplete: Promise<boolean>; hass: unknown; doc: unknown };
    const panels = [{ device_id: "dev1", name: "Hall", area: null, board: null, running: null, status: "current" }];
    el.hass = { user: { is_admin: true }, callService: async () => {} };
    el.doc = { settings: {}, panel_firmware: { panels, images: [] } };
    document.body.append(el);
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".remote-btn")).toBeNull();
    el.doc = { settings: {}, dev_build: true, panel_firmware: { panels, images: [] } };
    await el.updateComplete;
    const said: boolean[] = [];
    el.addEventListener("remote", (e) => said.push((e as CustomEvent<boolean>).detail));
    el.shadowRoot!.querySelector<HTMLButtonElement>(".remote-btn")!.click();
    await el.updateComplete;
    const view = el.shadowRoot!.querySelector("rt-remote")!;
    expect(view).not.toBeNull();
    // (the dashboard never goes idle while it's open: room-tiles-panel holds it)
    view.dispatchEvent(new CustomEvent("close", { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector("rt-remote")).toBeNull();
    expect(said).toEqual([true, false]);
  });

  it("shows the screen and sends one pointer as a finger", async () => {
    vi.useFakeTimers();
    let onMsg: (m: unknown) => void = () => {};
    const watched: unknown[] = [];
    const sent: unknown[] = [];
    let stopped = false;
    const el = document.createElement("rt-remote") as RtRemote;
    el.hass = {
      connection: {
        subscribeMessage: async (cb: (m: unknown) => void, msg: unknown) => {
          onMsg = cb;
          watched.push(msg);
          return async () => {
            stopped = true;
          };
        },
        sendMessagePromise: async (msg: unknown) => {
          sent.push(msg);
          return {};
        },
      },
    } as never;
    el.panel = "dev1";
    el.name = "Hall";
    document.body.append(el);
    await el.updateComplete;
    await Promise.resolve();
    expect(watched).toEqual([{ type: "room_tiles/remote_watch", panel: "dev1" }]);
    const root = el.shadowRoot!;
    expect(root.querySelector(".msg")!.textContent).toContain("Waiting for the screen");
    onMsg({ connected: true });
    onMsg({ frame: "AAAA", mime: "image/jpeg", w: 1024, h: 600, seq: 1, bytes: 2048 });
    await el.updateComplete;
    const img = root.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    img.getBoundingClientRect = () => ({ left: 0, top: 0, width: 512, height: 300 }) as DOMRect;
    img.setPointerCapture = () => {};
    const ptr = (type: string, x: number, y: number) =>
      img.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }), { isPrimary: true, pointerId: 1 }));
    ptr("pointerdown", 10, 20);
    ptr("pointermove", 20, 20);
    ptr("pointermove", 30, 20); // (within MOVE_MS: only the latest goes)
    await vi.advanceTimersByTimeAsync(60);
    await vi.advanceTimersByTimeAsync(3000); // (held still: said again)
    ptr("pointerup", 30, 20);
    await vi.runOnlyPendingTimersAsync();
    const events = sent.map((m) => (m as { events: unknown[] }).events[0]);
    expect(events).toEqual([
      ["d", 20, 40],
      ["m", 60, 40],
      ["m", 60, 40],
      ["u", 60, 40],
    ]);
    expect(sent.every((m) => (m as { type: string; panel: string }).type === "room_tiles/remote_input")).toBe(true);
    // the panel gone: said, the last picture dimmed
    onMsg({ connected: false });
    await el.updateComplete;
    expect(root.querySelector(".status")!.textContent).toContain("Not connected");
    expect(root.querySelector("img.off")).not.toBeNull();
    el.remove();
    expect(stopped).toBe(true);
  });
});
