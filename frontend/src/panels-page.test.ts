import { describe, expect, it } from "vitest";
import "./panels-page";

describe("rt-panels", () => {
  it("lists no firmware images; Upload firmware is behind More", async () => {
    const el = document.createElement("rt-panels") as HTMLElement & { updateComplete: Promise<boolean>; hass: unknown; doc: unknown };
    el.hass = { user: { is_admin: true }, fetchWithAuth: async () => new Response("{}"), callService: async () => {} };
    el.doc = {
      settings: { auto_update_panels: true },
      panel_firmware: { panels: [], images: [{ board: "elecrow-s3-round-2.1", label: "2026-11-30 11:20 (85bafb)" }] },
    };
    document.body.append(el);
    await el.updateComplete;
    const root = el.shadowRoot!;
    expect(root.textContent).not.toContain("85bafb");
    expect(root.textContent).not.toContain("Upload firmware");
    root.querySelector<HTMLButtonElement>("button.more")!.click();
    await el.updateComplete;
    expect(root.textContent).toContain("Upload firmware");
    el.remove();
  });
});
