"""Weather tiles in HA: weather entities join the catalog whatever their area,
and each one on a tile gets Room Tiles' sensor with its texts (sensor.py
WeatherSensor, weather.py)."""

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN


async def _weather(hass: HomeAssistant, object_id: str, state: str = "sunny", **attrs) -> str:
    """A weather entity HA adds now (no area, like most)."""
    eid = er.async_get(hass).async_get_or_create("weather", "test", object_id, suggested_object_id=object_id).entity_id
    await hass.async_block_till_done()
    hass.states.async_set(eid, state, {"friendly_name": "Home", "temperature": 71.6, "temperature_unit": "°F", **attrs})
    await hass.async_block_till_done()
    return eid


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
    """Midday at the test home (US/Pacific): the sun up, the next morning too
    far for the hourly forecast's overnight low - the texts don't depend on
    when the tests run."""
    freezer.move_to("2026-06-15 19:00:00+00:00")


async def _call(hass: HomeAssistant, service: str, **data) -> None:
    await hass.services.async_call(DOMAIN, service, data, blocking=True)
    await hass.async_block_till_done()


async def _place(hass: HomeAssistant, eid: str, slot: int = 0, layout: str = "5x2") -> None:
    await _call(hass, "set_tile", area="kitchen", layout=layout, slot=slot, entity=eid, kind="weather")


async def test_a_new_weather_entity_joins_the_catalog(hass: HomeAssistant, entry) -> None:
    eid = await _weather(hass, "forecast_home")
    c = entry.runtime_data.data.catalog.get(eid)
    assert c is not None and c.kind == "weather" and c.auto


async def test_its_sensor_has_the_texts(hass: HomeAssistant, midday, entry) -> None:
    eid = await _weather(hass, "forecast_home")
    await _place(hass, eid)
    st = hass.states.get("sensor.room_tiles_weather_forecast_home")
    assert st is not None
    assert st.state == "sunny"
    assert st.attributes["weather"] == eid
    assert st.attributes["now"] == "sunny|72|||°F"  # (no forecast: no high / low)
    # it follows the weather entity
    hass.states.async_set(eid, "rainy", {"temperature": 65, "temperature_unit": "°F"})
    await hass.async_block_till_done()
    st = hass.states.get("sensor.room_tiles_weather_forecast_home")
    assert st.state == "rainy" and st.attributes["now"] == "rainy|65|||°F"
    # hidden in HA (Room Tiles' own)
    reg = er.async_get(hass).async_get("sensor.room_tiles_weather_forecast_home")
    assert reg is not None and reg.hidden_by is not None


async def test_only_a_placed_one_has_a_sensor(hass: HomeAssistant, entry) -> None:
    """No tile: no sensor (no forecast asked for); placed: made; the last tile
    gone: removed; placed again: made again. (Another weather is the idle
    page's: the home's first by name.)"""
    await _weather(hass, "airport", friendly_name="Airport")
    helper = "sensor.room_tiles_weather_forecast_home"
    eid = await _weather(hass, "forecast_home")
    assert hass.states.get(helper) is None
    await _place(hass, eid, slot=0)
    await _place(hass, eid, slot=1, layout="6x3")
    assert hass.states.get(helper) is not None
    await _call(hass, "clear_tile", area="kitchen", layout="5x2", slot=0)
    assert hass.states.get(helper) is not None  # (still on the 6x3 board)
    await _call(hass, "clear_tile", area="kitchen", layout="6x3", slot=1)
    assert hass.states.get(helper) is None
    assert er.async_get(hass).async_get(helper) is None
    await _place(hass, eid)
    assert hass.states.get(helper) is not None


HOME = "sensor.room_tiles_home_weather"


