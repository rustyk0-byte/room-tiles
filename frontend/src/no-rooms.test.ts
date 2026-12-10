// A home with no rooms at all (a new Google home): the screen says so, and
// in the app its own links (Homes, Sign out...) are there - never a screen
// with no way out.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "lit";
import "./room-tiles-panel";
import { IN_HA, setHost } from "./host/host";

const hass = (areas: Record<string, unknown>) => ({
  states: {},
  areas,
  callService: async () => undefined,
  connection: { subscribeMessage: async () => async () => undefined },
});

async function screen(areas: Record<string, unknown>): Promise<HTMLElement> {
  const panel = document.createElement("room-tiles-panel") as HTMLElement & Record<string, unknown>;
  panel.hass = hass(areas);
  const out = document.createElement("div");
  render((panel as unknown as { _renderNoRooms(): unknown })._renderNoRooms(), out);
  return out;
}

describe("no rooms to show", () => {
  afterEach(() => setHost(IN_HA));

  it("a home with no rooms: says so, nothing to choose; the app's links lead away", async () => {
    const homes = vi.fn();
    setHost({ homeName: "Google Home", menu: () => [{ label: "Full screen", on: false, set() {} }, { icon: "mdi:home-group", label: "Homes", run: homes }] });
    const el = await screen({});
    expect(el.textContent).toContain("This home has no rooms yet");
    expect(el.textContent).toContain("Add rooms in Google Home.");
    expect(el.textContent).not.toContain("Choose rooms");
    const links = [...el.querySelectorAll<HTMLButtonElement>(".screen-btn.secondary")];
    expect(links.map((b) => b.textContent?.trim())).toEqual(["Homes"]); // (switches stay in Settings)
    links[0].click();
    expect(homes).toHaveBeenCalledOnce();
  });

  it("rooms there, none chosen: Choose rooms (inside Home Assistant: no links)", async () => {
    const el = await screen({ office: { area_id: "office", name: "Office" } });
    expect(el.textContent).toContain("No rooms to show");
    expect(el.textContent).toContain("Choose rooms");
    expect(el.querySelector(".screen-btn.secondary")).toBeNull();
  });
});
