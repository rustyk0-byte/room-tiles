"""Keep Room Tiles' areas in step with HA's area registry.

A Room Tiles area IS an HA area. On setup and on every area-registry change:
- names and floors are refreshed from HA;
- areas deleted in HA are removed (their map zones are unlinked);
- new HA areas are added - visible if "include new areas automatically" is on
  (or, on first setup, if the user ticked them), otherwise hidden.
A brand-new install also gets generated maps (one per floor, a square per
visible area).
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import floor_registry as fr

from .mapgen import AreaInfo, FloorInfo, add_area_zone, generate_maps
from .model import Area, RoomTilesData
from .shortnames import suggest


def ha_areas_and_floors(hass: HomeAssistant) -> tuple[list[AreaInfo], list[FloorInfo]]:
    """HA's areas (sorted by floor then name) and floors."""
    floors = [
        FloorInfo(id=f.floor_id, name=f.name, level=f.level)
        for f in fr.async_get(hass).async_list_floors()
    ]
    areas = area_order([AreaInfo(id=a.id, name=a.name, floor=a.floor_id) for a in ar.async_get(hass).async_list_areas()])
    return areas, floors


# MIRRORED: frontend/src/core/boards.ts areaOrder - a change here must be made
# there too (tests/vectors/boards.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - boards.ts. (Apple
# Home: boards.ts too, once it comes.)
def area_order(areas: list[AreaInfo]) -> list[AreaInfo]:
    """Areas in Room Tiles' order: by floor (none last), then by name."""
    return sorted(areas, key=lambda a: (a.floor or "\uffff", a.name.lower()))


def sync_areas(
    hass: HomeAssistant,
    data: RoomTilesData,
    first_setup: dict | None = None,
) -> bool:
    """Bring data.areas in line with HA. `first_setup` = the config flow's
    choices ({"areas": [ids], "auto_add_areas": bool}), used only when the
    document has no areas yet. Returns True if anything changed."""
    ha_areas, floors = ha_areas_and_floors(hass)
    changed, added = sync_area_list(data, ha_areas, first_setup)
    return sync_maps(data, added, floors) or changed


# MIRRORED: frontend/src/core/mapgen.ts syncMaps - a change here must be made
# there too (tests/vectors/house_maps.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - mapgen.ts.
def sync_maps(data: RoomTilesData, added: list[Area], floors: list[FloorInfo]) -> bool:
    """The maps after the areas changed (`added`: the new ones): starter maps
    when there are none, else a new shown area gets a square on its floor's
    generated map. Returns True when there were none (maps made)."""
    if not data.maps:
        visible = [AreaInfo(a.id, a.name, a.floor) for a in data.areas if not a.hidden]
        data.maps = generate_maps(visible, floors)
        return True
    for area in added:
        if area.hidden:
            continue
        target = next(
            (m for m in data.maps if m.generated and m.ha_floor == area.floor), None
        )
        if target is not None:
            add_area_zone(target, AreaInfo(area.id, area.name, area.floor))
    return False


# MIRRORED: frontend/src/core/house.ts syncAreaList - a change here must be made
# there too (tests/vectors/house.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - house.ts. (Apple Home:
# house.ts too, once it comes.)
def sync_area_list(
    data: RoomTilesData,
    ha_areas: list[AreaInfo],
    first_setup: dict | None = None,
    lang: str | None = None,
) -> tuple[bool, list[Area]]:
    """The areas in line with the home's (`ha_areas`, in area_order): removed,
    renamed / moved, new - (anything changed, the new areas). `lang`: short
    names' language (None: HA's)."""
    changed = False
    by_id = {a.id: a for a in ha_areas}

    fresh = not data.areas
    if fresh and first_setup is not None:
        data.settings.auto_add_areas = bool(first_setup.get("auto_add_areas", False))
        chosen = set(first_setup.get("areas") or by_id)
        changed = True
    else:
        chosen = None

    # removed in HA
    gone = {a.id for a in data.areas if a.id not in by_id}
    if gone:
        data.areas = [a for a in data.areas if a.id not in gone]
        for m in data.maps:
            for z in m.zones:
                if z.area in gone:
                    z.area = None
        # (an area's photos go with it - their pictures stay in the folder)
        data.photos = [p for p in data.photos if p.area not in gone]
        for p in data.photos:
            p.tiles = [t for t in p.tiles if t.area not in gone]
            p.pins = [pin for pin in p.pins if data.view(pin.map) is not None]
        changed = True

    # renamed / moved to another floor
    for a in data.areas:
        h = by_id[a.id]
        if (a.name, a.floor) != (h.name, h.floor):
            if a.name != h.name:
                # renamed in HA: a short name suggested from the new name -
                # also one edited by hand (it stays until the next rename)
                a.short_name, a.review = suggest(h.name, lang)
            a.name, a.floor = h.name, h.floor
            changed = True

    # new in HA
    known = {a.id for a in data.areas}
    added: list[Area] = []
    for h in ha_areas:
        if h.id in known:
            continue
        if chosen is not None:
            visible = h.id in chosen
        else:
            visible = fresh or data.settings.auto_add_areas
        short, review = suggest(h.name, lang)
        area = Area(id=h.id, name=h.name, floor=h.floor, hidden=not visible, short_name=short, review=review)
        data.areas.append(area)
        added.append(area)
        changed = True
    return changed, added