async def test_home_weather_follows_the_forecast_picked(hass: HomeAssistant, midday, entry) -> None:
    """Home weather (always there, hidden in HA): the forecast picked, else
    the first by name; no per-entity sensor for it without a tile."""
    airport = await _weather(hass, "airport", friendly_name="Airport", temperature=60)
    home = await _weather(hass, "forecast_home", friendly_name="Forecast Home", temperature=80)
    st = hass.states.get(HOME)
    assert st.attributes["weather"] == airport and st.attributes["now"] == "sunny|60|||°F"
    assert hass.states.get("sensor.room_tiles_weather_airport") is None
    await _call(hass, "set_settings", idle_weather=home)
    st = hass.states.get(HOME)
    assert st.attributes["weather"] == home and st.attributes["now"] == "sunny|80|||°F"
    hass.states.async_remove(home)  # (gone: the first again)
    await hass.async_block_till_done()
    assert hass.states.get(HOME).attributes["weather"] == airport
    reg = er.async_get(hass).async_get(HOME)
    assert reg is not None and reg.hidden_by is not None


async def test_home_weather_takes_the_sensor_outside(hass: HomeAssistant, midday, entry) -> None:
    """A sensor outside picked: its temperature (in the forecast's unit) on
    Home weather, the forecast's icon; not reading - the forecast's own; no
    weather entity at all - the sensor's alone."""
    await _call(hass, "set_settings", home_temperature="sensor.air_temp")
    assert hass.states.get(HOME).attributes["now"] == "||||"  # (neither yet)
    hass.states.async_set("sensor.air_temp", "20", {"unit_of_measurement": "°C", "device_class": "temperature"})  # (the test home: metric)
    await hass.async_block_till_done()
    assert hass.states.get(HOME).attributes["now"] == "|20|||°C"  # (no weather: HA's unit)
    await _weather(hass, "forecast_home", temperature=80)
    assert hass.states.get(HOME).attributes["now"] == "sunny|68|||°F"
    hass.states.async_set("sensor.air_temp", "25", {"unit_of_measurement": "°C", "device_class": "temperature"})
    await hass.async_block_till_done()
    assert hass.states.get(HOME).attributes["now"] == "sunny|77|||°F"
    hass.states.async_set("sensor.air_temp", "unavailable", {"unit_of_measurement": "°C"})
    await hass.async_block_till_done()
    assert hass.states.get(HOME).attributes["now"] == "sunny|80|||°F"
    await _call(hass, "set_settings", home_temperature="")
    assert hass.states.get(HOME).attributes["temperature_sensor"] == ""


async def test_home_weather_joins_the_catalog_once(hass: HomeAssistant, entry) -> None:
    """In the catalog by itself as a weather tile ("Home weather"); removed by
    the user: stays out."""
    data = entry.runtime_data.data
    c = data.catalog.get(HOME)
    assert c is not None and c.kind == "weather" and c.short_name == "Home weather" and c.auto
    await _call(hass, "set_tile", area="kitchen", layout="5x2", slot=0, entity=HOME, kind="weather")
    assert hass.states.get("sensor.room_tiles_weather_room_tiles_home_weather") is None


async def test_one_already_in_ha_joins_at_the_start(hass: HomeAssistant) -> None:
    eid = await _weather(hass, "forecast_home")
    entry = await _setup(hass)
    assert entry.runtime_data.data.catalog.get(eid) is not None


async def test_the_forecast_is_asked_for(hass: HomeAssistant, midday, entry) -> None:
    """With a forecast, the sensor has the hours and days (HA's get_forecasts)."""
    from homeassistant.core import SupportsResponse
    from homeassistant.util import dt as dt_util

    now = dt_util.now()
    asked: list[str] = []

    async def get_forecasts(call):
        asked.append(call.data["type"])
        t = now.replace(minute=0, second=0, microsecond=0)
        if call.data["type"] == "daily":
            fc = [{"datetime": t.isoformat(), "condition": "rainy", "temperature": 80, "templow": 60}]
        else:
            from datetime import timedelta

            fc = [{"datetime": (t + timedelta(hours=h)).isoformat(), "condition": "cloudy", "temperature": 70} for h in range(1, 14)]
        ids = call.data["entity_id"]
        return {e: {"forecast": fc} for e in ([ids] if isinstance(ids, str) else ids)}

    hass.services.async_register("weather", "get_forecasts", get_forecasts, supports_response=SupportsResponse.ONLY)
    await _weather(hass, "airport", friendly_name="Airport")  # (Home weather's: no forecast service here)
    eid = await _weather(hass, "forecast_home", supported_features=3)
    assert asked == []  # (not on a tile yet)
    await _place(hass, eid)
    st = hass.states.get("sensor.room_tiles_weather_forecast_home")
    assert sorted(asked) == ["daily", "hourly"]
    assert st.attributes["now"].endswith("|80|60|°F")
    assert len(st.attributes["hours"].split(";")) == 12
    assert st.attributes["days"].split(",")[1] == "rainy"


