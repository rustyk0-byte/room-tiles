import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { t } from "./i18n";

/** Tips: short balloons that point at a button or a tile the first time a
 *  screen shows it - "tutorial mode". Each tip shows once on this device
 *  (Settings: Tips off / show them again).
 *
 *  A screen offers its tips (offerTips) while it is open and takes them back
 *  (dropTips) when it closes. The balloon (<rt-tips>, drawn once by the
 *  panel, above everything) shows the first tip not yet seen whose anchor is
 *  on the screen and not covered by anything - so a screen's tips wait while
 *  a dialog or a menu is over it, and the screen on top gets its say first.
 *  A tip whose anchor isn't there now is skipped, not used up. */

export interface Tip {
  /** "<screen>.<what>"; its text is the i18n string "tips.<id>" */
  id: string;
  /** what the balloon points at (undefined / null: not on the screen now) */
  anchor: () => Element | null | undefined;
  /** its words depend on what it points at (a roller on a light: brightness,
   *  on a thermostat: temperature): "tips.<text(anchor)>" - still one tip */
  text?: (anchor: Element) => string;
  /** only while this holds (the device held upright): offered when true,
   *  taken down when it stops - still waiting, it comes back */
  when?: () => boolean;
}

const STORE_OFF = "room-tiles:tips-off";
const STORE_SEEN = "room-tiles:tips-seen";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode etc.: not remembered */
  }
}

/** The tips' state on this device, and the screens' offers. Newest offer
 *  first: the screen opened last is the one on top. */
export class TipStore {
  private _screens: [string, Tip[]][] = [];
  private _seen: Set<string>;
  private _off: boolean;
  private _listeners = new Set<() => void>();

  constructor() {
    this._off = read(STORE_OFF) === "1";
    let seen: unknown = [];
    try {
      seen = JSON.parse(read(STORE_SEEN) ?? "[]");
    } catch {
      /* a broken list: start over */
    }
    this._seen = new Set(Array.isArray(seen) ? seen.filter((s) => typeof s === "string") : []);
  }

  get on(): boolean {
    return !this._off;
  }

  set on(on: boolean) {
    this._off = !on;
    write(STORE_OFF, on ? null : "1");
    this._changed();
  }

  /** Any tip seen (Settings offers "Show tips again"). */
  get anySeen(): boolean {
    return this._seen.size > 0;
  }

  seen(id: string): boolean {
    return this._seen.has(id);
  }

  markSeen(id: string): void {
    if (this._seen.has(id)) return;
    this._seen.add(id);
    write(STORE_SEEN, JSON.stringify([...this._seen]));
    this._changed();
  }

  /** Every tip again (and tips on). */
  reset(): void {
    this._seen.clear();
    write(STORE_SEEN, null);
    this.on = true;
  }

  offer(screen: string, tips: Tip[]): void {
    const was = this._screens.find(([s]) => s === screen);
    if (was) {
      was[1] = tips; // (same place: an update isn't a new screen on top)
    } else {
      this._screens.unshift([screen, tips]);
      this._changed();
    }
  }

  drop(screen: string): void {
    const n = this._screens.length;
    this._screens = this._screens.filter(([s]) => s !== screen);
    if (this._screens.length !== n) this._changed();
  }

  /** The tips waiting, in order: the top screen's first. Nothing when off.
   *  `scope`: only screens whose name starts with it (a balloon's own). */
  waiting(scope = ""): Tip[] {
    if (this._off) return [];
    return this._screens.flatMap(([s, tips]) => (s.startsWith(scope) ? tips.filter((tip) => !this._seen.has(tip.id)) : []));
  }

  /** The tip to show now: the first waiting one whose anchor is visible. */
  next(visible: (el: Element) => boolean, scope = ""): { tip: Tip; el: Element } | undefined {
    for (const tip of this.waiting(scope)) {
      if (tip.when && !tip.when()) continue;
      const el = tip.anchor();
      if (el && el.isConnected && visible(el)) return { tip, el };
    }
    return undefined;
  }

