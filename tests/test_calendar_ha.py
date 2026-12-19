"""Calendar tiles in HA (sensor.py CalendarDaysSensor, CalendarEventsSensor):
a sensor for the days while a calendar tile is placed, one for each of its
calendars' events."""

import pytest
from homeassistant.core import HomeAssistant, SupportsResponse
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN

DAYS = "sensor.room_tiles_calendar"


async def _setup(hass: HomeAssistant) -> MockConfigEntry:
    ar.async_get(hass).async_create("Kitchen")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


@pytest.fixture
async def entry(hass: HomeAssistant):
    return await _setup(hass)


@pytest.fixture
def midday(freezer):
    """A fixed day (US/Pacific midday): the texts don't depend on when the tests run."""
    freezer.move_to("2026-12-24 20:00:00+00:00")


async def _call(hass: HomeAssistant, service: str, **data) -> None:
    await hass.services.async_call(DOMAIN, service, data, blocking=True)
    await hass.async_block_till_done()


async def _place(hass: HomeAssistant, slot: int = 0, layout: str = "5x2", **extra) -> None:
    await _call(hass, "set_tile", area="kitchen", layout=layout, slot=slot, kind="calendar", **extra)


def _events_service(hass: HomeAssistant, asked: list[str]) -> None:
    async def get_events(call):
        ids = call.data["entity_id"]
        ids = [ids] if isinstance(ids, str) else ids
        asked.extend(ids)
        return {
            e: {"events": [
                {"start": "2026-12-24T15:00:00-08:00", "end": "2026-12-24T16:00:00-08:00", "summary": "Cookies"},
                {"start": "2026-12-25", "end": "2026-12-26", "summary": "Christmas dinner"},
            ]}
            for e in ids
        }

    hass.services.async_register("calendar", "get_events", get_events, supports_response=SupportsResponse.ONLY)


async def test_the_tile_is_kept(hass: HomeAssistant, entry) -> None:
    await _place(hass, calendars=["calendar.family", "calendar.work", "calendar.family"], show_names=False)
    tile = entry.runtime_data.data.area("kitchen").tiles["5x2"][0]
    assert tile.kind == "calendar" and tile.entity is None
    assert tile.calendars == ["calendar.family", "calendar.work"] and tile.show_names is False
    assert tile.as_dict() == {"kind": "calendar", "calendars": ["calendar.family", "calendar.work"], "show_names": False}


async def test_not_a_calendar_is_refused(hass: HomeAssistant, entry) -> None:
    with pytest.raises(Exception):
        await _place(hass, calendars=["light.lamp"])
    with pytest.raises(Exception):
        await _place(hass, calendars=[f"calendar.c{i}" for i in range(7)])


async def test_the_days_sensor_only_while_placed(hass: HomeAssistant, midday, entry) -> None:
    hass.config.country = "US"
    assert hass.states.get(DAYS) is None
    await _place(hass)
    st = hass.states.get(DAYS)
    assert st is not None and st.state == "2026-12-24"
    days = st.attributes["days"].split(";")
    assert len(days) == 8
    assert days[0].startswith("2026-12-24,") and ",christmas_eve," in days[0]
    assert days[1].split(",")[2] == "christmas"
    assert st.attributes["country"] == "US" and st.attributes["tides"] == ""
    reg = er.async_get(hass).async_get(DAYS)
    assert reg is not None and reg.hidden_by is not None
    await _call(hass, "clear_tile", area="kitchen", layout="5x2", slot=0)
    assert hass.states.get(DAYS) is None


async def test_tides_from_a_tide_sensor(hass: HomeAssistant, midday, entry) -> None:
    hass.states.async_set("sensor.tides", "High tide at 1:44 PM", {"low_tide_time": "2026-12-24T19:10", "high_tide_time": "2026-12-25T01:20"})
    await _place(hass)
    assert hass.states.get(DAYS).attributes["tides"] == "H,2026-12-24T13:44;L,2026-12-24T19:10;H,2026-12-25T01:20"


async def test_a_sensor_for_each_calendar(hass: HomeAssistant, midday, entry) -> None:
    asked: list[str] = []
    _events_service(hass, asked)
    hass.states.async_set("calendar.family", "off", {"friendly_name": "Family"})
    hass.states.async_set("calendar.work", "off", {"friendly_name": "Work"})
    await _place(hass, slot=0, calendars=["calendar.family"])
    await _place(hass, slot=1, layout="6x3", calendars=["calendar.family", "calendar.work"])
    await hass.async_block_till_done()
    fam = hass.states.get("sensor.room_tiles_calendar_family")
    assert fam is not None and fam.state == "2"
    assert fam.attributes["name"] == "Family"
    assert fam.attributes["events"] == "2026-12-24T15:00|2026-12-24T16:00|Cookies;2026-12-25|2026-12-26|Christmas dinner"
    assert hass.states.get("sensor.room_tiles_calendar_work") is not None
    assert sorted(set(asked)) == ["calendar.family", "calendar.work"]
    # the work calendar's only tile goes: its sensor goes; family stays
    await _place(hass, slot=1, layout="6x3", calendars=["calendar.family"])
    assert hass.states.get("sensor.room_tiles_calendar_work") is None
    assert hass.states.get("sensor.room_tiles_calendar_family") is not None
    # a change of the calendar asks again
    asked.clear()
    hass.states.async_set("calendar.family", "on", {"friendly_name": "Family"})
    await hass.async_block_till_done()
    assert asked == ["calendar.family"]


