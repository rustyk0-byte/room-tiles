import type { Tip } from "./tips";

/** The dashboard's tips, screen by screen (tips.ts shows them). Each tip's
 *  text is the i18n string "tips.<id>"; the balloon points at the anchor.
 *  Each screen's list is in order of importance: a tip for something that
 *  only appears after a step (Insert here) first - it's the next step, and
 *  it takes over from a tip already shown; then what everyone needs
 *  (switching a device, finding a room), then customizing, then the rest. A
 *  tip whose anchor isn't on the screen (no area lights, no photos, a single
 *  map) waits for a screen that has one. A tip used on several screens (the
 *  marker editing tools, Save changes) has one id: seen once, seen. */

export type TipScreen =
  | "tiles"
  | "edit"
  | "menu"
  | "tile-editor"
  | "picker"
  | "map"
  | "popup"
  | "color"
  | "queue"
  | "photo"
  | "photo-edit"
  | "layers"
  | "plan"
  | "areas"
  | "short-names";

export const TIP_SCREENS: TipScreen[] = [
  "tiles",
  "edit",
  "menu",
  "tile-editor",
  "picker",
  "map",
  "popup",
  "color",
  "queue",
  "photo",
  "photo-edit",
  "layers",
  "plan",
  "areas",
  "short-names",
];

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
function firstShown(root: ParentNode | null | undefined, sel: string): Element | null {
  for (const el of root?.querySelectorAll(sel) ?? []) {
    const r = el.getBoundingClientRect();
    if (r.width && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight) return el;
  }
  return null;
}

/** The roller tip's words for the tile it points at (rules.ts rollerSpec:
 *  which kinds have a roller) - "temperature" on a light would read as its
 *  color temperature. */
export const ROLLER_TIPS: Record<string, string> = {
  dimmable_light: "tiles.roller_light",
  color_light: "tiles.roller_light",
  fan: "tiles.roller_fan",
  cover: "tiles.roller_cover",
  lock: "tiles.roller_lock",
  climate: "tiles.roller_heat",
  water: "tiles.roller_heat",
};

/** a touch screen held upright: Room Tiles is laid out for landscape */
export const portrait = (): boolean =>
  matchMedia("(orientation: portrait) and (any-pointer: coarse)").matches;

function rollerText(el: Element): string {
  const kind = [...(el.closest(".tile")?.classList ?? [])].find((c) => c.startsWith("kind-"))?.slice(5);
  return ROLLER_TIPS[kind ?? ""] ?? "tiles.roller";
}

/** a Settings menu row, by its icon */
const menuRow = (root: ParentNode, icon: string) => () =>
  deep(root, `.menu .nav ha-icon[icon="${icon}"]`)?.closest(".nav") ?? null;