  listen(fn: () => void): () => void {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  private _changed(): void {
    for (const fn of this._listeners) fn();
  }
}

let store: TipStore | undefined;

/** This device's tips (made on first use - reads localStorage). */
export function tips(): TipStore {
  return (store ??= new TipStore());
}

/** (tests) start over: a fresh store, read from localStorage again */
export function resetTipStore(): void {
  store = undefined;
}

export function offerTips(screen: string, list: Tip[]): void {
  tips().offer(screen, list);
}

export function dropTips(screen: string): void {
  tips().drop(screen);
}

/** The element drawn at a point, inside shadow roots too. */
function deepHit(x: number, y: number): Element | null {
  let root: Document | ShadowRoot = document;
  let hit: Element | null = null;
  for (;;) {
    const el: Element | null = root.elementFromPoint(x, y);
    if (!el || el === hit) return hit;
    hit = el;
    if (!el.shadowRoot) return el;
    root = el.shadowRoot;
  }
}

/** a inside b (or b itself), across shadow roots */
function within(a: Node | null, b: Element): boolean {
  for (let n: Node | null = a; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) {
    if (n === b) return true;
  }
  return false;
}

/** On the screen, big enough to point at, and not under anything (a
 *  dialog, a menu, a scrim). The balloon itself doesn't count. */
export function anchorVisible(el: Element, balloon?: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
  const hit = deepHit(x, y);
  if (!hit) return false;
  return within(hit, el) || (!!balloon && within(hit, balloon));
}

const CHECK_MS = 300; // looking for a tip to show (and whether the shown one's anchor is still there)
const SETTLE_MS = 700; // a new screen settles (opens, lays out) before its first tip

export interface BalloonPlace {
  left: number;
  top: number;
  below: boolean; // the balloon under its anchor (else above)
  arrow: number; // the arrow's x, from the balloon's left
}

/** Where a balloon of w x h goes for an anchor rect, inside a view of vw x vh
 *  (margin m): under the anchor when it fits (above: over it first - a text
 *  field's help, clear of a phone's keyboard), else the other side, else
 *  whichever side has more room; centered on the anchor, kept inside the view. */
export function placeBalloon(
  a: { left: number; top: number; width: number; height: number },
  w: number,
  h: number,
  vw: number,
  vh: number,
  m = 8,
  gap = 12,
  above = false,
): BalloonPlace {
  const roomBelow = vh - (a.top + a.height) - gap - m;
  const roomAbove = a.top - gap - m;
  const below = above
    ? roomAbove < h && (roomBelow >= h || roomBelow > roomAbove)
    : roomBelow >= h || (roomAbove < h && roomBelow >= roomAbove);
  const top = below ? Math.min(a.top + a.height + gap, vh - m - h) : Math.max(a.top - gap - h, m);
  const cx = a.left + a.width / 2;
  const left = Math.max(m, Math.min(cx - w / 2, vw - m - w));
  const arrow = Math.max(16, Math.min(cx - left, w - 16));
  return { left, top, below, arrow };
}

/** placeBalloon inside the screen's safe area (clear of a phone's notch,
 *  rounded corners and home bar): view = the .safe box's rect. */
export function placeInView(
  a: { left: number; top: number; width: number; height: number },
  w: number,
  h: number,
  view: { left: number; top: number; width: number; height: number },
  above = false,
): BalloonPlace {
  const anchor = { left: a.left - view.left, top: a.top - view.top, width: a.width, height: a.height };
  const p = placeBalloon(anchor, w, h, view.width, view.height, 8, 12, above);
  return { ...p, left: p.left + view.left, top: p.top + view.top };
}

/** A tip's balloon, its arrow toward its anchor (also a text field's help: field-help.ts). */
export const balloonCss = css`
    /* the screen minus a phone's notch, rounded corners and home bar */
    .safe {
      position: fixed;
      top: env(safe-area-inset-top, 0px);
      right: env(safe-area-inset-right, 0px);
      bottom: env(safe-area-inset-bottom, 0px);
      left: env(safe-area-inset-left, 0px);
      visibility: hidden;
      pointer-events: none;
    }
    .balloon {
      position: fixed;
      left: 0;
      top: 0;
      width: min(300px, calc(100vw - 16px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
      box-sizing: border-box;
      padding: 12px 14px 10px;
      border-radius: 14px;
      background: var(--rt-dialog, #222);
      color: var(--rt-text, #fff);
      border: 2px solid var(--rt-accent, #03a9f4);
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
      line-height: 1.4;
      pointer-events: auto;
      visibility: hidden; /* until placed (its size measured first) */
    }
    .balloon.placed {
      visibility: visible;
    }
    /* the arrow: a square turned 45°, half under the balloon's edge */
    .balloon::before {
      content: "";
      position: absolute;
      left: calc(var(--arrow, 50%) - 8px);
      bottom: -9px;
      width: 14px;
      height: 14px;
      background: inherit;
      border: inherit;
      border-width: 0 2px 2px 0;
      transform: rotate(45deg);
    }
    .balloon.below::before {
      bottom: auto;
      top: -9px;
      border-width: 2px 0 0 2px;
    }
`;

/** The balloon: drawn once by the panel, over everything. */
export class RtTips extends LitElement {
  static properties = { _shown: { state: true }, scope: { type: String } };
  /** the screens this balloon shows tips for (their names start with it):
   *  the dashboard's ("panel:"), or the app page's own screens ("app:") */
  scope = "panel:";
  private _shown?: { tip: Tip; el: Element };
  private _timer?: ReturnType<typeof setInterval>;
  private _frame = 0;
  private _since = 0; // when the waiting list last changed (a new screen)
  private _unlisten?: () => void;
  private _place?: BalloonPlace;