async def test_the_idle_page_calendars_have_sensors_without_a_tile(hass: HomeAssistant, midday, entry) -> None:
    """The whole home's idle page calendars: their events sensors, tile or
    not (no days sensor - that one is the tile's); unpicked: gone."""
    asked: list[str] = []
    _events_service(hass, asked)
    hass.states.async_set("calendar.family", "off", {"friendly_name": "Family"})
    await _call(hass, "set_settings", idle_calendars=["calendar.family"])
    fam = hass.states.get("sensor.room_tiles_calendar_family")
    assert fam is not None and fam.state == "2"
    assert hass.states.get(DAYS) is None
    await _call(hass, "set_settings", idle_calendars=[])
    assert hass.states.get("sensor.room_tiles_calendar_family") is None
    with pytest.raises(Exception):
        await _call(hass, "set_settings", idle_calendars=["light.lamp"])


async def test_a_failing_calendar_keeps_nothing_broken(hass: HomeAssistant, midday, entry) -> None:
    async def get_events(call):
        raise ValueError("offline")

    hass.services.async_register("calendar", "get_events", get_events, supports_response=SupportsResponse.ONLY)
    hass.states.async_set("calendar.family", "off")
    await _place(hass, calendars=["calendar.family"])
    st = hass.states.get("sensor.room_tiles_calendar_family")
    assert st is not None and st.attributes["events"] == ""


async def test_ones_left_from_before_go_at_the_start(hass: HomeAssistant) -> None:
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    reg = er.async_get(hass)
    reg.async_get_or_create("sensor", DOMAIN, "calendar_days", config_entry=e, suggested_object_id="room_tiles_calendar")
    reg.async_get_or_create("sensor", DOMAIN, "calendar_calendar.family", config_entry=e, suggested_object_id="room_tiles_calendar_family")
    ar.async_get(hass).async_create("Kitchen")
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    assert reg.async_get(DAYS) is None
    assert reg.async_get("sensor.room_tiles_calendar_family") is None


async def test_a_panel_may_place_one(hass: HomeAssistant, entry) -> None:
    from custom_components.room_tiles import panels

    data = entry.runtime_data.data
    got = panels.check_action(
        data, {"service": "room_tiles.set_tile", "data": {"area": "kitchen", "layout": "5x2", "slot": 0, "kind": "calendar", "calendars": ["calendar.family"], "show_names": False}}
    )
    assert got == ("room_tiles", "set_tile", "", {"area": "kitchen", "layout": "5x2", "slot": 0, "kind": "calendar", "calendars": ["calendar.family"], "show_names": False})


async def test_a_calendar_that_never_answers(hass: HomeAssistant, entry, monkeypatch) -> None:
    """A stuck calendar integration: given up on after a while, and asked
    again next time (not waited for for good). (The real clock: a frozen one
    never runs out.)"""
    import asyncio
    from datetime import timedelta

    from homeassistant.util import dt as dt_util

    from custom_components.room_tiles.sensor import CalendarEventsSensor

    monkeypatch.setattr(CalendarEventsSensor, "WAIT", 0.05)
    stuck = asyncio.Event()
    calls = 0
    soon = dt_util.now() + timedelta(hours=1)

    async def get_events(call):
        nonlocal calls
        calls += 1
        if calls == 1:
            await stuck.wait()  # (no answer)
        return {"calendar.family": {"events": [{"start": soon.isoformat(), "end": (soon + timedelta(hours=1)).isoformat(), "summary": "Cookies"}]}}

    hass.services.async_register("calendar", "get_events", get_events, supports_response=SupportsResponse.ONLY)
    hass.states.async_set("calendar.family", "off")
    await _place(hass, calendars=["calendar.family"])
    await asyncio.sleep(0.2)
    await hass.async_block_till_done()
    assert calls == 1
    assert hass.states.get("sensor.room_tiles_calendar_family").attributes["events"] == ""
    hass.states.async_set("calendar.family", "on")  # (a change: asked again - and answered)
    await hass.async_block_till_done()
    assert calls == 2
    assert hass.states.get("sensor.room_tiles_calendar_family").attributes["events"].endswith("|Cookies")
    stuck.set()

async def test_a_removed_calendar_shows_nothing(hass: HomeAssistant, midday, entry) -> None:
    _events_service(hass, [])
    hass.states.async_set("calendar.family", "off")
    await _place(hass, calendars=["calendar.family"])
    assert hass.states.get("sensor.room_tiles_calendar_family").state == "2"
    hass.states.async_remove("calendar.family")
    await hass.async_block_till_done()
    st = hass.states.get("sensor.room_tiles_calendar_family")
    assert st.state == "0" and st.attributes["events"] == ""
