"""Room photos (photos.py): the picture kept is whole, upright, sRGB, at
most 2560 px a side and carries nothing of the original's metadata; the
frame chosen is data, and each screen's shape gets the frame widened with
the picture around it; a photo's markers,
links and pins live in it; an area's photos are swiped through in order."""

from __future__ import annotations

import io
import re
from pathlib import Path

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


def test_a_phone_photo_is_kept_whole_upright_and_without_metadata() -> None:
    raw = _jpeg(4032, 3024, _gps_exif(orientation=6))  # (taken holding the phone upright: 3024 x 4032)
    jpeg, size, frame = photos.process(raw)
    assert size == (1920, 2560)  # whole and upright, 2560 its longer side
    assert frame == (0, 762, 1920, 1035) and frame[2] / frame[3] == pytest.approx(1024 / 552, abs=0.002)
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
    # the frame is data: the picture stays whole, never made bigger
    _jpeg_, size, frame = photos.process(_jpeg(400, 300), (0.5, 0.0, 0.5, 1.0))
    assert size == (400, 300) and frame == (200, 96, 200, 108)


def test_each_screen_shows_the_frame_widened(tmp_path) -> None:
    size, frame = (2560, 1920), (1000, 600, 1024, 552)
    # the panels' shape: just the frame
    assert photos.view_box(size, frame, (1024, 552)) == pytest.approx((1000, 600, 2024, 1152))
    # a 4:3 screen: taller, with the picture above and below
    assert photos.view_box(size, frame, (800, 600)) == pytest.approx((1000, 492, 2024, 1260))
    # a 16:10 one at the picture's top edge: moved down to stay inside
    assert photos.view_box(size, (1000, 0, 1024, 552), (1280, 800)) == pytest.approx((1000, 0, 2024, 640))
    # a wide screen, a narrow picture: the frame trimmed (the picture ran out)
    assert photos.view_box((1100, 1000), (0, 0, 1024, 552), (2000, 552)) == pytest.approx((0, 124.2, 1100, 427.8))
    # the right pixels: the frame's middle is the screen's middle
    pic = Image.new("RGB", (400, 300), (255, 0, 0))
    pic.paste((0, 0, 255), (200, 0, 400, 300))
    out = io.BytesIO()
    pic.save(out, "JPEG")
    jpeg, size, _frame = photos.process(out.getvalue())
    photos.save(tmp_path, "p.jpg", jpeg)
    thumb = Image.open(io.BytesIO(photos.read(tmp_path, "p.jpg", "thumb", (200, 96, 200, 108))))
    r, g, b = thumb.getpixel((240, 129))
    assert b > 200 and r < 60  # (the frame is on the blue half)
    assert photos.shape_of("panel") == (1024, 552) and photos.shape_of("tile") == (364, 404)
    # a fixed set: no size of a request's own
    assert photos.shape_of("full") is None and photos.shape_of("800x480") is None and photos.shape_of("fit1280") is None


def test_the_dashboard_gets_the_smallest_fit_at_least_what_it_needs() -> None:
    big = (2560, 1920)
    assert photos.fit_size("1170", big) == "fit1280"
    assert photos.fit_size("1280", big) == "fit1280"
    assert photos.fit_size("1281", big) == "fit1920"
    assert photos.fit_size("2532", big) == "full"  # (more than any fit: the picture itself)
    assert photos.fit_size("900", (1280, 960)) == "full"  # (a fit as big as the picture: the picture itself)
    assert photos.fit_size("-5", big) is None and photos.fit_size("1e3", big) is None


def test_panel_sizes_match_the_firmware() -> None:
    """Every size a panel asks for is one HA makes (else a Photo tile stays blank)."""
    root = Path(__file__).parent.parent / "firmware" / "components" / "room_tiles"
    kinds = (root / "board_kinds.cpp").read_text()
    w = re.search(r"photo_w = tv\.big \? (\d+) : (\d+);", kinds)
    h = re.search(r"photo_h = tv\.big \? (\d+) : (\d+);", kinds)
    assert w and h
    for i in (1, 2):
        assert f"{w[i]}x{h[i]}" in photos.PANEL_SIZES
    view = re.search(r"static constexpr int W = (\d+), H = (\d+);", (root / "photo_store.h").read_text())
    assert view and photos.SIZES["panel"] == (int(view[1]), int(view[2]))


