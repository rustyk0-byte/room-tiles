"""Room photos (photos.py): the picture kept is upright, sRGB, at most 2048
px and carries nothing of the original's metadata; a photo's markers,
links and pins live in it; an area's photos are swiped through in order."""

from __future__ import annotations

import io

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import area_registry as ar
from PIL import Image
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.room_tiles import ops, photos
from custom_components.room_tiles.const import DOMAIN
from custom_components.room_tiles.model import ModelError, RoomTilesData


def _jpeg(w: int, h: int, exif: Image.Exif | None = None, color=(200, 120, 40)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), color).save(out, "JPEG", exif=exif if exif is not None else Image.Exif(), progressive=True)
    return out.getvalue()


def _gps_exif(orientation: int = 1) -> Image.Exif:
    exif = Image.Exif()
    exif[0x0112] = orientation  # Orientation
    exif[0x010F] = "PhoneMaker"  # Make
    exif[0x8825] = {1: "N", 2: (37.0, 46.0, 30.0), 3: "W", 4: (122.0, 25.0, 10.0)}  # GPS
    return exif


# ---- the picture --------------------------------------------------------------------


def test_a_phone_photo_is_kept_upright_cropped_and_without_metadata() -> None:
    raw = _jpeg(4032, 3024, _gps_exif(orientation=6))  # (taken holding the phone upright: 3024 x 4032)
    jpeg, size = photos.process(raw)
    assert size == (2048, 1104)  # the panels' shape, 2048 wide
    im = Image.open(io.BytesIO(jpeg))
    assert im.format == "JPEG" and im.size == size
    assert not im.getexif() and "exif" not in im.info and "icc_profile" not in im.info
    assert b"PhoneMaker" not in jpeg
    assert not im.info.get("progressive") and not im.info.get("progression")  # (baseline: the panels' decoder)


def test_the_crop_keeps_the_panels_shape() -> None:
    # (4000 x 3000) the right half, top to bottom: too tall - trimmed evenly top and bottom
    assert photos.crop_box(4000, 3000, (0.5, 0.0, 0.5, 1.0)) == (2000, 961, 4000, 2039)
    # too wide: trimmed evenly left and right
    assert photos.crop_box(4000, 1000, (0.0, 0.0, 1.0, 1.0)) == (1072, 0, 2927, 1000)
    # none: the largest centered
    assert photos.crop_box(1024, 1024, None) == (0, 236, 1024, 788)
    # cropped in the picture: what was there
    left = Image.new("RGB", (400, 300), (255, 0, 0))
    left.paste((0, 0, 255), (200, 0, 400, 300))
    out = io.BytesIO()
    left.save(out, "JPEG")
    jpeg, size = photos.process(out.getvalue(), (0.5, 0.0, 0.5, 1.0))
    assert size == (200, 108)  # (never made bigger)
    r, g, b = Image.open(io.BytesIO(jpeg)).getpixel((100, 54))
    assert b > 200 and r < 60


def test_a_small_png_with_transparency() -> None:
    out = io.BytesIO()
    Image.new("RGBA", (640, 480), (0, 0, 0, 0)).save(out, "PNG")
    jpeg, size = photos.process(out.getvalue())
    assert size == (640, 345)
    assert Image.open(io.BytesIO(jpeg)).getpixel((10, 10)) == (255, 255, 255)  # transparent -> white


def test_not_a_picture() -> None:
    assert photos.process(b"not a picture at all") == "format"
    out = io.BytesIO()
    Image.new("RGB", (8, 8)).save(out, "BMP")
    assert photos.process(out.getvalue()) == "format"


def test_sizes_are_made_once(tmp_path) -> None:
    jpeg, _size = photos.process(_jpeg(3000, 2000))
    name = photos.file_name("photo_a1b2c3d4", jpeg)
    photos.save(tmp_path, name, jpeg)
    panel = Image.open(io.BytesIO(photos.read(tmp_path, name, "panel")))
    assert panel.size == (1024, 552)  # exactly the panel's view
    assert Image.open(io.BytesIO(photos.read(tmp_path, name, "thumb"))).size == (480, 259)
    assert len(list((tmp_path / photos.CACHE).iterdir())) == 2
    photos.delete(tmp_path, name)
    assert not list(tmp_path.glob("*.jpg")) and not list((tmp_path / photos.CACHE).iterdir())


# ---- the document -----------------------------------------------------------------


def _data() -> RoomTilesData:
    return RoomTilesData.from_dict(
        {
            "areas": [{"id": "office", "name": "Office"}, {"id": "hall", "name": "Hall"}],
            "maps": [{"id": "house", "name": "House", "bounds": [0, 0, 100, 100]}],
        }
    )


def _add(data: RoomTilesData, pid: str, area: str = "office") -> str:
    ops.add_photo(data, pid.title(), f"{pid}-0123abcd.jpg", (2048, 1536), area, photo_id=pid)
    return pid


def test_an_areas_photos_in_order() -> None:
    data = _data()
    for pid, area in (("photo_a", "office"), ("photo_b", "hall"), ("photo_c", "office")):
        _add(data, pid, area)
    assert [p.id for p in data.photos if p.area == "office"] == ["photo_a", "photo_c"]
    ops.order_photos(data, ["photo_c", "photo_b", "photo_a"])
    assert [p.id for p in data.photos if p.area == "office"] == ["photo_c", "photo_a"]
    # moved to another area: that area's last
    ops.set_photo(data, "photo_a", {"area": "hall"})
    assert [p.id for p in data.photos if p.area == "hall"] == ["photo_b", "photo_a"]
    with pytest.raises(ModelError):
        ops.add_photo(data, "No area", "photo_x-0123abcd.jpg", (10, 10), "")
    work = RoomTilesData.from_dict(data.as_dict())
    with pytest.raises(ModelError):
        ops.set_photo(work, "photo_a", {"area": "attic"})
        work.validate()


