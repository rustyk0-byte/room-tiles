"""Back up and restore (transfer.py): the whole setup downloads as one file -
room_tiles.json and each photo's picture - and an upload of that file (or a
plain JSON copy) replaces the setup. Admins only; an upload is checked
before anything changes."""

from __future__ import annotations

import io
import json
import os
import re
import zipfile
from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from PIL import Image
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles import ops, photos, transfer
from custom_components.room_tiles.backups import wrap
from custom_components.room_tiles.const import DOMAIN, STORAGE_MINOR_VERSION, STORAGE_VERSION
from custom_components.room_tiles.model import RoomTilesData
from custom_components.room_tiles.services import parse_setup


def _jpeg(w: int, h: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), (200, 120, 40)).save(out, "JPEG")
    return out.getvalue()


@pytest.fixture
async def entry(hass: HomeAssistant, tmp_path, monkeypatch):
    monkeypatch.setattr(photos, "folder_of", lambda _hass: tmp_path)
    ar.async_get(hass).async_create("Office")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


async def _post(client, body: bytes) -> dict:
    return await (await client.post(transfer.IMPORT_URL, data=body)).json()


async def test_a_copy_restores_the_setup_and_its_pictures(hass: HomeAssistant, entry, tmp_path, hass_client) -> None:
    client = await hass_client()
    added = await (await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=_jpeg(400, 300))).json()
    photo = entry.runtime_data.data.photo(added["photo"])
    picture = (tmp_path / photo.file).read_bytes()

    resp = await client.get(transfer.EXPORT_URL)
    assert resp.status == 200 and resp.content_type == "application/zip"
    assert "room-tiles.zip" in resp.headers["Content-Disposition"]
    copy = await resp.read()
    with zipfile.ZipFile(io.BytesIO(copy)) as z:
        assert sorted(z.namelist()) == sorted([transfer.EXPORT_DOC, transfer.PHOTO_DIR + photo.file])
        doc = json.loads(z.read(transfer.EXPORT_DOC))
        assert (doc["version"], doc["minor_version"]) == (STORAGE_VERSION, STORAGE_MINOR_VERSION)
        assert doc["home_id"] == entry.runtime_data.home_id == entry.runtime_data.payload()["home_id"]
        assert re.fullmatch(r"[0-9a-f]{16}", doc["home_id"])
        assert doc["data"]["photos"][0]["id"] == photo.id
        assert z.read(transfer.PHOTO_DIR + photo.file) == picture

    # the photo removed (its picture with it), then the copy loaded
    await hass.services.async_call(DOMAIN, "remove_photo", {"photo": photo.id}, blocking=True)
    assert not (tmp_path / photo.file).exists()
    assert await _post(client, copy) == {"ok": True}
    await hass.async_block_till_done()
    data = entry.runtime_data.data
    assert [p.id for p in data.photos] == [photo.id]
    assert (tmp_path / photo.file).read_bytes() == picture


async def test_a_plain_json_copy(hass: HomeAssistant, entry, hass_client) -> None:
    client = await hass_client()
    doc = entry.runtime_data.data.as_dict()
    doc["areas"][0]["name"] = "Study"  # (HA's name wins again: areas follow HA)
    assert await _post(client, json.dumps(doc).encode()) == {"ok": True}
    assert await _post(client, json.dumps({"version": STORAGE_VERSION, "minor_version": STORAGE_MINOR_VERSION, "key": "room_tiles", "data": doc}).encode()) == {"ok": True}


async def test_what_isnt_a_copy_changes_nothing(hass: HomeAssistant, entry, hass_client, monkeypatch) -> None:
    client = await hass_client()
    before = entry.runtime_data.data.as_dict()
    good = entry.runtime_data.data.as_dict()

    def zipped(names: dict[str, bytes]) -> bytes:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w") as z:
            for n, b in names.items():
                z.writestr(n, b)
        return out.getvalue()

    assert (await _post(client, b"not json"))["error"] == "format"
    assert (await _post(client, b"PK\x03\x04broken"))["error"] == "format"
    assert (await _post(client, zipped({"other.json": b"{}"})))["error"] == "format"
    assert (await _post(client, zipped({transfer.EXPORT_DOC: b"\xff"})))["error"] == "format"
    newer = {"version": STORAGE_VERSION, "minor_version": STORAGE_MINOR_VERSION + 1, "key": "room_tiles", "data": good}
    assert (await _post(client, json.dumps(newer).encode()))["error"] == "newer"
    newer["version"] = STORAGE_VERSION + 1
    assert (await _post(client, zipped({transfer.EXPORT_DOC: json.dumps(newer).encode()})))["error"] == "newer"
    got = await _post(client, b"[]")
    assert got["error"] == "invalid"
    bad = dict(good, areas=[{"id": "office"}, {"id": "office"}])
    assert (await _post(client, json.dumps(bad).encode()))["error"] == "invalid"
    monkeypatch.setattr(transfer, "MAX_FILE", 100)
    assert (await _post(client, json.dumps(good).encode()))["error"] == "too_big"
    assert entry.runtime_data.data.as_dict() == before