async def test_one_left_from_before_goes_at_the_start(hass: HomeAssistant) -> None:
    """Its last tile gone while HA was down: the sensor's registry entry goes at the start."""
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    reg = er.async_get(hass)
    reg.async_get_or_create("sensor", DOMAIN, "weather_weather.forecast_home", config_entry=e,
                            suggested_object_id="room_tiles_weather_forecast_home")
    ar.async_get(hass).async_create("Kitchen")
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    assert reg.async_get("sensor.room_tiles_weather_forecast_home") is None


async def test_a_weather_entity_still_starting_is_asked_again_when_it_is_up(hass: HomeAssistant, entry) -> None:
    """Placed while the weather entity is still starting (no forecast yet): its
    first real state asks at once - not 10 minutes later."""
    from homeassistant.core import SupportsResponse
    from homeassistant.util import dt as dt_util

    asked: list[str] = []

    async def get_forecasts(call):
        asked.append(call.data["type"])
        t = dt_util.now().replace(minute=0, second=0, microsecond=0)
        fc = [{"datetime": t.isoformat(), "condition": "rainy", "temperature": 80, "templow": 60}]
        return {call.data["entity_id"]: {"forecast": fc}}

    hass.services.async_register("weather", "get_forecasts", get_forecasts, supports_response=SupportsResponse.ONLY)
    await _weather(hass, "airport", friendly_name="Airport")  # (Home weather's: no forecast service here)
    eid = await _weather(hass, "forecast_home", state="unavailable")
    await _place(hass, eid)
    assert asked == []  # (nothing to ask yet)
    hass.states.async_set(eid, "sunny", {"temperature": 70, "temperature_unit": "°F", "supported_features": 1})
    await hass.async_block_till_done()
    assert asked == ["daily"]
    assert hass.states.get("sensor.room_tiles_weather_forecast_home").attributes["now"].endswith("|80|60|°F")


async def test_twice_daily_only_and_a_failing_kind(hass: HomeAssistant, entry) -> None:
    """A weather entity with day-and-night forecasts and no daily one (the US
    National Weather Service) still has days; a kind that raises anything is
    just left out."""
    from homeassistant.core import SupportsResponse
    from homeassistant.util import dt as dt_util

    asked: list[str] = []

    async def get_forecasts(call):
        asked.append(call.data["type"])
        if call.data["type"] == "hourly":
            raise ValueError("a broken integration")
        t = dt_util.now().replace(hour=6, minute=0, second=0, microsecond=0)
        fc = [{"datetime": t.isoformat(), "is_daytime": True, "condition": "sunny", "temperature": 75}]
        return {call.data["entity_id"]: {"forecast": fc}}

    hass.services.async_register("weather", "get_forecasts", get_forecasts, supports_response=SupportsResponse.ONLY)
    await _weather(hass, "airport", friendly_name="Airport")  # (Home weather's: no forecast service here)
    eid = await _weather(hass, "forecast_home", supported_features=2 | 4)
    await _place(hass, eid)
    assert sorted(asked) == ["hourly", "twice_daily"]
    st = hass.states.get("sensor.room_tiles_weather_forecast_home")
    assert st.attributes["days"].split(";")[0].endswith(",sunny,75,")
    assert st.attributes["hours"] == ""


async def test_its_sensor_is_never_offered_as_a_tile(hass: HomeAssistant, entry) -> None:
    """Room Tiles' forecast sensor isn't an appliance / pool tile (no `tile` attribute)."""
    from custom_components.room_tiles.defaults import picker_kind

    eid = await _weather(hass, "forecast_home")
    await _place(hass, eid)
    helper = "sensor.room_tiles_weather_forecast_home"
    assert hass.states.get(helper) is not None
    assert "tile" not in hass.states.get(helper).attributes
    assert picker_kind(hass, entry.runtime_data.data, helper, set()) is None
    assert picker_kind(hass, entry.runtime_data.data, eid, set()) == "weather"
