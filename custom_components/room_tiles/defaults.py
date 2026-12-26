"""Default tile boards and map markers - so a new home starts usable, not
empty.

Each area is filled ONCE (`Area.filled`), when it's first shown (an area
hidden in Room Tiles waits): its boards that are completely empty get its
tiles, and its square on a generated map gets a marker. A
board with any tile is never touched, and a board the user empties later
stays empty. Runs once HA has started (every integration's entities known)
and for each new area after that.

A board: the area's lights together ("<Area> Lights", light.py) first when
it has one, then, grouped by
kind - lights (groups first, then colour / dimmable / on-off), thermostats,
fans, covers, locks, switches, then Room Tiles' own tiles (vacuums,
appliances, pool / spa) - each by name. When they don't all fit (5x2: 9-10
slots, 6x3: 17-18), the slots are first DEALT OUT over the kinds - one each
before any kind gets a second, Room Tiles' own tiles first in line - so a
room with 15 lights still shows its fans and locks (pick).
Only what can be a tile (the dashboard's canBeTile rule): never hidden /
disabled / settings entities, nor what Room Tiles' own tiles are made of
(set up, found or ignored).

A board the user never changed (not in `Area.edited`) stays automatic: an
appliance, vacuum or pool / spa set up later is added to it by itself
(place_new - the board is worked out again, so the new tile sits where its
kind goes). A changed board is the user's: the dashboard asks. "Auto
configure" in the tile editor (auto_board) makes a board automatic again.

The map: on a GENERATED map (one per floor, a square per area) each square
gets the area's lights marker - its "<Area> Lights" light, or its only light.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.service import async_get_cached_service_description

from . import arealights, ops, wording
from .const import (
    DOMAIN,
    KIND_APPLIANCE,
    KIND_BLANK,
    KIND_CLIMATE,
    KIND_COLOR_LIGHT,
    KIND_COVER,
    KIND_DIMMABLE_LIGHT,
    KIND_FAN,
    KIND_LOCK,
    KIND_ONOFF_LIGHT,
    KIND_SCENE,
    KIND_SCRIPT,
    KIND_WEATHER,
    KIND_SWITCH,
    KIND_VACUUM,
    KIND_WATER,
    LAYOUT_5X2,
    LAYOUT_6X3,
    LAYOUTS,
)
from .kinds import infer_kind
from .light import area_light_id, wanted
from .model import LAYER_ROOMS, Area, Photo, PhotoTile, RoomTilesData, Tile
from .pool import switch_body, switch_keys, switch_name, switch_uid, tile_name
from .source_device import appliance_source, pool_source, robot_source
from .weather import HOME_WEATHER

# MIRRORED: frontend/src/core/boards.ts (ORDER, TILE_DOMAINS, SHARES, PLACES,
# share, pick, board_order, board_items, default_board, start_layout, and
# tile_item's rule for what can be on a board) - a change here must be made
# there too, and the other way round. Both are checked against the same
# cases: tests/vectors/boards.json (written by tests/test_board_vectors.py,
# read by boards.test.ts).
# Who uses each side: Home Assistant - this integration; the app's Google
# Home - boards.ts. (Apple Home: boards.ts too, once it comes.)
ORDER = [
    KIND_WATER,
    KIND_APPLIANCE,
    KIND_VACUUM,
    KIND_CLIMATE,
    KIND_COLOR_LIGHT,
    KIND_DIMMABLE_LIGHT,
    KIND_ONOFF_LIGHT,
    KIND_FAN,
    KIND_COVER,
    KIND_LOCK,
    KIND_SWITCH,
]
TILE_DOMAINS = {"light", "switch", "input_boolean", "fan", "cover", "lock", "climate", "vacuum"}
LIGHT_KINDS = (KIND_COLOR_LIGHT, KIND_DIMMABLE_LIGHT, KIND_ONOFF_LIGHT)
# when a board can't hold everything, its slots are dealt out over these in
# turn (lights - all three kinds - are one share)
SHARES = [KIND_WATER, KIND_APPLIANCE, KIND_VACUUM, KIND_CLIMATE, "light", KIND_FAN, KIND_COVER, KIND_LOCK, KIND_SWITCH]

# where the chosen tiles sit: lights first, Room Tiles' own tiles (vacuums,
# appliances, pool / spa) last
PLACES = ["light", KIND_CLIMATE, KIND_FAN, KIND_COVER, KIND_LOCK, KIND_SWITCH, KIND_VACUUM, KIND_APPLIANCE, KIND_WATER]

# (entity, kind, full name, is a light group)
Item = tuple[str, str, str, bool]


def share(kind: str) -> str:
    return "light" if kind in LIGHT_KINDS else kind


def pick(items: list[Item], slots: int) -> list[Item]:
    """What fits in `slots`, in board order. Everything if it fits; else the
    slots are dealt out over the kinds in turn (SHARES order: every kind
    present gets one before any gets a second...), so a room with 15 lights
    still shows its fans and locks. Kinds past the slots go without (lowest
    first)."""
    if len(items) <= slots:
        return list(items)
    by: dict[str, list[Item]] = {}
    for it in items:
        by.setdefault(share(it[1]), []).append(it)
    take = dict.fromkeys(by, 0)
    left = slots
    while left:
        dealt = False
        for k in SHARES:
            if left and k in by and take[k] < len(by[k]):
                take[k] += 1
                left -= 1
                dealt = True
        if not dealt:
            break
    chosen = {it[0] for k, its in by.items() for it in its[: take[k]]}
    return [it for it in items if it[0] in chosen]


def board_order(items: list[Item]) -> list[Item]:
    """Where tiles sit: by kind (PLACES - lights first, Room Tiles' own
    last); lights: groups first (one tile, several lights), then colour /
    dimmable / on-off; each by name. (Which tiles make it onto a small board
    is pick's - SHARES order.)"""
    return sorted(items, key=lambda t: (PLACES.index(share(t[1])), not t[3], ORDER.index(t[1]), t[2].lower()))


def profile_sources(data: RoomTilesData, found: dict[str, Any]) -> set[str]:
    """What Room Tiles' own tiles are (or would be) made of - set up, found
    and ignored. (The dashboard's profileSources.)"""
    out: set[str] = set()

    def add(*ids: Any) -> None:
        out.update(i for i in ids if isinstance(i, str) and i)

    appliances = [a.as_dict() for a in data.appliances] + found.get("found", []) + found.get("found_ignored", [])
    for ap in appliances:
        for u in ap.get("units", []):
            add(u.get("status"), u.get("time"))
    pools = [p.as_dict() for p in data.pools] + found.get("pools", []) + found.get("pools_ignored", [])
    for p in pools:
        for b in (p.get("pool"), p.get("spa")):
            if b:
                add(b.get("temp"), b.get("heater"), b.get("pump"), b.get("heater_switch"))
        add(p.get("spa_mode"), p.get("pump"))
    robots = [r.as_dict() for r in data.robots] + found.get("robots", []) + found.get("robots_ignored", [])
    for r in robots:
        add(r.get("vacuum"), r.get("error"))
    return out


def owned_devices(hass: HomeAssistant, data: RoomTilesData, found: dict[str, Any]) -> set[str]:
    """Devices an appliance or vacuum tile stands for (set up, found or
    ignored): their other controls - sabbath mode, child lock, power - are
    the appliance's settings, not tiles of their own on a default board.
    (Pool / spa devices aren't: their lights and circuits are tiles.)"""
    reg = er.async_get(hass)
    ids: set[str] = set()
    appliances = [a.as_dict() for a in data.appliances] + found.get("found", []) + found.get("found_ignored", [])
    for ap in appliances:
        # every unit's own devices - a tile may combine brands (an LG dryer
        # and a Samsung washer, a smart plug): each one's controls count
        ids.update(x for u in ap.get("units", []) for x in (u.get("status"), u.get("time")) if x)
    robots = [r.as_dict() for r in data.robots] + found.get("robots", []) + found.get("robots_ignored", [])
    ids.update(r.get("vacuum") for r in robots if r.get("vacuum"))
    out: set[str] = set()
    for eid in ids:
        e = reg.async_get(eid)
        if e is not None and e.device_id:
            out.add(e.device_id)
    return out


# MIRRORED: frontend/src/picker.ts PICKABLE_DOMAINS - a change here must be made there too.
# (media players: only ever picked by hand - a home can have dozens, the same
# speaker several times - so never on an automatic board nor added to the
# catalog by themselves)
PICKABLE_DOMAINS = TILE_DOMAINS | {"scene", "script", "weather", "media_player"}


def picker_sources(hass: HomeAssistant, data: RoomTilesData, found: dict[str, Any]) -> set[str]:
    """What the tile pickers never offer (the dashboard's profileSources with
    hass): what Room Tiles' own tiles are made of, and every other entity on
    an appliance's or robot vacuum's device - its own controls (their tile
    stands for them) - but lights, and Room Tiles' own entities there."""
    out = profile_sources(data, found)
    devices = owned_devices(hass, data, found)
    if devices:
        for e in er.async_get(hass).entities.values():
            if e.device_id in devices and e.platform != DOMAIN and e.domain != "light":
                out.add(e.entity_id)
    return out


# MIRRORED: frontend/src/picker.ts canBeTile (a tile, not a map marker) + editor.ts
# _kindFor - a change here must be made there too. The panel's tile picker and the
# dashboard's offer the same entities.
def picker_kind(hass: HomeAssistant, data: RoomTilesData, entity: str, sources: set[str]) -> str | None:
    """The tile kind `entity` is offered with in the tile pickers, or None:
    not offered. Any area, a hidden one or none: the tile domains, sensors
    that are tiles (a pool's, the `tile` contract, or catalogued); never
    hidden or settings entities, what Room Tiles' own tiles are made of
    (`sources`, picker_sources), scripts that need inputs, nor Room Tiles'
    area lights."""
    st = hass.states.get(entity)
    if st is None:
        return None
    reg = er.async_get(hass).async_get(entity)
    ours = reg is not None and reg.platform == DOMAIN
    if reg is not None and ((reg.hidden_by and not ours) or reg.entity_category):
        return None
    if entity in sources or needs_inputs(hass, entity):
        return None
    domain = entity.split(".", 1)[0]
    if ours and domain == "light":
        return None  # an area's lights together: the lights button's, never a tile
    entry = data.catalog.get(entity)
    if domain not in PICKABLE_DOMAINS:
        if domain != "sensor":
            return None
        if not (isinstance(st.attributes.get("pool"), str) or "tile" in st.attributes or entry is not None):
            return None
    return entry.kind if entry is not None else infer_kind(entity, dict(st.attributes))


ENTRY_COVERS = ("garage", "gate", "door")


def entry_devices(hass: HomeAssistant) -> set[str]:
    """Devices of garage doors, gates and doors (cover device class): their
    SWITCHES are the opener's settings (learn / pair remotes, toggle-only...),
    not tiles of their own on a default board. Their light and lock stay."""
    out: set[str] = set()
    for e in er.async_get(hass).entities.values():
        if e.domain != "cover" or not e.device_id:
            continue
        cls = e.device_class or e.original_device_class
        if cls is None:
            st = hass.states.get(e.entity_id)
            cls = st.attributes.get("device_class") if st is not None else None
        if cls in ENTRY_COVERS:
            out.add(e.device_id)
    return out


def _area_of(e: er.RegistryEntry, devices: dr.DeviceRegistry) -> str | None:
    if e.area_id:
        return e.area_id
    dev = devices.async_get(e.device_id) if e.device_id else None
    return dev.area_id if dev else None


def tile_kind(hass: HomeAssistant, data: RoomTilesData, e: er.RegistryEntry) -> str | None:
    """Its tile kind, or None if it can't be a tile (canBeTile)."""
    if e.disabled_by or e.hidden_by or e.entity_category:
        return None
    entry = data.catalog.get(e.entity_id)
    if e.domain == "sensor":
        # sensors that are tiles: Room Tiles' own (catalogued) or the `tile` contract
        if entry is not None:
            return entry.kind
        st = hass.states.get(e.entity_id)
        return infer_kind(e.entity_id, dict(st.attributes)) if st and "tile" in st.attributes else None
    if e.domain not in TILE_DOMAINS:
        return None
    if entry is not None:
        return entry.kind
    st = hass.states.get(e.entity_id)
    attrs = dict(st.attributes) if st else {"supported_color_modes": (e.capabilities or {}).get("supported_color_modes")}
    return infer_kind(e.entity_id, attrs)


def _full_name(hass: HomeAssistant, e: er.RegistryEntry) -> str:
    st = hass.states.get(e.entity_id)
    if e.platform == DOMAIN and st is not None and isinstance(st.attributes.get("own_name"), str) and st.attributes["own_name"]:
        # Room Tiles' own: the name it gave it ("Spa Mode") - HA's friendly
        # name has its device's name in front (the dashboard's fullName)
        return st.attributes["own_name"]
    return (st and st.attributes.get("friendly_name")) or e.name or e.original_name or e.entity_id


# MIRRORED (what every smart home has of it): frontend/src/core/boards.ts tileItem
def tile_item(
    hass: HomeAssistant,
    data: RoomTilesData,
    e: er.RegistryEntry,
    sources: set[str],
    owned: frozenset[str] = frozenset(),
    entry: frozenset[str] = frozenset(),
) -> Item | None:
    """What one entity is as a tile of its area's board, or None if a board
    never shows it (area_tiles' rule, also catalog_new's)."""
    if e.entity_id in sources:
        return None
    if e.platform == DOMAIN and e.domain == "light":
        return None  # an area's lights together: first, apart (area_tiles)
    if e.device_id in owned and e.platform != DOMAIN:
        return None  # an appliance's own controls (its tile stands for it)
    if e.device_id in entry and e.domain == "switch":
        return None  # a garage door opener's settings (learn, toggle only...)
    kind = tile_kind(hass, data, e)
    if kind not in ORDER:
        return None
    st = hass.states.get(e.entity_id)
    group = e.domain == "light" and (e.platform == "group" or bool(st and isinstance(st.attributes.get("entity_id"), list)))
    return (e.entity_id, kind, _full_name(hass, e), group)


# scenes and scripts: tiles (one tap), never on an automatic board - but new
# ones join the catalog like devices (catalog_new)
RUN_KINDS = {"scene": KIND_SCENE, "script": KIND_SCRIPT}

# MIRRORED: frontend/src/core/house.ts HOME_KINDS - kinds for the whole home,
# not a room's devices: never on an automatic board, and their entities join
# the catalog whatever their area (weather entities usually have none)
HOME_KINDS = {"weather": KIND_WEATHER}


def home_item(hass: HomeAssistant, e: er.RegistryEntry) -> Item | None:
    """A weather entity as a tile, or None (hidden / settings ones)."""
    kind = HOME_KINDS.get(e.domain)
    if kind is None or e.disabled_by or e.hidden_by or e.entity_category:
        return None
    return (e.entity_id, kind, _full_name(hass, e), False)


def catalog_home_weather(data: RoomTilesData) -> set[str]:
    """Home weather (weather.py HOME_WEATHER: the home's forecast and a sensor
    outside's temperature) into the catalog by itself, once - if the user
    removes it, it stays out. The changed sections."""
    if data.catalog.get(HOME_WEATHER) is not None or HOME_WEATHER in data.catalog.hidden:
        return set()
    name = wording.t("names.home_weather")
    return set(ops.catalog_add(data, HOME_WEATHER, KIND_WEATHER, name, short_name=name, auto=True)[0])


def needs_inputs(hass: HomeAssistant, entity: str) -> bool:
    """A script with a required field can't run from one tap (the
    dashboard's needsInputs - it reads HA's action descriptions)."""
    if not entity.startswith("script."):
        return False
    # A script's action is named after its unique id, which stays the same
    # when the entity id is renamed.
    reg = er.async_get(hass).async_get(entity)
    action = reg.unique_id if reg is not None else entity.split(".", 1)[1]
    desc = async_get_cached_service_description(hass, "script", action) or {}
    fields = desc.get("fields") or {}
    return isinstance(fields, dict) and any(isinstance(f, dict) and f.get("required") for f in fields.values())


def run_item(hass: HomeAssistant, e: er.RegistryEntry) -> Item | None:
    """A scene or script as a tile, or None (hidden / settings ones, scripts
    that need inputs)."""
    kind = RUN_KINDS.get(e.domain)
    if kind is None or e.disabled_by or e.hidden_by or e.entity_category or needs_inputs(hass, e.entity_id):
        return None
    return (e.entity_id, kind, _full_name(hass, e), False)


def area_tiles(
    hass: HomeAssistant,
    data: RoomTilesData,
    area: Area,
    sources: set[str],
    owned: frozenset[str] = frozenset(),
    entry: frozenset[str] = frozenset(),
) -> tuple[Item | None, list[Item]]:
    """The area's "<Area> Lights" light (first on every board, if any) and
    its other tiles in board order."""
    reg = er.async_get(hass)
    devices = dr.async_get(hass)
    found: list[Item] = []
    for e in reg.entities.values():
        if _area_of(e, devices) != area.id:
            continue
        it = tile_item(hass, data, e, sources, owned, entry)
        if it is not None:
            found.append(it)
    # the area's lights together are the lights button's (and the map's) -
    # never a tile: the board starts with the lights themselves (groups first)
    return None, board_order(found)


def area_lights_entity(hass: HomeAssistant, data: RoomTilesData, area: Area) -> tuple[str, str, str] | None:
    """Room Tiles' own "<Area> Lights" light (light.py), when there is (or
    will be) one: the lights button's, and the map's room marker (a full
    light tile on long-press) - never a board tile. (entity, kind, short name)"""
    members = arealights.resolve(hass, area, arealights.lights_by_area(hass))
    eid = area_light_id(area.id)
    entry = er.async_get(hass).async_get(eid)
    ours = (not entry.disabled_by) if entry is not None else wanted(area, members)
    if not ours:
        return None
    # its tile kind: what its lights can do (a long-press on the map shows a
    # full light tile, like any light group)
    modes: set[str] = set()
    for m in members:
        st = hass.states.get(m)
        if st is not None:
            modes |= set(st.attributes.get("supported_color_modes") or [])
    kind = infer_kind("light.x", {"supported_color_modes": list(modes)}) or KIND_ONOFF_LIGHT
    return (eid, kind, wording.t("names.area_lights", area=area.name))


def board_items(first: Item | None, items: list[Item], count: int, photo: bool = False) -> list[Item]:
    """What a `count`-slot board shows: the area's lights, then what fits of
    the rest (pick) - one slot kept for a Photo tile when the area has a
    photo (`photo`; first_photo). (No Map tile: the map button sits by the
    area's name; a Map tile is placed by hand.)"""
    slots = count - (1 if first else 0) - (1 if photo else 0)
    return ([first] if first else []) + pick(items, slots)


def start_layout(first: Item | None, items: list[Item], photo: bool = False) -> str:
    """The layout an area starts on: 6x3 when 5x2 can't hold all of it."""
    return LAYOUT_5X2 if (1 if first else 0) + len(items) + (1 if photo else 0) <= LAYOUTS[LAYOUT_5X2] else LAYOUT_6X3


def default_board(first: Item | None, items: list[Item], count: int, photo: bool = False) -> list[Tile]:
    """`count` slots: board_items, then empty slots (a Photo tile goes in
    the first of them - place_photo)."""
    grid = [Tile(kind=it[1], entity=it[0]) for it in board_items(first, items, count, photo)]
    return grid + [Tile() for _ in range(count - len(grid))]


def first_photo(data: RoomTilesData, area: Area) -> Photo | None:
    """The area's first photo: an automatic board's one Photo tile (only
    one - the rest of the board is for the area's devices)."""
    return next((p for p in data.photos if p.area == area.id), None)


def place_photo(data: RoomTilesData, area: Area, layout: str, first: Item | None, items: list[Item]) -> set[str]:
    """An automatic board's Photo tile: the area's first photo, right after
    its tiles (default_board kept the slot); the changed sections."""
    photo = first_photo(data, area)
    gone = ops._drop_photo_tiles(data, area.id, layout)
    if photo is None:
        return {ops.SECTION_PHOTOS} if gone else set()
    slot = len(board_items(first, items, LAYOUTS[layout], True))
    photo.tiles.append(PhotoTile(area=area.id, layout=layout, slot=slot))
    return {ops.SECTION_PHOTOS}


# MIRRORED: frontend/src/core/house.ts fillBoard - a change here must be made
# there too (tests/vectors/house.json and house_photos.json check both). Who
# uses each side: Home Assistant - this integration; the app's Google Home -
# house.ts.
def fill_board(data: RoomTilesData, area: Area, layout: str, first: Item | None, items: list[Item], lang: str | None = None) -> set[str]:
    """Make `layout` the area's automatic board (its photo tiles go; the
    first photo's tile comes - place_photo); the changed sections. `lang`:
    short names' language (None: HA's)."""
    count = LAYOUTS[layout]
    photo = first_photo(data, area) is not None
    area.tiles[layout] = default_board(first, items, count, photo)
    area.edited = [x for x in area.edited if x != layout]
    sections: set[str] = {ops.SECTION_AREAS}
    sections |= place_photo(data, area, layout, first, items)
    for eid, kind, name, _ in board_items(first, items, count, photo):
        sections.update(ops.catalog_add(data, eid, kind, name, lang=lang)[0])
    return sections


Ctx = tuple[set[str], frozenset[str], frozenset[str]]


def _ctx(hass: HomeAssistant, data: RoomTilesData, found: dict[str, Any]) -> Ctx:
    return profile_sources(data, found), frozenset(owned_devices(hass, data, found)), frozenset(entry_devices(hass))


def _area_items(hass: HomeAssistant, data: RoomTilesData, area: Area, ctx: Ctx, extra: list[Item] = ()) -> tuple[Item | None, list[Item]]:
    """area_tiles plus Room Tiles' own tiles of the area (own_tiles - also
    those not registered yet, or whose source has an area but no device)
    and `extra`."""
    first, items = area_tiles(hass, data, area, *ctx)
    have = {it[0] for it in items}
    for it in [*(it for it, src in own_tiles(hass, data) if tile_area(hass, it[0], src) == area.id), *extra]:
        if it[0] not in have:
            have.add(it[0])
            items.append(it)
    return first, board_order(items)


def entity_area(hass: HomeAssistant, entity: str | None) -> str | None:
    """The HA area an entity is in (its own, else its device's)."""
    e = er.async_get(hass).async_get(entity) if entity else None
    return _area_of(e, dr.async_get(hass)) if e is not None else None


def tile_area(hass: HomeAssistant, entity: str, source: str | None) -> str | None:
    """A Room Tiles tile's area: its sensor's (an area set on it, or its
    device's), else - not registered yet / no device - its source's."""
    return entity_area(hass, entity) or entity_area(hass, source)


def _own_entity(hass: HomeAssistant, unique_id: str, object_id: str, platform: str = "sensor") -> str:
    return er.async_get(hass).async_get_entity_id(platform, DOMAIN, unique_id) or f"{platform}.room_tiles_{object_id}"


def own_tiles(hass: HomeAssistant, data: RoomTilesData) -> list[tuple[Item, str | None]]:
    """Room Tiles' own tiles (appliances, vacuums, pool / spa) with the
    entity each is made from."""
    out: list[tuple[Item, str | None]] = []
    for ap in data.appliances:
        out.append(((_own_entity(hass, f"appliance_{ap.id}", ap.id), KIND_APPLIANCE, ap.name, False), appliance_source(ap)))
    for rb in data.robots:
        out.append(((_own_entity(hass, f"robot_{rb.id}", rb.id), KIND_VACUUM, rb.name, False), robot_source(rb)))
    for ps in data.pools:
        for body in ps.tiles():
            uid = f"pool_{ps.id}" + (f"_{body}" if body else "")
            out.append(((_own_entity(hass, uid, uid[5:]), KIND_WATER, tile_name(body), False), pool_source(ps, body)))
        for key in switch_keys(ps):
            uid = switch_uid(ps.id, key)
            out.append(((_own_entity(hass, uid, uid[5:], "switch"), KIND_SWITCH, switch_name(key), False), pool_source(ps, switch_body(key))))
    return out


def place_new(hass: HomeAssistant, data: RoomTilesData, new: list[tuple[Item, str | None]], found: dict[str, Any]) -> tuple[set[str], list[str]]:
    """New Room Tiles tiles (an appliance, vacuum or pool / spa just set up),
    each with the entity it's made from (its area is the tile's): the area's
    boards the user never changed are worked out again with it; the areas
    whose changed boards don't have it are returned - the dashboard asks
    about those. (Areas not filled yet get it when they're filled.)"""
    return place_new_items(
        data,
        new,
        lambda entity: entity_area(hass, entity),
        lambda area: _area_items(hass, data, area, _ctx(hass, data, found)),
    )


# MIRRORED: frontend/src/core/house.ts placeNew - a change here must be made
# there too (tests/vectors/house.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - house.ts.
def place_new_items(
    data: RoomTilesData,
    new: list[tuple[Item, str | None]],
    area_of: Callable[[str | None], str | None],
    items_of: Callable[[Area], tuple[Item | None, list[Item]]],
    lang: str | None = None,
) -> tuple[set[str], list[str]]:
    """place_new with the area an entity is in from `area_of(entity)`
    (entity_area) and each area's possible tiles from `items_of(area)`
    (_area_items: Room Tiles' own tiles included); the new tiles join them.
    `lang`: short names' language (None: HA's)."""
    by_area: dict[str, list[Item]] = {}
    for item, source in new:
        # (tile_area: its sensor's area, else its source's)
        aid = area_of(item[0]) or (area_of(source) if source else None)
        if aid:
            by_area.setdefault(aid, []).append(item)
    sections: set[str] = set()
    ask: list[str] = []
    for aid, extra in by_area.items():
        area = next((a for a in data.areas if a.id == aid), None)
        if area is None or area.hidden or not area.filled:
            continue
        first, items = items_of(area)
        have = {it[0] for it in items}
        for it in extra:
            if it[0] not in have:
                have.add(it[0])
                items = [*items, it]
        items = board_order(items)
        if not area.edited:
            # still all automatic: it starts on 6x3 when 5x2 can't hold it now
            area.layout = start_layout(first, items, first_photo(data, area) is not None)
        for layout in LAYOUTS:
            if layout not in area.edited:
                sections |= fill_board(data, area, layout, first, items, lang)
            elif not all(any(t.entity == it[0] for t in area.tiles[layout]) for it in extra) and aid not in ask:
                ask.append(aid)
    return sections, ask


def auto_board(
    hass: HomeAssistant, data: RoomTilesData, area_id: str | None, layout: str | None, found: dict[str, Any]
) -> set[str]:
    """"Auto configure": boards get their automatic tiles again (what a new
    home gets) and are automatic from now on. `layout` None = both of the
    area's boards; `area_id` None = every shown area (hidden ones get theirs
    when they're shown)."""
    ctx: Ctx | None = None

    def items_of(area: Area) -> tuple[Item | None, list[Item]]:
        nonlocal ctx
        ctx = ctx or _ctx(hass, data, found)
        return _area_items(hass, data, area, ctx)

    return auto_board_items(data, area_id, layout, items_of)


# MIRRORED: frontend/src/core/house.ts EDIT_RULES.auto_board - a change here
# must be made there too (tests/vectors/house.json checks both). Who uses
# each side: Home Assistant - this integration; the app's Google Home -
# house.ts.
def auto_board_items(
    data: RoomTilesData,
    area_id: str | None,
    layout: str | None,
    items_of: Callable[[Area], tuple[Item | None, list[Item]]],
    lang: str | None = None,
) -> set[str]:
    """auto_board with each area's possible tiles from `items_of(area)`."""
    if area_id is None:
        areas = [a for a in data.areas if not a.hidden and a.filled]
    else:
        area = next((a for a in data.areas if a.id == area_id), None)
        if area is None:
            raise ops.ModelError(f"no area '{area_id}'")
        areas = [area]
    sections: set[str] = {ops.SECTION_AREAS}
    for area in areas:
        first, items = items_of(area)
        for lay in [layout] if layout else list(LAYOUTS):
            sections |= fill_board(data, area, lay, first, items, lang)
        if not area.edited:
            # every board automatic: it starts on 6x3 when 5x2 can't hold all of it
            photo = 1 if first_photo(data, area) else 0
            area.layout = start_layout(first, items, bool(photo))
    return sections


def _marker_entity(hass: HomeAssistant, data: RoomTilesData, area: Area) -> str | None:
    lights = area_lights_entity(hass, data, area)
    if lights:
        return lights[0]
    members = arealights.resolve(hass, area, arealights.lights_by_area(hass))
    return members[0] if len(members) == 1 else None


def fill_defaults(hass: HomeAssistant, data: RoomTilesData, found: dict[str, Any]) -> set[str]:
    """Fill every area not filled yet; the changed sections."""
    ctx: Ctx | None = None

    def items_of(area: Area) -> tuple[Item | None, list[Item]]:
        nonlocal ctx
        ctx = ctx or _ctx(hass, data, found)
        return _area_items(hass, data, area, ctx)

    return fill_shown(data, items_of, lambda area: place_marker(hass, data, area) | place_room_markers(data, area))


# MIRRORED: frontend/src/core/house.ts fillShown - a change here must be made
# there too (tests/vectors/house.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - house.ts.
def fill_shown(
    data: RoomTilesData,
    items_of: Callable[[Area], tuple[Item | None, list[Item]]],
    after: Callable[[Area], set[str]] = lambda _a: set(),
    lang: str | None = None,
) -> set[str]:
    """fill_defaults with each area's possible tiles from `items_of(area)`;
    `after(area)`: more for a just-filled area (its map marker)."""
    # hidden in Room Tiles: left empty until it's shown (then it's filled)
    todo = [a for a in data.areas if not a.filled and not a.hidden]
    if not todo:
        return set()
    sections: set[str] = {ops.SECTION_AREAS}
    for area in todo:
        first, items = items_of(area)
        sections |= fill_area(data, area, first, items, lang)
        sections.update(after(area))
    return sections


# MIRRORED: frontend/src/core/house.ts fillArea - a change here must be made
# there too (tests/vectors/house.json and house_photos.json check both). Who
# uses each side: Home Assistant - this integration; the app's Google Home -
# house.ts. (Apple Home: house.ts too, once it comes.)
def fill_area(data: RoomTilesData, area: Area, first: Item | None, items: list[Item], lang: str | None = None) -> set[str]:
    """An area's default tiles, once (`first`, `items`: what can be its tiles -
    _area_items): each still-empty board gets the automatic one, what's placed
    joins the catalog; the changed sections. `lang`: short names' language
    (None: HA's)."""
    sections: set[str] = {ops.SECTION_AREAS}
    placed: dict[str, Item] = {}
    photo = first_photo(data, area) is not None  # (an area shown again may have photos)
    for layout, count in LAYOUTS.items():
        if all(t.kind == KIND_BLANK for t in area.tiles[layout]) and not any(
            t.area == area.id and t.layout == layout for p in data.photos for t in p.tiles
        ):
            area.tiles[layout] = default_board(first, items, count, photo)
            placed.update((it[0], it) for it in board_items(first, items, count, photo))
            sections |= place_photo(data, area, layout, first, items)
    if placed and area.layout is None:
        # it starts on 6x3 when 5x2 can't hold all of it
        area.layout = start_layout(first, items, photo)
    for eid, kind, name, _ in placed.values():
        sections.update(ops.catalog_add(data, eid, kind, name, lang=lang)[0])
    area.filled = True
    return sections


def catalog_new(
    hass: HomeAssistant, data: RoomTilesData, entities: set[str], found: dict[str, Any]
) -> tuple[set[str], set[str]]:
    """New HA entities (added, enabled, or moved into an area) into the
    catalog by themselves - so a panel's tile picker, which offers only the
    catalog, has them right away. Only what a board would show (tile_item)
    in an area Room Tiles shows, and scenes and scripts (run_item); never
    Room Tiles' own entities (it adds those itself), nor one the user
    removed from the catalog. Short name:
    suggested - Short names' review dot only if it had to be shortened.
    Returns (changed sections, the entities HA has no state for yet: tried
    again once it has - their kind can depend on it)."""
    reg, devices = er.async_get(hass), dr.async_get(hass)
    shown = {a.id for a in data.areas if not a.hidden}
    ctx: Ctx | None = None
    new: list[tuple[str, Item | None, str | None]] = []
    waiting: set[str] = set()
    for eid in sorted(entities):
        if data.catalog.get(eid) is not None or eid in data.catalog.hidden:
            continue
        e = reg.async_get(eid)
        if e is None or e.disabled_by or e.platform == DOMAIN:
            continue
        if e.domain not in HOME_KINDS and _area_of(e, devices) not in shown:
            continue
        if hass.states.get(eid) is None:
            waiting.add(eid)
            continue
        ctx = ctx or _ctx(hass, data, found)
        if e.domain in HOME_KINDS:
            new.append((eid, home_item(hass, e), _area_of(e, devices)))
            continue
        new.append((eid, run_item(hass, e) if e.domain in RUN_KINDS else tile_item(hass, data, e, *ctx), _area_of(e, devices)))
    return catalog_new_items(data, new), waiting


# MIRRORED: frontend/src/core/house.ts catalogNew - a change here must be made
# there too (tests/vectors/house.json checks both). Who uses each side: Home
# Assistant - this integration; the app's Google Home - house.ts. (Apple Home:
# house.ts too, once it comes.)
def catalog_new_items(data: RoomTilesData, new: list[tuple[str, Item | None, str | None]], lang: str | None = None) -> set[str]:
    """New entities into the catalog by themselves: (entity, its tile item -
    None: can't be a tile, its area). Only one not in the catalog, not removed
    from it by the user, in an area Room Tiles shows; the changed sections."""
    shown = {a.id for a in data.areas if not a.hidden}
    sections: set[str] = set()
    for eid, it, area in sorted(new, key=lambda n: n[0]):
        if it is None or (it[1] not in HOME_KINDS.values() and area not in shown):
            continue
        if data.catalog.get(eid) is not None or eid in data.catalog.hidden:
            continue
        sections.update(ops.catalog_add(data, eid, it[1], it[2], auto=True, lang=lang)[0])
    return sections


def place_marker(hass: HomeAssistant, data: RoomTilesData, area: Area, maps: set[str] | None = None) -> set[str]:
    """The area's lights marker in its square on a generated map (`maps`:
    only on these)."""
    eid = _marker_entity(hass, data, area)
    if not eid:
        return set()
    return place_area_marker(data, area, eid, area_lights_entity(hass, data, area), maps)


# MIRRORED: frontend/src/core/mapgen.ts placeMarker (the "<Area> Lights" light
# of Room Tiles' own: Home Assistant only) - a change here must be made there too
# (tests/vectors/house_maps.json checks both).
def place_area_marker(
    data: RoomTilesData, area: Area, eid: str, lights: tuple | None = None, maps: set[str] | None = None
) -> set[str]:
    """A marker for `eid` in the area's square on a generated map (the first
    that has one, `maps`: only these) - unless that map has one for it.
    `lights`: Room Tiles' "<Area> Lights" light (entity, kind, name)."""
    for m in data.maps:
        if not m.generated or (maps is not None and m.id not in maps):
            continue
        zone = next((z for z in m.zones if z.area == area.id and not z.vacuum), None)
        if zone is None or any(mk.map == m.id and mk.entity == eid for mk in data.markers):
            continue
        xs = [p[0] for p in zone.points]
        ys = [p[1] for p in zone.points]
        # below the middle: the room's name sits in the middle
        x, y = (min(xs) + max(xs)) / 2, min(ys) + (max(ys) - min(ys)) * 0.68
        sections = set(ops.add_marker(data, m.id, eid, round(x, 1), round(y, 1))[0])
        if lights and lights[0] == eid:
            # its short name: "<Area> Lights" (not "...(Room Tiles)")
            sections.update(ops.catalog_add(data, eid, lights[1], lights[2], short_name=short_lights(area))[0])
        return sections
    return set()


# MIRRORED: frontend/src/core/mapgen.ts placeRoomMarkers - a change here must
# be made there too (tests/vectors/house_maps.json checks both).
def place_room_markers(data: RoomTilesData, area: Area, maps: set[str] | None = None) -> set[str]:
    """The area's first 5x2 board tiles as markers on the Rooms layer of
    the generated map with its square (the first that has one, `maps`: only
    these), in a ring about the room's middle (mapgen.room_spots) - those
    not on that layer already."""
    from .mapgen import ROOM_MARKERS, room_spots

    wanted: list[str] = []
    for tile in area.tiles.get(LAYOUT_5X2) or []:
        if tile is not None and tile.entity and tile.entity not in wanted:
            wanted.append(tile.entity)
    wanted = wanted[:ROOM_MARKERS]
    for m in data.maps:
        if not m.generated or (maps is not None and m.id not in maps) or LAYER_ROOMS not in {lay.id for lay in m.layers}:
            continue
        zone = next((z for z in m.zones if z.area == area.id and not z.vacuum), None)
        if zone is None:
            continue
        there = {mk.entity for mk in data.markers if mk.map == m.id and mk.layer == LAYER_ROOMS}
        todo = [e for e in wanted if e not in there]
        sections: set[str] = set()
        for eid, (x, y) in zip(todo, room_spots(m, zone, len(todo))):
            sections.update(ops.add_marker(data, m.id, eid, x, y, layer=LAYER_ROOMS)[0])
        return sections
    return set()


def short_lights(area: Area) -> str:
    """An area's lights' short name: "<Area> Area Lights" by the usual
    shortening ("Ella's Ofc Area", "Kit Area Lights") - from the area's
    short name, so the room reads the same as on its board; "Area" says it's
    the whole room's lights (also Short names' Suggest for them)."""
    from .shortnames import suggest

    return suggest(wording.t("names.area_lights_short", area=area.short_name or area.name), wording.language())[0]