def test_markers_on_a_photo() -> None:
    data = _data()
    _add(data, "photo_a")
    sections, mid = ops.add_marker(data, "photo_a", "light.desk_lamp", 812, 640)
    assert sections == ("photos",)
    assert data.photo("photo_a").markers[0].id == mid and not data.markers
    ops.update_marker(data, mid, x=900)
    assert data.photo("photo_a").markers[0].x == 900
    with pytest.raises(ModelError):
        ops.update_marker(data, mid, map="house")  # (stays on its photo)
    ops.set_markers(data, "photo_a", [{"entity": "light.desk_lamp", "x": 1, "y": 2}, {"entity": "fan.office", "x": 3, "y": 4}])
    assert [m.entity for m in data.photo("photo_a").markers] == ["light.desk_lamp", "fan.office"]
    ops.forget_entity(data, "fan.office")
    assert [m.entity for m in data.photo("photo_a").markers] == ["light.desk_lamp"]
    ops.remove_marker(data, data.photo("photo_a").markers[0].id)
    assert not data.photo("photo_a").markers
    data.validate()


def test_links_and_pins_follow_what_they_point_at() -> None:
    data = _data()
    _add(data, "photo_a")
    _add(data, "photo_b", "hall")
    ops.set_photo(
        data,
        "photo_a",
        {
            "links": [{"to": "photo_b", "at": [2000, 768]}, {"to": "house", "at": [10, 10]}],
            "pins": [{"map": "house", "x": 50, "y": 50}],
        },
    )
    data.validate()
    work = RoomTilesData.from_dict(data.as_dict())  # (as a service: a copy, refused whole)
    with pytest.raises(ModelError):
        ops.set_photo(work, "photo_a", {"links": [{"to": "nowhere", "at": [1, 1]}]})
        work.validate()
    _sections, file = ops.remove_photo(data, "photo_b")
    assert file == "photo_b-0123abcd.jpg"
    assert [lk.to for lk in data.photo("photo_a").links] == ["house"]
    ops.add_map(data, "Yard")
    ops.remove_map(data, "house")
    assert not data.photo("photo_a").links and not data.photo("photo_a").pins
    data.validate()


# ---- in Home Assistant ----------------------------------------------------------------


@pytest.fixture
async def entry(hass: HomeAssistant, tmp_path, monkeypatch):
    monkeypatch.setattr(photos, "folder_of", lambda _hass: tmp_path)
    ar.async_get(hass).async_create("Office")
    ar.async_get(hass).async_create("Hall")
    e = MockConfigEntry(domain=DOMAIN)
    e.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e.entry_id)
    await hass.async_block_till_done()
    return e


async def test_upload_view_and_remove(hass: HomeAssistant, entry, tmp_path, hass_client) -> None:
    client = await hass_client()
    resp = await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=_jpeg(4000, 3000, _gps_exif()))
    body = await resp.json()
    assert body["ok"] and body["size"] == [2048, 1104]
    photo = entry.runtime_data.data.photo(body["photo"])
    assert photo.area == "office" and (tmp_path / photo.file).is_file()
    assert entry.runtime_data.payload()["photos"][0]["id"] == photo.id

    resp = await client.get(f"/api/room_tiles/photo/{photo.file}?size=panel")
    assert resp.status == 200 and Image.open(io.BytesIO(await resp.read())).size == (1024, 552)
    bad = await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office&crop=1,2", data=_jpeg(10, 10))
    assert (await bad.json())["error"] == "refused"
    assert (await client.get("/api/room_tiles/photo/photo_zzzzzzzz-0123abcd.jpg")).status == 404
    assert (await client.get("/api/room_tiles/photo/..%2Fsecrets.yaml")).status in (400, 404)  # (HA's own check first)

    # refused: no area, not a picture
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=Desk", data=_jpeg(10, 10))).json())["error"] == "refused"
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=b"nope")).json())["error"] == "format"

    await hass.services.async_call(DOMAIN, "remove_photo", {"photo": photo.id}, blocking=True)
    assert entry.runtime_data.data.photos == [] and not list(tmp_path.glob("*.jpg"))


async def test_only_an_admin_adds_photos(hass: HomeAssistant, entry, hass_client, hass_read_only_access_token) -> None:
    client = await hass_client(hass_read_only_access_token)
    resp = await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=_jpeg(100, 100))
    assert resp.status == 403


async def test_a_removed_area_takes_its_photos(hass: HomeAssistant, entry, hass_client) -> None:
    client = await hass_client()
    hall = next(a.id for a in ar.async_get(hass).async_list_areas() if a.name == "Hall")
    a = (await (await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=_jpeg(100, 100))).json())["photo"]
    b = (await (await client.post(f"{photos.UPLOAD_URL}?name=Door&area={hall}", data=_jpeg(100, 100))).json())["photo"]
    await hass.services.async_call(DOMAIN, "set_photo", {"photo": a, "links": [{"to": b, "at": [5, 5]}]}, blocking=True)
    ar.async_get(hass).async_delete(hall)
    await hass.async_block_till_done()
    data = entry.runtime_data.data
    assert [p.id for p in data.photos] == [a] and data.photo(a).links == []


async def test_a_bad_edit_changes_nothing(hass: HomeAssistant, entry) -> None:
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "set_photo", {"photo": "photo_nope", "name": "X"}, blocking=True)