export function screenTips(screen: TipScreen, root: ParentNode): Tip[] {
  const at = (...path: string[]) => () => deep(root, ...path);
  // a marker on the map / photo shown (rt-map draws them in its own root)
  const marker = (map: string) => () => firstShown(deep(root, map)?.shadowRoot, ".marker");
  // the marker editing tools (the Layer editor and the Photo editor)
  const markerTools = (): Tip[] => [
    { id: "markers.add", anchor: at(".editbar [data-tip=tool-add]") },
    { id: "markers.select", anchor: at(".editbar [data-tip=tool-select]") },
    { id: "save", anchor: at(".editbar [data-tip=save]") },
  ];
  switch (screen) {
    case "tiles":
      return [
        { id: "tiles.landscape", anchor: at(".toolbar"), when: portrait },
        { id: "tiles.switch", anchor: () => firstShown(root, ".grid .tile .sw") },
        { id: "tiles.roller", anchor: () => firstShown(root, ".grid .tile .roller"), text: rollerText },
        { id: "tiles.color", anchor: () => firstShown(root, ".grid .tile .swatch") },
        { id: "tiles.vacuum", anchor: () => firstShown(root, ".grid .tile.kind-vacuum.queue") },
        { id: "tiles.area", anchor: at(".toolbar .area-name") },
        { id: "tiles.map", anchor: at(".toolbar .head-btn[data-tip=map]") },
        { id: "tiles.settings", anchor: at(".toolbar .gear") },
        { id: "tiles.lights", anchor: at(".toolbar .lights") },
        { id: "tiles.photos", anchor: at(".toolbar .head-btn[data-tip=photos]") },
        { id: "tiles.grid", anchor: at(".toolbar .head-btn[data-tip=grid]") },
        { id: "tiles.help", anchor: at(".toolbar [data-tip=help]") },
      ];
    case "edit":
      return [
        { id: "edit.tile", anchor: () => firstShown(root, ".grid .edit-overlay") },
        { id: "edit.done", anchor: at(".toolbar .done") },
        { id: "edit.auto", anchor: at(".toolbar [data-tip=auto]") },
      ];
    case "menu":
      return [
        { id: "menu.tile_editor", anchor: menuRow(root, "mdi:view-grid-outline") },
        { id: "menu.map_editor", anchor: menuRow(root, "mdi:pencil-ruler") },
        { id: "menu.layer_editor", anchor: menuRow(root, "mdi:layers-edit") },
        { id: "menu.photo_editor", anchor: menuRow(root, "mdi:image-edit-outline") },
        { id: "menu.areas", anchor: menuRow(root, "mdi:floor-plan") },
        // (the app's Homes row)
        { id: "menu.homes", anchor: menuRow(root, "mdi:home-group") },
      ];
    case "tile-editor":
      return [
        { id: "editor.search", anchor: at("rt-tile-editor", ".search input") },
        { id: "editor.specials", anchor: at("rt-tile-editor", ".specials") },
        { id: "editor.short_name", anchor: at("rt-tile-editor", ".group.current .link") },
      ];
    case "picker":
      return [
        { id: "picker.map", anchor: at(".picker .pick.map") },
        // (the app's other homes on this device, below the rooms)
        { id: "picker.homes", anchor: () => firstShown(root, ".picker .pick.home") },
      ];
    case "map":
      return [
        { id: "map.marker", anchor: marker(".mapscreen rt-map") },
        { id: "map.room", anchor: at(".mapscreen .map-title") },
        { id: "map.layers", anchor: at('.mapscreen .navgroup[role=group][data-k^="layers"]') },
        { id: "map.maps", anchor: at('.mapscreen .navgroup[role=group][data-k^="maps"]') },
        { id: "map.back", anchor: at(".mapscreen .toolbar .back") },
        { id: "map.zoom", anchor: at(".mapscreen rt-map", ".zoomwrap") },
      ];
    case "popup":
      return [
        { id: "popup.tile", anchor: at(".popup") },
        { id: "popup.groups", anchor: at(".popup .popup-tag") },
      ];
    case "color":
      return [
        { id: "color.ring", anchor: at("rt-color-picker", ".ring") },
        { id: "color.tabs", anchor: at("rt-color-picker", ".tabs") },
      ];
    case "queue":
      return [
        { id: "queue.rooms", anchor: at(".mapscreen .queue-areas .qchips") },
        { id: "queue.start", anchor: at(".mapscreen .queuebar .pill.primary") },
      ];
    case "photo":
      return [
        { id: "photo.marker", anchor: marker(".photo-frame rt-map") },
        { id: "photo.arrows", anchor: at(".photo-frame .photo-arrow.next") },
        { id: "photo.title", anchor: at(".mapscreen .map-title") },
      ];
    case "photo-edit":
      return [
        // (first: only there after a tap on the photo - the next step)
        { id: "markers.insert", anchor: at("[data-tip=insert]") },
        { id: "photo.take", anchor: at(".mapscreen [data-tip=take-photo]") },
        { id: "photo.add", anchor: at(".mapscreen [data-tip=add-photo]") },
        ...markerTools(),
        { id: "photo.settings", anchor: at(".editbar [data-tip=photo-settings]") },
      ];
    case "layers":
      return [
        // (first: only there after a tap on the map - the next step)
        { id: "markers.insert", anchor: at("[data-tip=insert]") },
        { id: "layers.pick", anchor: at(".editbar select") },
        ...markerTools(),
      ];
    case "plan": {
      const plan = (sel: string) => at("rt-plan-editor", sel);
      return [
        // (first: only there once a room is selected)
        { id: "plan.label", anchor: () => firstShown(deep(root, "rt-plan-editor")?.shadowRoot, ".label-handle") },
        { id: "plan.room", anchor: plan(".bar [data-tip=tool-zone]") },
        { id: "plan.picture", anchor: plan(".bar [data-tip=tool-picture]") },
        { id: "plan.select", anchor: plan(".bar [data-tip=tool-select]") },
        { id: "plan.wall", anchor: plan(".bar [data-tip=tool-wall]") },
        { id: "save", anchor: plan(".bar [data-tip=save]") },
        { id: "plan.undo", anchor: plan(".bar [data-tip=undo]") },
        { id: "plan.new", anchor: plan(".top [data-tip=new]") },
        { id: "plan.settings", anchor: plan(".top [data-tip=settings]") },
      ];
    }
    case "areas":
      return [
        { id: "areas.show", anchor: at("rt-area-settings", ".area .show") },
        { id: "areas.order", anchor: at("rt-area-settings", ".area .side .mini:not([disabled])") },
        { id: "areas.lights", anchor: at("rt-area-settings", ".area .side .lights") },
      ];
    case "short-names":
      return [{ id: "short.row", anchor: at("rt-short-names", "button.row") }];
  }
}