  connectedCallback(): void {
    super.connectedCallback();
    this._unlisten = tips().listen(() => {
      this._since = Date.now();
      this._check();
    });
    this._since = Date.now();
    this._timer = setInterval(() => this._check(), CHECK_MS);
    // a tap on the thing a tip points at: that tip has done its job
    addEventListener("pointerdown", this._onDown, true);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this._unlisten?.();
    clearInterval(this._timer);
    cancelAnimationFrame(this._frame);
    removeEventListener("pointerdown", this._onDown, true);
  }

  private _onDown = (e: Event): void => {
    const shown = this._shown;
    if (shown && e.composedPath().includes(shown.el)) {
      tips().markSeen(shown.tip.id);
      this._hide();
    }
  };

  private _check(): void {
    const store = tips();
    const shown = this._shown;
    if (shown) {
      // still waiting, still there and uncovered: stays - unless a more
      // important tip's target just appeared (Insert here after a tap on the
      // photo): that one goes first, this one comes back later
      if (
        store.waiting(this.scope).includes(shown.tip) &&
        (shown.tip.when?.() ?? true) &&
        shown.el.isConnected &&
        anchorVisible(shown.el, this)
      ) {
        const first = store.next((el) => anchorVisible(el, this), this.scope);
        if (!first || first.tip === shown.tip) return;
        this._hide();
        this._shown = first;
        this._track();
        return;
      }
      this._hide();
    }
    if (Date.now() - this._since < SETTLE_MS || !store.waiting(this.scope).length) return;
    const next = store.next((el) => anchorVisible(el, this), this.scope);
    if (next) {
      this._shown = next;
      this._track();
    }
  }

  private _hide(): void {
    this._shown = undefined;
    this._place = undefined;
    cancelAnimationFrame(this._frame);
  }

  /** follows its anchor every frame while shown (a scroll, a resize) */
  private _track = (): void => {
    const shown = this._shown;
    const box = this.renderRoot?.querySelector<HTMLElement>(".balloon");
    const safe = this.renderRoot?.querySelector(".safe");
    if (!shown) return;
    if (box && safe) {
      const p = placeInView(shown.el.getBoundingClientRect(), box.offsetWidth, box.offsetHeight, safe.getBoundingClientRect());
      const was = this._place;
      if (!was || was.left !== p.left || was.top !== p.top || was.below !== p.below || was.arrow !== p.arrow) {
        this._place = p;
        box.style.left = `${p.left}px`;
        box.style.top = `${p.top}px`;
        box.style.setProperty("--arrow", `${p.arrow}px`);
        box.classList.toggle("below", p.below);
        box.classList.add("placed");
      }
    }
    this._frame = requestAnimationFrame(this._track);
  };

  private _gotIt(): void {
    if (this._shown) tips().markSeen(this._shown.tip.id);
    this._hide();
    this._since = Date.now() - SETTLE_MS + 250; // the next one after a moment
  }

  private _off(): void {
    tips().on = false;
    this._hide();
  }

  render(): TemplateResult | typeof nothing {
    const shown = this._shown;
    if (!shown) return nothing;
    return html`<div class="safe"></div>
      <div class="balloon" role="dialog" aria-live="polite" aria-label=${t("tips.title")}>
      <div class="text">${t(`tips.${shown.tip.text?.(shown.el) ?? shown.tip.id}`)}</div>
      <div class="buttons">
        <button class="off" @click=${() => this._off()}>${t("tips.off")}</button>
        <button class="ok" @click=${() => this._gotIt()}>${t("tips.got_it")}</button>
      </div>
    </div>`;
  }

  static styles = [
    balloonCss,
    css`
    :host {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 1000; /* above every screen, dialog and menu */
    }
    .buttons {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 8px;
    }
    button {
      font: inherit;
      color: inherit;
      cursor: pointer;
      min-height: 48px; /* a finger's size, a small phone too */
      padding: 6px 16px;
      border-radius: 20px;
      border: none;
      background: none;
    }
    .off {
      color: var(--rt-text-secondary, #aaa);
      font-size: 0.88rem;
    }
    .ok {
      background: var(--rt-accent, #03a9f4);
      color: var(--rt-on-accent, #fff);
      font-weight: 600;
    }
  `,
  ];
}

if (!customElements.get("rt-tips")) customElements.define("rt-tips", RtTips);
