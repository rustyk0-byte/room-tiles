// <ha-icon> outside Home Assistant: HA's icon element, as far as the
// dashboard uses it (an "mdi:name" icon, sized by --mdc-icon-size). The page
// that brings it supplies the icons' SVG paths (build-demo.mjs: every icon the
// dashboard's code and the home's data name, from @mdi/js).

/** Defines <ha-icon> with these icons ("mdi:close" -> its SVG path), unless
 *  the page has one already (inside HA: HA's own). */
export function defineIcons(paths: Record<string, string>): void {
  if (customElements.get("ha-icon")) return;
  class StandaloneIcon extends HTMLElement {
    static observedAttributes = ["icon"];
    private _icon = "";

    get icon(): string {
      return this._icon;
    }
    set icon(v: string) {
      this._icon = v ?? "";
      this._draw();
    }
    attributeChangedCallback(_n: string, _o: string | null, v: string | null): void {
      this.icon = v ?? "";
    }
    connectedCallback(): void {
      this._draw();
    }
    private _draw(): void {
      const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
      const path = paths[this._icon] ?? "";
      root.innerHTML =
        `<style>:host{display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;` +
        `width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px)}svg{width:100%;height:100%;fill:currentColor}</style>` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"></path></svg>`;
    }
  }
  customElements.define("ha-icon", StandaloneIcon);
}
