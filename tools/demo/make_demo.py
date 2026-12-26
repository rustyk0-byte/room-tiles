"""The browser demo's made-up home: the real Room Tiles integration, run in Home Assistant's test
harness with made-up floors, areas, devices and states, and what the
dashboard is sent written out as JSON - so the demo always shows what
Room Tiles really sends.

    DEMO_OUT=<folder> python -m pytest -q tools/demo/make_demo.py

writes <folder> (default tools/demo/out/):
- feed.json      the dashboard's first message (room_tiles/subscribe "full")
- states.json    every entity's state and attributes (hass.states)
- entities.json  the entity registry's display entries (hass.entities)
- devices.json   the devices (hass.devices)
- meta.json      when it was made (the demo page moves every time in the
                 states - a finish time... - by how long ago that was) and
                 the room the demo opens in
- panel.json     the demo home for a panel (a developer build serves it -
                 custom_components/room_tiles/demo.py: copy it into
                 <config>/room_tiles_demo/, photos/ with it)
- photos/        the room photos' pictures (the demo page and a panel)

Nothing here is a real home: names, rooms and devices are made up.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from datetime import timedelta

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN

OUT = Path(os.environ.get("DEMO_OUT") or Path(__file__).parent / "out")

START_ROOM = "living_room"  # (the demo opens here, every time)

COLOR = {"supported_color_modes": ["hs", "color_temp"], "color_mode": "hs"}
DIM = {"supported_color_modes": ["brightness"], "color_mode": "brightness"}
ONOFF = {"supported_color_modes": ["onoff"], "color_mode": "onoff"}

# floor -> area -> [(entity id, state, attributes)]
HOME: dict[str, dict[str, list[tuple[str, str, dict]]]] = {
    "Main Floor": {
        "Living Room": [
            ("light.living_room_lamps", "on", {**COLOR, "friendly_name": "Lamps", "brightness": 180, "hs_color": [32, 60]}),
            ("light.living_room_ceiling", "off", {**DIM, "friendly_name": "Ceiling"}),
            ("fan.living_room_fan", "on", {"friendly_name": "Ceiling Fan", "percentage": 50, "percentage_step": 25}),
            ("cover.living_room_blinds", "open", {"friendly_name": "Blinds", "current_position": 70, "device_class": "blind", "supported_features": 15}),
            ("climate.thermostat", "heat_cool", {
                "friendly_name": "Thermostat", "hvac_modes": ["off", "heat", "cool", "heat_cool"], "current_temperature": 71,
                "target_temp_low": 68, "target_temp_high": 75, "min_temp": 50, "max_temp": 90, "supported_features": 2, "hvac_action": "idle",
            }),
            ("lock.front_door", "locked", {"friendly_name": "Front Door"}),
            ("light.reading_lamp", "on", {**COLOR, "friendly_name": "Reading Lamp", "brightness": 200, "color_mode": "color_temp", "color_temp_kelvin": 2700}),
            ("switch.fireplace", "on", {"friendly_name": "Fireplace"}),
            ("scene.movie_night", "2026-11-19T20:30:00+00:00", {"friendly_name": "Movie Night"}),
        ],
        "Kitchen": [
            ("light.kitchen_pendants", "on", {**DIM, "friendly_name": "Pendants", "brightness": 230}),
            ("light.under_cabinet", "on", {**COLOR, "friendly_name": "Under Cabinet", "brightness": 120, "hs_color": [200, 40]}),
            ("light.kitchen_ceiling", "off", {**DIM, "friendly_name": "Ceiling"}),
            ("switch.coffee_maker", "off", {"friendly_name": "Coffee Maker"}),
            ("scene.dinner", "2026-11-19T23:10:00+00:00", {"friendly_name": "Dinner"}),
        ],
        "Dining Room": [
            ("light.chandelier", "on", {**DIM, "friendly_name": "Chandelier", "brightness": 150}),
            ("cover.dining_room_shades", "closed", {"friendly_name": "Shades", "current_position": 0, "device_class": "shade", "supported_features": 15}),
        ],
        "Office": [
            ("light.desk_lamp", "on", {**COLOR, "friendly_name": "Desk Lamp", "brightness": 255, "color_mode": "color_temp", "color_temp_kelvin": 4000}),
            ("light.office_ceiling", "off", {**DIM, "friendly_name": "Ceiling"}),
            ("fan.office_fan", "off", {"friendly_name": "Fan", "percentage": 0, "percentage_step": 33.33}),
            ("switch.printer", "on", {"friendly_name": "Printer"}),
        ],
        "Laundry": [
            ("light.laundry", "on", {**ONOFF, "friendly_name": "Light"}),
            ("fan.laundry_vent", "on", {"friendly_name": "Vent Fan", "percentage": 100, "percentage_step": 100}),
            ("switch.drying_rack", "off", {"friendly_name": "Drying Rack"}),
        ],
        "Garage": [
            ("cover.garage_door", "closed", {"friendly_name": "Garage Door", "device_class": "garage", "supported_features": 3}),
            ("light.garage", "off", {**ONOFF, "friendly_name": "Light"}),
        ],
    },
    "Upstairs": {
        "Bedroom": [
            ("light.bedside_lamps", "on", {**COLOR, "friendly_name": "Bedside Lamps", "brightness": 90, "hs_color": [280, 50]}),
            ("light.bedroom_ceiling", "off", {**DIM, "friendly_name": "Ceiling"}),
            ("fan.bedroom_fan", "on", {"friendly_name": "Ceiling Fan", "percentage": 25, "percentage_step": 25}),
            ("cover.bedroom_blinds", "closed", {"friendly_name": "Blinds", "current_position": 0, "device_class": "blind", "supported_features": 15}),
        ],
        "Kids' Room": [
            ("light.kids_room", "on", {**COLOR, "friendly_name": "Light", "brightness": 200, "hs_color": [120, 45]}),
            ("light.night_light", "off", {**COLOR, "friendly_name": "Night Light"}),
        ],
        "Bathroom": [
            ("light.bathroom", "off", {**DIM, "friendly_name": "Light"}),
            ("fan.bathroom_fan", "off", {"friendly_name": "Exhaust Fan"}),
        ],
    },
}


# The appliances: their own devices (a brand's confirmed model: no beta
# note) and entities, (area, device, maker, model, [(entity, state, attrs)]);
# "<finish>" = a finish time FINISH_MIN from now.
FINISH_MIN = 38
APPLIANCE_DEVICES = [
    ("Laundry", "Washer", "LG", "F3P2CYUBE (DEVICE_WASHER)", [
        ("sensor.washer_current_state", "running", {"friendly_name": "Washer Current status"}),
        ("sensor.washer_finish", "<finish>", {"friendly_name": "Washer Remaining time", "device_class": "timestamp"}),
    ]),
    ("Laundry", "Dryer", "LG", "RV13D4ASJW (DEVICE_DRYER)", [
        ("sensor.dryer_current_state", "running", {"friendly_name": "Dryer Current status"}),
        ("sensor.dryer_finish", "<finish>", {"friendly_name": "Dryer Remaining time", "device_class": "timestamp"}),
    ]),
    ("Kitchen", "Dishwasher", "GE Appliances", "Dishwasher", [
        ("sensor.dishwasher_cycle_state", "Main Wash", {"friendly_name": "Dishwasher Cycle state"}),
        ("sensor.dishwasher_time_remaining", "52", {"friendly_name": "Dishwasher Time remaining", "unit_of_measurement": "min",
                                                     "device_class": "duration"}),
    ]),
]
# what setup would make of them (Room Tiles' set_appliance) - and the area
# each tile goes in
APPLIANCES = [
    ("Laundry", {
        "id": "laundry", "name": "Laundry",
        "units": [
            # (the dryer on top, as setup pairs them: appliance_detect._pair_laundry)
            {"id": "dryer", "label": "Dryer", "appliance": "dryer", "preset": "lg_thinq_dryer",
             "status": "sensor.dryer_current_state", "time": "sensor.dryer_finish"},
            {"id": "washer", "label": "Washer", "appliance": "washer", "preset": "lg_thinq_washer",
             "status": "sensor.washer_current_state", "time": "sensor.washer_finish", "finished": "waiting", "clear": ["unit:dryer"]},
        ],
    }),
    ("Kitchen", {
        "id": "dishwasher", "name": "Dishwasher",
        "units": [{"id": "dishwasher", "label": "Dishwasher", "appliance": "dishwasher", "preset": "ge_home_dishwasher",
                   "status": "sensor.dishwasher_cycle_state", "time": "sensor.dishwasher_time_remaining"}],
    }),
]


# A robot vacuum for the downstairs rooms (not the garage): HA's own room
# mapping on the vacuum entity (vacuums.py reads it), cleaning the first
# room of its queue, the next one waiting.
VACUUM = "vacuum.robot_vacuum"
VACUUM_ROOMS = ("dining_room", "kitchen", "laundry", "living_room", "office")
VACUUM_QUEUE = ("kitchen", "living_room")
VACUUM_FEATURES = 29212  # (start, pause, return home, clean area...)


async def _vacuum(hass: HomeAssistant) -> None:
    ents, devs = er.async_get(hass), dr.async_get(hass)
    src = MockConfigEntry(domain="demo_vacuum", title="Demo")
    src.add_to_hass(hass)
    dev = devs.async_get_or_create(config_entry_id=src.entry_id, identifiers={("demo", "robot_vacuum")}, name="Robot Vacuum",
                                   manufacturer="Demo", model="Robot Vacuum")
    devs.async_update_device(dev.id, area_id="living_room")
    ents.async_get_or_create("vacuum", "demo", "robot_vacuum", suggested_object_id="robot_vacuum", config_entry=src, device_id=dev.id)
    ents.async_update_entity_options(VACUUM, "vacuum", {"area_mapping": {a: [str(i + 1)] for i, a in enumerate(VACUUM_ROOMS)}})
    hass.states.async_set(VACUUM, "docked", {"friendly_name": "Robot Vacuum", "supported_features": VACUUM_FEATURES, "battery_level": 86})
    # its clean mode (a Matter vacuum's "Clean mode" select): the queue's cleaning choice
    ents.async_get_or_create("select", "demo", "robot_vacuum_clean_mode", suggested_object_id="robot_vacuum_clean_mode",
                             config_entry=src, device_id=dev.id, original_name="Clean mode")
    hass.states.async_set("select.robot_vacuum_clean_mode", "Vacuum and mop",
                          {"friendly_name": "Robot Vacuum Clean mode", "options": ["Vacuum", "Mop", "Vacuum and mop"]})

    async def nothing(call):  # (what a real HA and the vacuum's integration answer)
        pass

    for domain, service in (("select", "select_option"), ("vacuum", "clean_area"), ("vacuum", "start"), ("vacuum", "pause"), ("vacuum", "return_to_base"),
                            ("persistent_notification", "create"), ("persistent_notification", "dismiss")):
        hass.services.async_register(domain, service, nothing)
    call = lambda service, **data: hass.services.async_call(DOMAIN, service, data, blocking=True)  # noqa: E731
    await call("set_robot", robot={"id": "robot_vacuum", "name": "Robot Vacuum", "vacuum": VACUUM, "preset": "vacuum"})
    await hass.async_block_till_done()
    for area in VACUUM_QUEUE:
        await call("vacuum_queue", robot="robot_vacuum", action="add", area=area)
    await call("vacuum_queue", robot="robot_vacuum", action="start")
    hass.states.async_set(VACUUM, "cleaning", {"friendly_name": "Robot Vacuum", "supported_features": VACUUM_FEATURES, "battery_level": 74})
    await hass.async_block_till_done()


WEATHER = "weather.home"
# the weather and calendar tiles: (room, layout, slot - None: the first free)
# - the Kitchen's boards and the Living Room's, where the demo opens (5x2:
# the calendar in the top row's middle; there's room for both on 6x3)
WEATHER_TILES = [("kitchen", "5x2", None), ("kitchen", "6x3", None), ("living_room", "6x3", None)]
CALENDAR_TILES = [("kitchen", "5x2", None), ("kitchen", "6x3", None), ("living_room", "5x2", 2), ("living_room", "6x3", None)]


async def _place(hass: HomeAssistant, places, **tile) -> None:
    """A tile in each of `places` ((room, layout, slot))."""
    data = hass.config_entries.async_entries(DOMAIN)[0].runtime_data.data
    for area, layout, slot in places:
        if slot is None:  # (the first empty one that's not a photo's)
            tiles = data.area(area).tiles.get(layout) or []
            photo = {pt.slot for p in data.photos for pt in p.tiles if pt.area == area and pt.layout == layout}
            slot = next(i for i, t in enumerate(tiles) if (t is None or t.kind == "blank") and i not in photo)
        await hass.services.async_call(DOMAIN, "set_tile", {"area": area, "layout": layout, "slot": slot, **tile}, blocking=True)
    await hass.async_block_till_done()


async def _weather(hass: HomeAssistant) -> None:
    """A weather entity (no area, as most are) with a made-up forecast from
    now on, and its tiles (WEATHER_TILES)."""
    from homeassistant.core import SupportsResponse

    ents = er.async_get(hass)
    src = MockConfigEntry(domain="demo_weather", title="Demo")
    src.add_to_hass(hass)
    ents.async_get_or_create("weather", "demo", "home", suggested_object_id="home", config_entry=src)
    hour = dt_util.now().replace(minute=0, second=0, microsecond=0)
    hourly = [{"datetime": (hour + timedelta(hours=h)).isoformat(), "temperature": 68 - abs(h - 4) * 1.5,
               "condition": "partlycloudy" if h < 6 else "cloudy" if h < 9 else "rainy"} for h in range(1, 25)]
    days = ["partlycloudy", "rainy", "cloudy", "sunny", "sunny", "partlycloudy", "snowy"]
    daily = [{"datetime": (hour + timedelta(days=d)).isoformat(), "condition": c, "temperature": 70 - d * 2 + (d % 2) * 3,
              "templow": 54 - d * 2} for d, c in enumerate(days)]

    async def get_forecasts(call):
        ids = call.data["entity_id"]
        fc = daily if call.data["type"] == "daily" else hourly
        return {e: {"forecast": fc} for e in ([ids] if isinstance(ids, str) else ids)}

    hass.services.async_register("weather", "get_forecasts", get_forecasts, supports_response=SupportsResponse.ONLY)
    hass.states.async_set(WEATHER, "partlycloudy", {"friendly_name": "Home", "temperature": 66, "temperature_unit": "°F",
                                                    "supported_features": 3, "attribution": "Made-up weather for the demo"})
    await hass.async_block_till_done()
    await _place(hass, WEATHER_TILES, entity=WEATHER, kind="weather")


PLAYER = "media_player.kitchen_speaker"
MUSIC_TILES = [("kitchen", "5x2", None), ("kitchen", "6x3", None), ("living_room", "6x3", None)]


async def _music(hass: HomeAssistant) -> None:
    """A speaker playing a made-up song (demo-hass.ts has more, for
    skipping), and its tiles."""
    src = MockConfigEntry(domain="demo_music", title="Demo")
    src.add_to_hass(hass)
    er.async_get(hass).async_get_or_create(
        "media_player", "demo", "kitchen_speaker", suggested_object_id="kitchen_speaker", config_entry=src)
    hass.states.async_set(PLAYER, "playing", {
        "friendly_name": "Kitchen Speaker", "media_title": "Midnight Train to the Edge of the World",
        "media_artist": "The Paper Lanterns & Friends", "volume_level": 0.35,
        "supported_features": 1 | 4 | 16 | 32 | 4096 | 16384})  # pause, volume, previous, next, stop, play
    await hass.async_block_till_done()
    await _place(hass, MUSIC_TILES, entity=PLAYER, kind="music")


# Two made-up calendars, their events around the day the demo is made
# (demo-hass.ts moveTimes moves them to the day it's looked at): (calendar,
# name, [(day from today, start "HH:MM" or "" all day, length - minutes, or
# days all day - , name)])
CALENDARS = [
    ("calendar.family", "Family", [
        (0, "08:00", 30, "Coffee with Sam"), (0, "12:30", 60, "Lunch with Alex"),
        (0, "16:30", 90, "Soccer practice"), (0, "19:00", 60, "Pizza night"),
        (1, "", 1, "Trash day"), (2, "", 3, "Grandma visits"), (3, "19:00", 120, "Book club"),
        (5, "15:30", 45, "Piano lesson"), (6, "20:00", 120, "Movie night"),
    ]),
    ("calendar.school", "School", [
        (0, "18:00", 60, "Band concert"), (1, "13:00", 0, "Early dismissal"), (4, "", 1, "Science fair"),
        (7, "09:00", 60, "Field trip"),
    ]),
]


async def _calendar(hass: HomeAssistant) -> None:
    """The calendars (HA's calendar.get_events answered with CALENDARS) and
    a calendar tile with both (CALENDAR_TILES)."""
    from homeassistant.core import SupportsResponse

    hass.config.country = "US"  # (the holidays: HA's country)
    ents = er.async_get(hass)
    src = MockConfigEntry(domain="demo_calendar", title="Demo")
    src.add_to_hass(hass)
    today = dt_util.now().replace(hour=0, minute=0, second=0, microsecond=0)
    events: dict[str, list[dict]] = {}
    for eid, name, rows in CALENDARS:
        ents.async_get_or_create("calendar", "demo", eid.split(".")[1], suggested_object_id=eid.split(".")[1], config_entry=src)
        hass.states.async_set(eid, "off", {"friendly_name": name})
        events[eid] = []
        for day, start, length, title in rows:
            if start:
                at = today + timedelta(days=day, hours=int(start[:2]), minutes=int(start[3:]))
                events[eid].append({"start": at.isoformat(), "end": (at + timedelta(minutes=length)).isoformat(), "summary": title})
            else:
                d = (today + timedelta(days=day)).date()
                events[eid].append({"start": d.isoformat(), "end": (d + timedelta(days=length)).isoformat(), "summary": title})

    async def get_events(call):
        ids = call.data["entity_id"]
        return {e: {"events": events.get(e, [])} for e in ([ids] if isinstance(ids, str) else ids)}

    hass.services.async_register("calendar", "get_events", get_events, supports_response=SupportsResponse.ONLY)
    await hass.async_block_till_done()
    await _place(hass, CALENDAR_TILES, kind="calendar", calendars=[c for c, _n, _r in CALENDARS])


# The generated Main Floor map, changed a little: these two rooms trade
# places (the Dining Room gets the bay window), and stairs up from the
# Living Room - a link to the Upstairs map, in the room's upper left (clear
# of its name and the markers around its middle).
SWAP_ROOMS = ("dining_room", "garage")
STAIRS = ("main_floor", "living_room", "upstairs", (-34.0, 21.0))  # (from the name)


def _tiles_of(data, areas) -> set[str]:
    return {t.entity for a in areas for t in (data.area(a).tiles.get("5x2") or []) if t is not None and t.entity}


def _map_changes(entry: MockConfigEntry) -> None:
    from custom_components.room_tiles.defaults import LAYER_ROOMS, place_room_markers
    from custom_components.room_tiles.model import Link

    data = entry.runtime_data.data
    plan = next(m for m in data.maps if m.id == STAIRS[0])
    a, b = (next(z for z in plan.zones if z.area == area) for area in SWAP_ROOMS)
    a.id, b.id, a.area, b.area, a.name, b.name = b.id, a.id, b.area, a.area, b.name, a.name
    ma, mb = (next(mk for mk in data.markers if mk.map == plan.id and mk.entity == f"light.room_tiles_{area}_area_lights")
              for area in SWAP_ROOMS)
    ma.x, ma.y, mb.x, mb.y = mb.x, mb.y, ma.x, ma.y
    # (the Rooms layer's rings placed again, each in its room's new place)
    data.markers[:] = [mk for mk in data.markers
                       if not (mk.map == plan.id and mk.layer == LAYER_ROOMS and mk.entity in _tiles_of(data, SWAP_ROOMS))]
    for area in SWAP_ROOMS:
        place_room_markers(data, data.area(area), {plan.id})
    room = next(z for z in plan.zones if z.area == STAIRS[1])
    plan.links.append(Link(to=STAIRS[2], at=(room.label[0] + STAIRS[3][0], room.label[1] + STAIRS[3][1])))


# The room photos: one real house (tools/demo/photos/README.md - free stock
# photos, no one's home here), each in its room - the frame's top (in the
# 1920 x 1281 pictures' pixels; the frame is the panels' shape, full width),
# its markers on what they switch, and links wherever another room is in
# view, beside or behind - each with one back. In each area the first is
# its Photo tile's.
PHOTOS_DIR = Path(__file__).parent / "photos"
PHOTO_ROOMS = [
    # id, file, area, name, frame top
    ("photo_outside", "front.jpg", "garage", "Driveway", 200),
    ("photo_living", "living_sofa.jpg", "living_room", "Sofa View", 80),
    ("photo_fireplace", "living_fireplace.jpg", "living_room", "Fireplace", 0),
    ("photo_entry", "foyer.jpg", "living_room", "Entry", 100),
    ("photo_kitchen", "kitchen_island.jpg", "kitchen", "Island", 100),
    ("photo_nook", "kitchen_table.jpg", "kitchen", "Breakfast Nook", 60),
    ("photo_dining", "dining.jpg", "dining_room", "Dining Table", 60),
    ("photo_bedroom", "bedroom.jpg", "bedroom", "Bedside", 0),
    ("photo_hall", "landing.jpg", "bedroom", "Upstairs Hall", 120),
]
PHOTO_MARKERS = {
    "photo_outside": [("cover.garage_door", 860, 790), ("light.garage", 937, 615)],
    "photo_living": [("fan.living_room_fan", 920, 215), ("light.living_room_lamps", 253, 627),
                     ("switch.fireplace", 1207, 725), ("cover.living_room_blinds", 400, 440), ("climate.thermostat", 1773, 440)],
    "photo_fireplace": [("fan.living_room_fan", 907, 125), ("light.reading_lamp", 396, 647),
                        ("switch.fireplace", 1653, 773), ("cover.living_room_blinds", 667, 507), ("scene.movie_night", 1300, 330)],
    "photo_entry": [("lock.front_door", 687, 673)],
    "photo_kitchen": [("light.kitchen_pendants", 840, 427), ("light.under_cabinet", 333, 627), ("light.kitchen_ceiling", 447, 227),
                      ("switch.coffee_maker", 723, 656), ("scene.dinner", 1410, 720), ("<dishwasher>", 600, 800)],
    "photo_nook": [("light.kitchen_pendants", 473, 400), ("switch.coffee_maker", 816, 653), ("scene.dinner", 1333, 827)],
    "photo_dining": [("light.chandelier", 933, 373), ("cover.dining_room_shades", 213, 533)],
    "photo_bedroom": [("fan.bedroom_fan", 853, 127), ("light.bedside_lamps", 1009, 653), ("cover.bedroom_blinds", 507, 533)],
    "photo_hall": [("<laundry>", 833, 707), ("light.laundry", 827, 500)],
}
# on a photo: (the photo it opens, x, y, label)
PHOTO_LINKS = {
    "photo_outside": [("photo_entry", 1267, 690, "Front Door")],
    "photo_entry": [("photo_outside", 693, 453, "Outside"), ("photo_dining", 1053, 600, "Dining Room"),
                    ("photo_hall", 1733, 420, "Upstairs"), ("photo_living", 700, 1080, "Living Room")],
    "photo_living": [("photo_entry", 1830, 760, "Entry"), ("photo_kitchen", 930, 1060, "Kitchen")],
    "photo_fireplace": [("photo_entry", 1820, 700, "Entry"), ("photo_kitchen", 930, 990, "Kitchen")],
    "photo_kitchen": [("photo_living", 930, 1090, "Living Room"), ("photo_dining", 170, 800, "Dining Room")],
    "photo_nook": [("photo_living", 930, 1050, "Living Room")],
    "photo_dining": [("photo_entry", 1590, 667, "Entry"), ("photo_kitchen", 930, 1050, "Kitchen")],
    "photo_hall": [("photo_entry", 333, 827, "Downstairs"), ("photo_bedroom", 600, 533, "Bedroom")],
    "photo_bedroom": [("photo_hall", 930, 990, "Hall")],
}


async def _photos(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """The house's photos, as the dashboard adds them (the picture kept
    whole, its frame), then their markers and links (the Photo Editor's
    Save), the pictures written to OUT/photos/ (the demo page serves them)."""
    from custom_components.room_tiles import ops, photos

    store = entry.runtime_data
    out = OUT / "photos"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.jpg"):
        old.unlink()
    for pid, file, area, name, top in PHOTO_ROOMS:
        raw = (PHOTOS_DIR / file).read_bytes()
        jpeg, size, frame = photos.process(raw, (0.0, top / 1281, 1.0, 1035 / 1281))
        stored = photos.file_name(pid, jpeg)
        (out / stored).write_bytes(jpeg)
        ops.add_photo(store.data, name, stored, size, area, photo_id=pid, crop=frame)
    store.async_changed(("photos",))
    await hass.async_block_till_done()
    # the appliances' own tiles (their entity: Room Tiles' sensor for each)
    own = {
        f"<{a['id']}>": next(
            t.entity for ar_ in store.data.areas for t in ar_.tiles.get("6x3", []) if t.kind == "appliance" and t.entity and a["id"] in t.entity
        )
        for _area, a in APPLIANCES
    }
    for pid, marks in PHOTO_MARKERS.items():
        markers = [{"entity": own.get(e, e), "x": x, "y": y} for e, x, y in marks]
        links = [{"photo": to, "x": x, "y": y, "label": label} for to, x, y, label in PHOTO_LINKS.get(pid, [])]
        await hass.services.async_call(DOMAIN, "set_markers", {"map": pid, "markers": markers, "photos": links}, blocking=True)
    for pid in set(PHOTO_LINKS) - set(PHOTO_MARKERS):
        links = [{"photo": to, "x": x, "y": y, "label": label} for to, x, y, label in PHOTO_LINKS[pid]]
        await hass.services.async_call(DOMAIN, "set_markers", {"map": pid, "markers": [], "photos": links}, blocking=True)
    # the boards made again as a new home gets them: each area's first photo on them
    await hass.services.async_call(DOMAIN, "auto_board", {}, blocking=True)
    await hass.async_block_till_done()


@pytest.fixture(autouse=True)
def _custom(enable_custom_integrations):
    yield


def _build(hass: HomeAssistant) -> None:
    floors, areas, ents, devs = fr.async_get(hass), ar.async_get(hass), er.async_get(hass), dr.async_get(hass)
    src = MockConfigEntry(domain="demo", title="Demo")
    src.add_to_hass(hass)
    for level, (floor_name, rooms) in enumerate(HOME.items()):
        floor = floors.async_create(floor_name, level=level)
        for area_name, things in rooms.items():
            area = areas.async_create(area_name, floor_id=floor.floor_id)
            for entity_id, state, attrs in things:
                domain, object_id = entity_id.split(".", 1)
                dev = devs.async_get_or_create(
                    config_entry_id=src.entry_id, identifiers={("demo", object_id)}, name=attrs["friendly_name"], manufacturer="Demo"
                )
                devs.async_update_device(dev.id, area_id=area.id)
                ents.async_get_or_create(domain, "demo", object_id, suggested_object_id=object_id, config_entry=src, device_id=dev.id)
                hass.states.async_set(entity_id, state, attrs)
    finish = (dt_util.utcnow() + timedelta(minutes=FINISH_MIN)).isoformat(timespec="seconds")
    by_name = {a.name: a for a in areas.async_list_areas()}
    for area_name, name, maker, model, things in APPLIANCE_DEVICES:
        dev = devs.async_get_or_create(
            config_entry_id=src.entry_id, identifiers={("demo", name.lower())}, name=name, manufacturer=maker, model=model
        )
        devs.async_update_device(dev.id, area_id=by_name[area_name].id)
        for entity_id, state, attrs in things:
            domain, object_id = entity_id.split(".", 1)
            ents.async_get_or_create(domain, "demo", object_id, suggested_object_id=object_id, config_entry=src, device_id=dev.id)
            hass.states.async_set(entity_id, finish if state == "<finish>" else state, attrs)


async def _appliances(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    """Set the appliances up as setup would, then finish the washer's cycle:
    the laundry tile says to switch the load over (the washer waiting, the
    dryer still drying the one before); the dishwasher washing."""
    for _area, appliance in APPLIANCES:
        await hass.services.async_call(DOMAIN, "set_appliance", {"appliance": appliance}, blocking=True)
        await hass.async_block_till_done()  # (its tile goes in the area by itself)
    hass.states.async_set("sensor.washer_current_state", "end", {"friendly_name": "Washer Current status"})
    hass.states.async_set("sensor.washer_finish", "unknown", {"friendly_name": "Washer Remaining time", "device_class": "timestamp"})
    await hass.async_block_till_done()


def _write(name: str, doc) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(doc, indent=1, sort_keys=True, default=str) + "\n", encoding="utf-8")


async def test_make_demo(hass: HomeAssistant, hass_ws_client) -> None:
    from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

    hass.config.units = US_CUSTOMARY_SYSTEM
    _build(hass)
    entry = MockConfigEntry(domain=DOMAIN)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    await _appliances(hass, entry)
    await _vacuum(hass)
    _map_changes(entry)
    await _photos(hass, entry)
    await _weather(hass)  # (after the photos: the Kitchen's Photo tile has its slot)
    await _calendar(hass)
    await _music(hass)

    ws = await hass_ws_client(hass)
    await ws.send_json({"id": 1, "type": "room_tiles/subscribe"})
    assert (await ws.receive_json())["success"]
    full = (await ws.receive_json())["event"]
    assert full["type"] == "full"
    _write("feed.json", full)
    # (today: the home's day the dated texts - calendar events - were made for)
    _write("meta.json", {"made": dt_util.utcnow().isoformat(timespec="seconds"), "today": dt_util.now().date().isoformat(), "start": START_ROOM})
    _write("states.json", {s.entity_id: {"entity_id": s.entity_id, "state": s.state, "attributes": dict(s.attributes)} for s in hass.states.async_all()})
    _write("entities.json", {
        e.entity_id: {"entity_id": e.entity_id, "area_id": e.area_id, "device_id": e.device_id, "platform": e.platform,
                      "hidden": e.hidden, "entity_category": e.entity_category}
        for e in er.async_get(hass).entities.values()
    })
    _write("devices.json", {d.id: {"id": d.id, "name": d.name_by_user or d.name, "area_id": d.area_id, "manufacturer": d.manufacturer}
                            for d in dr.async_get(hass).devices})

    # ... and what a panel is sent for it (made-up panel; the real one's own
    # settings are its own when a developer build serves this)
    from custom_components.room_tiles import demo, panels
    from custom_components.room_tiles.model import Panel

    dev = panels.PanelDevice("demo", "room-tiles-demo", "Demo panel", START_ROOM)
    body = panels.build_payload(hass, entry.runtime_data, Panel(id="demo"), dev, photos=True)
    pictures = {p.id: {"file": p.file, "frame": list(p.frame)} for p in entry.runtime_data.data.photos}
    _write("panel.json", demo.home_of(body, demo.states_of(hass.states.async_all()), START_ROOM, pictures))
