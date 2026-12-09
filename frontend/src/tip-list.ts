import type { Tip } from "./tips";

/** The dashboard's tips, screen by screen (tips.ts shows them). Each tip's
 *  text is the i18n string "tips.<id>"; the balloon points at the anchor, in
 *  the order listed here. A tip whose anchor isn't on the screen (no area
 *  lights, no photos, a single map) waits for a screen that has one. */

export type TipScreen = "tiles" | "edit" | "menu" | "tile-editor" | "map";

/** The first element matching each selector in turn, going into the shadow
 *  root of each match before the next one: deep(root, "rt-map", ".zoomwrap"). */
export function deep(root: ParentNode | null | undefined, ...path: string[]): Element | null {
  let at: ParentNode | null | undefined = root;
  let el: Element | null = null;
  for (const [i, sel] of path.entries()) {
    el = at?.querySelector(sel) ?? null;
    if (!el) return null;
    if (i < path.length - 1) at = el.shadowRoot;
  }
  return el;
}

/** The first match that's inside the visible part of the window (a tile
 *  grid scrolls: the first tile with a switch may be off to the side). */
function firstShown(root: ParentNode, sel: string): Element | null {
  for (const el of root.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight) return el;
  }
  return null;
}

export function screenTips(screen: TipScreen, root: ParentNode): Tip[] {
  const at = (...path: string[]) => () => deep(root, ...path);
  switch (screen) {
    case "tiles":
      return [
        { id: "tiles.switch", anchor: () => firstShown(root, ".grid .tile .sw") },
        { id: "tiles.roller", anchor: () => firstShown(root, ".grid .tile .roller") },
        { id: "tiles.area", anchor: at(".toolbar .area-name") },
        { id: "tiles.lights", anchor: at(".toolbar .lights") },
        { id: "tiles.map", anchor: at(".toolbar .head-btn[data-tip=map]") },
        { id: "tiles.grid", anchor: at(".toolbar .head-btn[data-tip=grid]") },
        { id: "tiles.photos", anchor: at(".toolbar .head-btn[data-tip=photos]") },
        { id: "tiles.settings", anchor: at(".toolbar .gear") },
        { id: "tiles.help", anchor: at(".toolbar [data-tip=help]") },
      ];
    case "edit":
      return [
        { id: "edit.tile", anchor: () => firstShown(root, ".grid .edit-overlay") },
        { id: "edit.auto", anchor: at(".toolbar [data-tip=auto]") },
        { id: "edit.done", anchor: at(".toolbar .done") },
      ];
    case "menu":
      return [{ id: "menu.editors", anchor: at(".menu .nav") }];
    case "tile-editor":
      return [
        { id: "editor.search", anchor: at("rt-tile-editor", ".search input") },
        { id: "editor.specials", anchor: at("rt-tile-editor", ".specials") },
      ];
    case "map":
      return [
        {
          id: "map.marker",
          anchor: () => {
            const map = deep(root, "rt-map")?.shadowRoot;
            return map ? firstShown(map, ".marker") : null;
          },
        },
        { id: "map.room", anchor: at(".mapscreen .map-title") },
        { id: "map.maps", anchor: at('.mapscreen .navgroup[role=group][data-k^="maps"]') },
        { id: "map.layers", anchor: at('.mapscreen .navgroup[role=group][data-k^="layers"]') },
        { id: "map.zoom", anchor: at("rt-map", ".zoomwrap") },
      ];
  }
}