def test_a_small_png_with_transparency() -> None:
    out = io.BytesIO()
    Image.new("RGBA", (640, 480), (0, 0, 0, 0)).save(out, "PNG")
    jpeg, size, _frame = photos.process(out.getvalue())
    assert size == (640, 480)
    assert Image.open(io.BytesIO(jpeg)).getpixel((10, 10)) == (255, 255, 255)  # transparent -> white


def test_not_a_picture() -> None:
    assert photos.process(b"not a picture at all") == "format"
    out = io.BytesIO()
    Image.new("RGB", (8, 8)).save(out, "BMP")
    assert photos.process(out.getvalue()) == "format"


def test_sizes_are_made_once(tmp_path) -> None:
    jpeg, _size, frame = photos.process(_jpeg(3000, 2000))
    name = photos.file_name("photo_a1b2c3d4", jpeg)
    photos.save(tmp_path, name, jpeg)
    panel = Image.open(io.BytesIO(photos.read(tmp_path, name, "panel", frame)))
    assert panel.size == (1024, 552)  # exactly the panel's view
    assert Image.open(io.BytesIO(photos.read(tmp_path, name, "thumb", frame))).size == (480, 259)
    assert Image.open(io.BytesIO(photos.read(tmp_path, name, "176x208", frame))).size == (176, 208)  # a panel's tile
    assert Image.open(io.BytesIO(photos.read(tmp_path, name, "fit1280"))).size == (1280, 854)  # the whole picture
    assert len(list((tmp_path / photos.CACHE).iterdir())) == 4
    photos.read(tmp_path, name, "fit1280")  # (kept: not made again)
    assert len(list((tmp_path / photos.CACHE).iterdir())) == 4
    photos.read(tmp_path, name, "panel", (0, 0, 1024, 552))  # a new frame: the old frame's panel picture goes
    assert len(list((tmp_path / photos.CACHE).iterdir())) == 4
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


