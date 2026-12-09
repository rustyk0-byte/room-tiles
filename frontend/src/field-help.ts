// A text field's help: a balloon like a tip's, over the field while it has
// focus (clear of a phone's keyboard), there to read while typing. Not a tip:
// it shows every time, with tips switched off too. Its content is the
// element's children; a tap on it leaves the focus in the field (a link in
// it still opens).
import { LitElement, css, html, type TemplateResult } from "lit";
import { balloonCss, placeInView } from "./tips";

export class RtFieldHelp extends LitElement {
  /** the field it's about */
  anchor?: Element;
  private _frame = 0;
  private _place = "";

  connectedCallback(): void {
    super.connectedCallback();
    this._frame = requestAnimationFrame(this._track);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    cancelAnimationFrame(this._frame);
  }

  /** follows the field every frame (the menu scrolls, the keyboard opens) */
  private _track = (): void => {
    const box = this.renderRoot?.querySelector<HTMLElement>(".balloon");
    const safe = this.renderRoot?.querySelector(".safe");
    if (box && safe && this.anchor?.isConnected) {
      const p = placeInView(this.anchor.getBoundingClientRect(), box.offsetWidth, box.offsetHeight, safe.getBoundingClientRect(), true);
      const key = `${p.left},${p.top},${p.below},${p.arrow}`;
      if (key !== this._place) {
        this._place = key;
        box.style.left = `${p.left}px`;
        box.style.top = `${p.top}px`;
        box.style.setProperty("--arrow", `${p.arrow}px`);
        box.classList.toggle("below", p.below);
        box.classList.add("placed");
      }
    }
    this._frame = requestAnimationFrame(this._track);
  };

  render(): TemplateResult {
    return html`<div class="safe"></div>
      <div class="balloon" role="note" @mousedown=${(e: Event) => e.preventDefault()}><slot></slot></div>`;
  }

  static styles = [
    balloonCss,
    css`
      :host {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 1000; /* above the menu it's in */
      }
      ::slotted(*) {
        margin: 0;
      }
    `,
  ];
}

if (!customElements.get("rt-field-help")) customElements.define("rt-field-help", RtFieldHelp);
