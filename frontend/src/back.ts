// A phone's Back (Android's back button / gesture, in the app): closes the
// topmost thing open the way a tap would - its Close or Cancel button, else
// a tap beside it (its scrim). One rule for every dialog, picker, menu and
// editor, wherever drawn (the map and photo screens', the editors' own
// shadow roots), so a new dialog needs nothing to support it.

import { t } from "./i18n";

const OVERLAY = '[role="dialog"], [role="alertdialog"], .picker, .menu, .popup';
const SCRIM = "scrim";
const MENU_SCRIM = "menu-scrim";

/** Every element under `root`, its shadow roots' too, in document order. */
function* deep(root: ParentNode): Generator<Element> {
  for (const el of Array.from(root.children)) {
    yield el;
    if (el.shadowRoot) yield* deep(el.shadowRoot);
    yield* deep(el);
  }
}

function shown(el: Element): boolean {
  const e = el as Element & { checkVisibility?: () => boolean };
  if (typeof e.checkVisibility === "function") return e.checkVisibility();
  return el.getClientRects().length > 0; // (WebView before 105)
}

/** Its Close / Cancel: the X icon, or the button's own words. */
function closer(overlay: Element, words: string[], isShown: (el: Element) => boolean): HTMLElement | undefined {
  for (const el of deep(overlay)) {
    if (!(el instanceof HTMLElement) || el.tagName !== "BUTTON" || !isShown(el)) continue;
    const owner = el.closest(OVERLAY);
    if (owner && owner !== overlay) continue; // (a dialog inside it: not its own)
    const label = (el.getAttribute("aria-label") || el.title || "").trim();
    const text = (el.textContent ?? "").trim();
    if (el.querySelector('ha-icon[icon="mdi:close"]') || words.includes(label) || words.includes(text)) return el;
  }
  return undefined;
}

/** The scrim drawn just before it (the tap-beside-it area), if any. */
function scrimOf(overlay: Element): HTMLElement | undefined {
  for (let n = overlay.previousElementSibling; n; n = n.previousElementSibling)
    if (n.classList.contains(SCRIM) || n.classList.contains(MENU_SCRIM)) return n as HTMLElement;
  return undefined;
}

/**
 * Back on the topmost open dialog, picker or menu under `root`: true when
 * there was one (closed - or one that needs an answer, left open: Back
 * never answers for the user), false when nothing is open.
 */
export function closeTopmost(root: ParentNode, isShown: (el: Element) => boolean = shown): boolean {
  let top: Element | undefined;
  for (const el of deep(root)) if (el.matches(OVERLAY) && isShown(el)) top = el;
  if (!top) return false;
  const button = closer(top, [t("common.close"), t("common.cancel")], isShown);
  if (button) button.click();
  else scrimOf(top)?.click();
  return true;
}

/** The open view's own X in its top bar (the map, a photo, the vacuum's
 *  queue): pressed - false when there's none. */
export function closeView(root: ParentNode, isShown: (el: Element) => boolean = shown): boolean {
  for (const el of deep(root))
    if (el.matches(".tools > button.layout") && isShown(el) && el.querySelector('ha-icon[icon="mdi:close"]')) {
      (el as HTMLElement).click();
      return true;
    }
  return false;
}
