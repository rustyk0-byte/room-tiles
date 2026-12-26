// MIRRORED: custom_components/room_tiles/kinds.py infer_kind - a change here
// must be made there too, and the other way round. Both are checked against
// the same cases: tests/vectors/boards.json (tests/test_board_vectors.py,
// read by core/boards.test.ts).
// Who uses each side: Home Assistant - the integration (Python); the app's
// Google Home - this file (core/boards.ts). (Apple Home: this file too, once
// it comes.)

import type { TileKind } from "../types";

const COLOR_MODES = new Set(["hs", "xy", "rgb", "rgbw", "rgbww", "color_temp"]);

/** The tile kind for an entity (undefined: Room Tiles has no tile for it).
 *  Lights: color / dimmable / on-off from their supported color modes. A
 *  sensor with a `tile` attribute is an appliance (the tile contract). */
export function inferKind(entityId: string, attrs: Record<string, any> | null = {}): TileKind | undefined {
  const a = attrs ?? {};
  const domain = entityId.split(".", 1)[0];
  if (domain === "light") {
    const modes: string[] = a.supported_color_modes ?? [];
    if (modes.some((m) => COLOR_MODES.has(m))) return "color_light";
    return modes.includes("brightness") ? "dimmable_light" : "onoff_light";
  }
  if (domain === "sensor") return "tile" in a ? "appliance" : undefined;
  return ({ switch: "switch", input_boolean: "switch", fan: "fan", cover: "cover", lock: "lock", climate: "climate", vacuum: "vacuum", scene: "scene", script: "script", weather: "weather", media_player: "music" } as Record<string, TileKind>)[domain];
}
