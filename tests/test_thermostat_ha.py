"""Thermostats in HA: each one on a tile or a map gets Room Tiles' sensor with
the time the set temperature should be reached (sensor.py
ThermostatTimeSensor, thermostat_time.py)."""

from datetime import timedelta

from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
from pytest_homeassistant_custom_component.common import MockConfigEntry, mock_restore_cache

from custom_components.room_tiles.const import DOMAIN

EID = "climate.hallway"
HELPER = "sensor.room_tiles_thermostat_hallway"
RUNS = [["cooling", 4, 40, None]] * 3


async def _setup(hass: HomeAssistant) -> MockConfigEntry:
    hass.config.units = US_CUSTOMARY_SYSTEM
    ar.async_get(hass).async_create("Kitchen")
    er.async_get(hass).async_get_or_create("climate", "test", "hallway", suggested_object_id="hallway")
    _climate(hass, "idle", 74)
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


def _climate(hass: HomeAssistant, action: str, temp: float, target: float = 70) -> None:
    hass.states.async_set(EID, "cool", {"hvac_action": action, "current_temperature": temp, "temperature": target})


async def _call(hass: HomeAssistant, service: str, **data) -> None:
    await hass.services.async_call(DOMAIN, service, data, blocking=True)
    await hass.async_block_till_done()


async def _place(hass: HomeAssistant) -> None:
    await _call(hass, "set_tile", area="kitchen", layout="5x2", slot=0, entity=EID, kind="climate")


async def test_only_while_on_a_tile(hass: HomeAssistant) -> None:
    await _setup(hass)
    assert hass.states.get(HELPER) is None
    await _place(hass)
    st = hass.states.get(HELPER)
    assert st is not None and st.state == "unknown" and st.attributes["until"] == ""
    reg = er.async_get(hass).async_get(HELPER)
    assert reg is not None and reg.hidden_by is not None
    await _call(hass, "clear_tile", area="kitchen", layout="5x2", slot=0)
    assert hass.states.get(HELPER) is None and er.async_get(hass).async_get(HELPER) is None


async def test_its_time_from_runs_kept(hass: HomeAssistant, freezer) -> None:
    """The runs it learned from survive a restart; the time follows the thermostat."""
    mock_restore_cache(hass, [State(HELPER, "unknown", {"unit": "°F", "runs": RUNS})])
    await _setup(hass)
    await _place(hass)
    now = dt_util.utcnow().replace(microsecond=0)
    freezer.move_to(now)
    _climate(hass, "cooling", 74)
    await hass.async_block_till_done()
    st = hass.states.get(HELPER)
    assert st.attributes["until"] == int(now.timestamp()) + 40 * 60
    assert dt_util.parse_datetime(st.state) == now + timedelta(minutes=40)
    freezer.move_to(now + timedelta(minutes=30))
    _climate(hass, "cooling", 70)
    await hass.async_block_till_done()
    st = hass.states.get(HELPER)
    assert st.state == "unknown" and st.attributes["until"] == ""
    assert st.attributes["runs"][-1] == ["cooling", 4, 30, None]


async def test_runs_in_another_unit_are_left(hass: HomeAssistant) -> None:
    mock_restore_cache(hass, [State(HELPER, "unknown", {"unit": "°C", "runs": RUNS})])
    await _setup(hass)
    await _place(hass)
    assert hass.states.get(HELPER).attributes["runs"] == []
