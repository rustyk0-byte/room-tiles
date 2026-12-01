"""The blueprints (blueprints/automation/room_tiles/) inside a test HA: each
one HA's blueprint check accepts, and builds a working automation."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.setup import async_setup_component
from homeassistant.util import yaml as yaml_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles.const import DOMAIN

BLUEPRINTS = Path(__file__).resolve().parent.parent / "blueprints" / "automation" / "room_tiles"
FEATURES = 29212  # (a Matter vacuum's: clean_area among them)


def _all() -> list[Path]:
    return sorted(BLUEPRINTS.glob("*.yaml"))


@pytest.mark.parametrize("path", _all(), ids=lambda p: p.name)
def test_blueprint_is_valid(path: Path) -> None:
    from homeassistant.components.automation.config import AUTOMATION_BLUEPRINT_SCHEMA
    from homeassistant.components.blueprint import models

    bp = models.Blueprint(
        yaml_util.load_yaml(path), expected_domain="automation", path=path.name, schema=AUTOMATION_BLUEPRINT_SCHEMA
    )
    assert bp.metadata["source_url"].endswith(f"/blueprints/{path.name}")


@pytest.fixture
async def robot(hass: HomeAssistant, tmp_path: Path):
    """Room Tiles with one robot vacuum (docked, clean_area) and
    its blueprints in HA's blueprint folder; returns what the vacuum was sent."""
    hass.config.config_dir = str(tmp_path)
    dest = tmp_path / "blueprints" / "automation" / "room_tiles"
    dest.mkdir(parents=True)
    for p in _all():
        shutil.copy(p, dest / p.name)

    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()

    sent: list = []

    async def record(call):
        sent.append((call.service, call.data.get("cleaning_area_id") or call.data.get("area_id")))

    for name in ("clean_area", "start", "pause", "return_to_base"):
        hass.services.async_register("vacuum", name, record)
    hass.states.async_set("vacuum.downstairs", "docked", {"supported_features": FEATURES})
    robot = {"id": "downstairs", "name": "Downstairs", "vacuum": "vacuum.downstairs", "preset": "vacuum"}
    await hass.services.async_call(DOMAIN, "set_robot", {"robot": robot}, blocking=True)
    await hass.async_block_till_done()
    return sent


def _queue(hass: HomeAssistant) -> tuple:
    a = hass.states.get("sensor.room_tiles_downstairs").attributes
    return a["current"], a["queue"]


async def _automation(hass: HomeAssistant, name: str, inputs: dict) -> None:
    assert await async_setup_component(
        hass,
        "automation",
        {"automation": {"use_blueprint": {"path": f"room_tiles/{name}", "input": inputs}}},
    )
    await hass.async_block_till_done()


async def test_vacuum_queue_takes_the_vacuum(hass: HomeAssistant, robot) -> None:
    await hass.services.async_call(
        DOMAIN, "vacuum_queue", {"vacuum": "vacuum.downstairs", "action": "add", "area": "kitchen"}, blocking=True
    )
    assert _queue(hass) == (None, ["kitchen"])
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN, "vacuum_queue", {"vacuum": "vacuum.other", "action": "add", "area": "kitchen"}, blocking=True
        )
    with pytest.raises(Exception):  # neither robot nor vacuum
        await hass.services.async_call(DOMAIN, "vacuum_queue", {"action": "start"}, blocking=True)


async def test_tag_blueprint(hass: HomeAssistant, robot) -> None:
    await async_setup_component(hass, "tag", {})
    await _automation(
        hass, "vacuum_tag.yaml", {"tag_id": "kitchen-tag", "vacuum": "vacuum.downstairs", "room": "kitchen"}
    )
    hass.bus.async_fire("tag_scanned", {"tag_id": "another-tag"})
    await hass.async_block_till_done()
    assert robot == []
    hass.bus.async_fire("tag_scanned", {"tag_id": "kitchen-tag"})
    await hass.async_block_till_done()
    assert robot == [("clean_area", ["kitchen"])]
    assert _queue(hass) == ("kitchen", [])