def test_an_upload_is_measured_before_it_is_read(monkeypatch) -> None:
    def zipped(names: dict[str, bytes]) -> bytes:
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for n, b in names.items():
                z.writestr(n, b)
        return out.getvalue()

    name = "photo_abcdefgh-0123abcd.jpg"
    doc = json.dumps({"photos": [{"file": name}, {"file": "../secrets.yaml"}]}).encode()
    # only the pictures its photos have, by their own names
    got = transfer.read_upload(zipped({transfer.EXPORT_DOC: doc, "photos/" + name: b"x", "photos/../secrets.yaml": b"y", "photos/extra.jpg": b"z"}))
    assert got[1] == {name: b"x"}
    monkeypatch.setattr(transfer, "MAX_UNPACKED", len(doc) + 10)
    assert transfer.read_upload(zipped({transfer.EXPORT_DOC: doc, "photos/" + name: bytes(100)})) == "too_big"
    monkeypatch.setattr(transfer, "MAX_DOC", 10)
    assert transfer.read_upload(zipped({transfer.EXPORT_DOC: doc})) == "too_big"
    monkeypatch.setattr(transfer, "MAX_ENTRIES", 1)
    assert transfer.read_upload(zipped({"a": b"", "b": b""})) == "too_big"


async def test_only_an_admin(hass: HomeAssistant, entry, hass_client, hass_read_only_access_token) -> None:
    client = await hass_client(hass_read_only_access_token)
    assert (await client.get(transfer.EXPORT_URL)).status == 403
    resp = await client.post(transfer.IMPORT_URL, data=b"{}")
    assert resp.status == 403 and (await resp.json())["error"] == "admin"


# ---- the same file in the apps (frontend/src/data/local-shared.ts) -------------------

VECTOR = Path(__file__).parent / "vectors" / "transfer.json"


def _sample() -> RoomTilesData:
    data = RoomTilesData.from_dict(
        {
            "areas": [{"id": "office", "name": "Office"}, {"id": "hall", "name": "Hall"}],
            "maps": [{"id": "house", "name": "House", "bounds": [0, 0, 100, 100]}],
        }
    )
    ops.add_photo(data, "Desk", "photo_desk-0123abcd.jpg", (2048, 1536), "office", photo_id="photo_desk")
    return data


def test_a_copy_from_home_assistant_opens_in_the_apps() -> None:
    """tests/vectors/transfer.json: what Home Assistant's download has as
    room_tiles.json - the apps' import reads it (local-shared.test.ts)."""
    want = {
        "_about": "Generated by tests/test_transfer.py from transfer.py - do not edit; regenerate (UPDATE_VECTORS=1).",
        "export": {**wrap(STORAGE_VERSION, STORAGE_MINOR_VERSION, _sample().as_dict()), "home_id": transfer.home_tag("home-1")},
        # the home a copy is from: the same tag from the same id (local-shared.ts homeTag)
        "home_tags": {i: transfer.home_tag(i) for i in ("home-1", "4f1c2a9e0b7d4e21a1c3e5f7a9b1c3d5", "")},
    }
    if os.environ.get("UPDATE_VECTORS"):
        VECTOR.write_text(json.dumps(want, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    assert json.loads(VECTOR.read_text(encoding="utf-8")) == json.loads(json.dumps(want)), "regenerate (UPDATE_VECTORS=1)"


def test_a_copy_from_an_app_opens_in_home_assistant() -> None:
    # (local-shared.ts houseText: the shared sections only, and the app's own bag beside them)
    shared = ("areas", "maps", "markers", "catalog", "settings", "photos", "appliances", "pools", "robots", "ignored")
    full = _sample().as_dict()
    doc = {"version": STORAGE_VERSION, "minor_version": STORAGE_MINOR_VERSION, "key": "room_tiles",
           "data": {k: full[k] for k in shared}, "home": {"ids": {"x": "y"}}}
    got = parse_setup(json.loads(json.dumps(doc)))
    assert got.as_dict() == full
    assert transfer.read_upload(transfer.make_zip(doc, {"photo_desk-0123abcd.jpg": b"jpeg"}))[1] == {"photo_desk-0123abcd.jpg": b"jpeg"}