def test_photo_names_short_and_unique() -> None:
    """A photo name is what its tile shows: a short name's length, its own."""
    data = _data()
    _add(data, "photo_a")  # "Photo_A"
    for bad in ("", "  ", "x" * 16, "photo_a", "PHOTO_A"):
        with pytest.raises(ModelError):
            ops.check_new_photo(data, bad, "office")
    ops.check_new_photo(data, "  Desk   view ", "office")
    _add(data, "photo_b")
    with pytest.raises(ModelError):
        ops.set_photo(data, "photo_b", {"name": "photo_A"})  # (another's)
    with pytest.raises(ModelError):
        ops.set_photo(data, "photo_b", {"name": "Fifteen chars ok!"})
    ops.set_photo(data, "photo_b", {"name": "  Window  side "})
    assert data.photo("photo_b").name == "Window side"
    ops.set_photo(data, "photo_b", {"name": "WINDOW SIDE"})  # (its own, another case)
    # a name from before the limit stays while it isn't changed
    data.photo("photo_a").name = "Master Bathroom 1"
    ops.set_photo(data, "photo_a", {"area": "hall", "name": "Master Bathroom 1"})
    assert data.photo("photo_a").name == "Master Bathroom 1"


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
    ops.set_photo(data, "photo_a", {"links": [{"to": "house", "at": [10, 10]}]})
    # photo links: set with a view's markers, kept in the linked photo's pins
    ops.set_markers(data, "house", [], photos=[{"photo": "photo_a", "x": 50, "y": 50}])
    ops.set_markers(data, "photo_b", [], photos=[{"photo": "photo_a", "x": 900, "y": 400, "label": "  Back to  the desk "}])
    assert [(p.map, p.layer, p.label) for p in data.photo("photo_a").pins] == [("house", "house", ""), ("photo_b", "house", "Back to the desk")]
    data.validate()
    work = RoomTilesData.from_dict(data.as_dict())  # (as a service: a copy, refused whole)
    with pytest.raises(ModelError):
        ops.set_photo(work, "photo_a", {"links": [{"to": "photo_b", "at": [1, 1]}]})  # (a link to a photo: a pin)
        work.validate()
    for bad in ([{"photo": "photo_b", "x": 1, "y": 1}], [{"photo": "nope", "x": 1, "y": 1}], [{"photo": "photo_a", "x": 1, "y": 1, "layer": "rooms"}]):
        with pytest.raises(ModelError):
            ops.set_markers(RoomTilesData.from_dict(data.as_dict()), "photo_b", [], photos=bad)  # (itself, unknown, no such layer)
    # set_markers without photos keeps them; an empty list removes this view's
    ops.set_markers(data, "photo_b", [])
    assert len(data.photo("photo_a").pins) == 2
    ops.set_markers(data, "photo_b", [], photos=[])
    assert [p.map for p in data.photo("photo_a").pins] == ["house"]
    # a map layer removed: its photo links go to the first layer
    ops.set_map(data, "house", {"layers": [{"id": "house", "name": "Main"}, {"id": "rooms", "name": "Rooms", "min_zoom": 2}]})
    ops.set_markers(data, "house", [], photos=[{"photo": "photo_a", "x": 50, "y": 50, "layer": "rooms"}])
    assert ops.set_map(data, "house", {"layers": [{"id": "house", "name": "Main"}]}) == ("maps", "photos")
    assert data.photo("photo_a").pins[0].layer == "house"
    data.validate()
    ops.set_markers(data, "photo_a", [], photos=[{"photo": "photo_b", "x": 5, "y": 5}])
    _sections, file = ops.remove_photo(data, "photo_a")  # (its pins, and the links on it, go)
    assert file == "photo_a-0123abcd.jpg"
    assert not data.photo("photo_b").pins
    _add(data, "photo_a")
    ops.set_markers(data, "house", [], photos=[{"photo": "photo_a", "x": 50, "y": 50}])
    ops.set_photo(data, "photo_a", {"links": [{"to": "house", "at": [10, 10]}]})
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
    assert body["ok"] and body["size"] == [2560, 1920]
    photo = entry.runtime_data.data.photo(body["photo"])
    assert photo.area == "office" and (tmp_path / photo.file).is_file()
    assert photo.crop == (0, 270, 2560, 1380)  # the largest centered frame
    assert entry.runtime_data.payload()["photos"][0]["id"] == photo.id

    resp = await client.get(f"/api/room_tiles/photo/{photo.file}?size=thumb")
    assert resp.status == 200 and Image.open(io.BytesIO(await resp.read())).size == (480, 259)
    resp = await client.get(f"/api/room_tiles/photo/{photo.file}?size=tile")
    assert resp.status == 200 and Image.open(io.BytesIO(await resp.read())).size == (364, 404)
    resp = await client.get(f"/api/room_tiles/photo/{photo.file}?fit=1100")
    assert resp.status == 200 and Image.open(io.BytesIO(await resp.read())).size == (1280, 960)
    resp = await client.get(f"/api/room_tiles/photo/{photo.file}?fit=3000")
    assert resp.status == 200 and Image.open(io.BytesIO(await resp.read())).size == (2560, 1920)
    # sizes of a request's own: refused (nothing new kept)
    for bad in ("size=800x480", "size=99999x1", "size=panel", "size=176x208", "fit=big"):
        assert (await client.get(f"/api/room_tiles/photo/{photo.file}?{bad}")).status == 400
    # a new frame (set_photo)
    await hass.services.async_call(DOMAIN, "set_photo", {"photo": photo.id, "crop": [0, 0, 1280, 690]}, blocking=True)
    assert entry.runtime_data.data.photo(photo.id).bounds == (0, 0, 1280, 690)
    with pytest.raises(ServiceValidationError):  # (outside the picture)
        await hass.services.async_call(DOMAIN, "set_photo", {"photo": photo.id, "crop": [2000, 0, 1280, 690]}, blocking=True)
    bad = await client.post(f"{photos.UPLOAD_URL}?name=Lamp&area=office&crop=1,2", data=_jpeg(10, 10))
    assert (await bad.json())["error"] == "refused"
    assert (await client.get("/api/room_tiles/photo/photo_zzzzzzzz-0123abcd.jpg")).status == 404
    assert (await client.get("/api/room_tiles/photo/..%2Fsecrets.yaml")).status in (400, 404)  # (HA's own check first)

    # refused, each with its reason: no area, a name taken, not a picture
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=Lamp", data=_jpeg(10, 10))).json())["error"] == "area"
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=desk&area=office", data=_jpeg(10, 10))).json())["error"] == "name"
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=Lamp&area=office", data=b"nope")).json())["error"] == "format"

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
    # (a link to photo a on photo b, and one to b on a)
    await hass.services.async_call(DOMAIN, "set_markers", {"map": b, "markers": [], "photos": [{"photo": a, "x": 5, "y": 5}]}, blocking=True)
    await hass.services.async_call(DOMAIN, "set_markers", {"map": a, "markers": [], "photos": [{"photo": b, "x": 5, "y": 5}]}, blocking=True)
    ar.async_get(hass).async_delete(hall)
    await hass.async_block_till_done()
    data = entry.runtime_data.data
    assert [p.id for p in data.photos] == [a] and data.photo(a).pins == []


