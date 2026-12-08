// MIRRORED: custom_components/room_tiles/arealights.py (is_light_group,
// is_display_backlight, lights_by_area, resolve, resolve_all) and
// services.py _area_lights (the toggle) - a change here must be made there
// too, and the other way round.
// Who uses each side: Home Assistant - the integration (Python; the
// dashboard's Area lights dialog lists the lights with lightsByArea); the
// app's Google Home - this file (host/google-doc.ts, app/google-source.ts),
// and the browser demo (demo-hass.ts). (Apple Home: this file too, once it
// comes.)
//
// Area Lights: what an area's lights button switches. Every light in the
// area - its own area, or its device's - except hidden / settings entities,
// light groups (they only repeat lights already there), screens' backlights
// and the area's `lights_exclude`. An area with an override (`lights`: one
// entity, e.g. a light group) switches just that, while it exists; "None"
// (`light_entity` off) has no lights button.

import type { Area, HassEntityEntry, HomeAssistant } from "../types";

type Entry = HassEntityEntry;

/** A light that is a group of other lights (they list their members in `entity_id`). */
export function isLightGroup(hass: HomeAssistant, e: Entry): boolean {
  return e.platform === "group" || Array.isArray(hass.states[e.entity_id]?.attributes?.entity_id);
}

/** A screen's backlight (a wall panel's, a display's): never a room's light.
 *  (The page has no registry `original_name`: the friendly name stands in.) */
export function isDisplayBacklight(hass: HomeAssistant, e: Entry): boolean {
  const names = [e.entity_id, e.name ?? "", hass.states[e.entity_id]?.attributes?.friendly_name ?? ""];
  return names.some((n) => String(n).toLowerCase().includes("backlight"));
}

/** Area id -> its INDIVIDUAL lights (before the area's exclusions), sorted by entity id. */
export function lightsByArea(hass: HomeAssistant): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const e of Object.values(hass.entities ?? {}) as Entry[]) {
    if (!e.entity_id.startsWith("light.") || e.platform === "room_tiles" || e.hidden || e.entity_category) continue;
    if (isLightGroup(hass, e) || isDisplayBacklight(hass, e)) continue;
    const area = e.area_id || (e.device_id ? hass.devices?.[e.device_id]?.area_id : null);
    if (area) (out[area] ??= []).push(e.entity_id);
  }
  for (const v of Object.values(out)) v.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return out;
}

/** What the area's lights button switches: the override, its ticked lights, or nothing ("None"). */
export function resolve(hass: HomeAssistant, area: Area, index: Record<string, string[]>): string[] {
  if (area.lights && (hass.entities?.[area.lights] || hass.states[area.lights])) return [area.lights];
  if (area.light_entity === false) return [];
  const excluded = new Set(area.lights_exclude);
  return (Object.hasOwn(index, area.id) ? index[area.id] : []).filter((e) => !excluded.has(e));
}

/** Every shown area's lights (the feed's `area_lights`). */
export function resolveAll(hass: HomeAssistant, areas: Area[]): Record<string, string[]> {
  const index = lightsByArea(hass);
  return Object.fromEntries(areas.filter((a) => !a.hidden).map((a) => [a.id, resolve(hass, a, index)]));
}

/** The lights button: any on -> all off, else all on. */
export async function toggleAreaLights(hass: HomeAssistant, lights: string[]): Promise<void> {
  if (!lights.length) throw new Error("This area has no lights.");
  const on = lights.some((e) => hass.states[e]?.state === "on");
  // (HA: homeassistant.turn_on / off - here each entity's own domain)
  const byDomain = new Map<string, string[]>();
  for (const e of lights) byDomain.set(e.split(".", 1)[0], [...(byDomain.get(e.split(".", 1)[0]) ?? []), e]);
  await Promise.all([...byDomain].map(([domain, ids]) => hass.callService(domain, on ? "turn_off" : "turn_on", { entity_id: ids })));
}