async def test_a_bad_edit_changes_nothing(hass: HomeAssistant, entry) -> None:
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "set_photo", {"photo": "photo_nope", "name": "X"}, blocking=True)


def test_a_photo_tile_lives_in_the_photo() -> None:
    data = _data()
    _add(data, "photo_a")
    _add(data, "photo_b", "hall")
    area = data.areas[0].id
    assert ops.set_tile(data, area, "5x2", 3, kind="photo", photo="photo_b") == ("areas", "photos")
    assert data.area(area).tiles["5x2"][3].kind == "blank"  # (the board's own slot: empty)
    assert [t.as_dict() for t in data.photo("photo_b").tiles] == [{"area": area, "layout": "5x2", "slot": 3}]
    assert data.client_dict()["areas"][0]["tiles"]["5x2"][3] == {"kind": "photo", "photo": "photo_b"}
    # another photo there takes its place; moved with the tiles
    ops.set_tile(data, area, "5x2", 3, kind="photo", photo="photo_a")
    assert not data.photo("photo_b").tiles
    ops.move_tile(data, area, "5x2", 3, 7)
    assert data.photo("photo_a").tiles[0].slot == 7
    data.validate()
    # any tile put there, or the slot cleared, takes its place
    ops.set_tile(data, area, "5x2", 7, kind="map")
    assert not data.photo("photo_a").tiles
    ops.set_tile(data, area, "6x3", 17, kind="photo", photo="photo_a")
    assert ops.clear_tile(data, area, "6x3", 17) == ("areas", "photos")
    assert not data.photo("photo_a").tiles
    with pytest.raises(ModelError):
        ops.set_tile(data, area, "5x2", 0, kind="photo", photo="nope")
    data.validate()


def test_an_automatic_board_shows_the_areas_first_photo() -> None:
    """One Photo tile (the area's first photo) right after the tiles - one
    slot fewer for devices; none without photos."""
    from custom_components.room_tiles import defaults

    data = _data()
    office = data.area("office")
    items = [(f"light.l{i}", "onoff_light", f"L{i}", False) for i in range(12)]
    defaults._fill(None, data, office, "5x2", None, items)
    assert all(t.entity for t in office.tiles["5x2"])  # (no photo: every slot a device)
    _add(data, "photo_a")
    _add(data, "photo_b")
    defaults._fill(None, data, office, "5x2", None, items)
    tiles = office.tiles["5x2"]
    assert [t.entity is not None for t in tiles] == [True] * 9 + [False]
    assert [(t.layout, t.slot) for t in data.photo("photo_a").tiles] == [("5x2", 9)] and not data.photo("photo_b").tiles
    defaults._fill(None, data, office, "6x3", None, items[:3])  # (room left: right after the tiles)
    assert [(t.layout, t.slot) for t in data.photo("photo_a").tiles] == [("5x2", 9), ("6x3", 3)]
    defaults._fill(None, data, office, "5x2", None, items)  # (again: still one)
    assert len(data.photo("photo_a").tiles) == 2
    data.validate()


async def test_a_full_home_is_told_so(hass: HomeAssistant, entry, hass_client, monkeypatch) -> None:
    """At the most photos a home can have: refused as "full" (the dashboard
    says so before a picture is chosen - its doc's max_photos)."""
    from custom_components.room_tiles import const

    monkeypatch.setattr(const, "MAX_PHOTOS", 1)
    monkeypatch.setattr(ops, "MAX_PHOTOS", 1)
    client = await hass_client()
    assert (await (await client.post(f"{photos.UPLOAD_URL}?name=Desk&area=office", data=_jpeg(100, 100))).json())["ok"]
    answer = await (await client.post(f"{photos.UPLOAD_URL}?name=Door&area=office", data=_jpeg(100, 100))).json()
    assert answer["error"] == "full"
