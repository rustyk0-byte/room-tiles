"""Room photos: the pictures (docs/DESIGN.md "Room photos").

A photo's data (name, area, crop, markers, links...) is a model.Photo in
the document; its picture is a file in <config>/room_tiles_photos/:

- **Added** from the dashboard (PhotoUploadView: an admin POSTs the file
  and the frame chosen). Turned upright (EXIF orientation), its colors made
  sRGB, scaled to at most ORIGINAL_MAX px a side and saved whole as a plain
  (baseline) JPEG with no metadata at all - no EXIF, no GPS, no camera
  details: these are pictures of the inside of someone's home.
- **Framed**, not cut: the frame chosen (the photo's `crop`, in today's
  panels' shape) is data. Every screen shows that frame, widened with the
  picture around it where its shape is different (view_box) - a screen of
  another shape, or a new panel, needs no photo added again, and markers
  (in the stored picture's pixels) stay on what they mark.
- **Named** `<photo id>-<first 8 hex of its SHA-256>.jpg`: a new picture is
  a new name, so a cached old one is never shown.
- **Sizes** - a fixed set, so no request makes HA keep another copy:
  - for the dashboard (PhotoFileView): `full` (the stored picture, whole),
    `thumb` (a list's picture), `tile` (a Photo tile's), or `?fit=<px>`: the
    whole picture with its long side at least that - HA picks the smallest
    of FITS that is (else `full`), so the dashboard says what its screen
    needs and never makes a size of its own;
  - for panels (panels.PanelPhotoView): PANEL_SIZES only - the photo view's
    and the Photo tiles' exact sizes (a panel never scales).
  The framed ones show the photo's frame (model.Photo.frame - never the
  request's). Made on first ask and kept in `.cache/` (the frame in the
  name: a new frame, new files).
- **Kept** in HA's config folder, so HA's backups have them; never in
  Room Tiles' exports, reports or diagnostics. A removed photo's files go
  with it; nothing else deletes them (a removal copy imported later still
  finds its pictures).
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import uuid
from pathlib import Path
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant

from .model import PHOTO_FILE, ModelError, RoomTilesData

_LOGGER = logging.getLogger(__name__)

DIR_NAME = "room_tiles_photos"  # (in HA's config folder)
CACHE = ".cache"
PANEL = (1024, 552)  # a panel's photo view: the screen below its top bar - the frame's shape
ORIGINAL_MAX = 2560  # px, the stored picture's longer side at most (more than any panel's screen)
QUALITY = 85  # (the stored picture: ~0.5-1 MB)
PANEL_QUALITY = 80  # (panel and thumb sizes: ~85 KB a panel picture - no visible difference at 1024 x 552)
MAX_UPLOAD = 16 * 1024 * 1024  # (HA's own request limit)
MAX_PIXELS = 60_000_000  # bigger than any phone's photo; refuses a "decompression bomb"
# The framed sizes: (width, height) - each kept once per photo.
SIZES: dict[str, tuple[int, int]] = {
    "thumb": (480, 259),  # the dashboard's photo lists
    "tile": (364, 404),  # the dashboard's Photo tile (182 x 202, twice for sharp screens)
    "panel": PANEL,
    # MIRRORED: firmware/components/room_tiles/board_kinds.cpp photo_w/photo_h
    # (a big tile's, a small tile's) - tests/test_photos.py reads them there
    "176x208": (176, 208),
    "144x128": (144, 128),
}
DASHBOARD_SIZES = ("thumb", "tile")
PANEL_SIZES = ("panel", "176x208", "144x128")
# The dashboard's photo view: the whole picture with its long side this many
# px - the smallest one at least what the screen needs (?fit=), else `full`.
FITS = (1280, 1920)

UPLOAD_URL = "/api/room_tiles/photo"
FILE_URL = "/api/room_tiles/photo/{file}"


# ---- the pictures (executor: never on the event loop) ----------------------------


# MIRRORED: frontend/src/core/pictures.ts cropBox (and the sizes above) - a
# change here must be made there too (tests/vectors/house_photos.json checks
# crop_box).
def crop_box(w: int, h: int, crop: tuple[float, float, float, float] | None) -> tuple[int, int, int, int]:
    """The frame chosen (x, y, width, height as fractions of the upright
    picture; None: the largest centered one) as a pixel box (left, top,
    right, bottom) with exactly the panels' shape - trimmed evenly on the
    side that's too long, kept inside the picture."""
    if crop is None:
        cx, cy, cw, ch = 0.0, 0.0, 1.0, 1.0
    else:
        cx, cy, cw, ch = (min(max(v, 0.0), 1.0) for v in crop)
    bx, by = cx * w, cy * h
    bw, bh = max(1.0, min(cw * w, w - bx)), max(1.0, min(ch * h, h - by))
    want = PANEL[0] / PANEL[1]
    if bw / bh > want:  # too wide
        nw = bh * want
        bx, bw = bx + (bw - nw) / 2, nw
    else:  # too tall
        nh = bw / want
        by, bh = by + (bh - nh) / 2, nh
    iw, ih = min(w, max(1, round(bw))), min(h, max(1, round(bh)))  # (start and size rounded: the shape stays)
    ix, iy = min(max(0, round(bx)), w - iw), min(max(0, round(by)), h - ih)
    return (ix, iy, ix + iw, iy + ih)


def process(
    raw: bytes, crop: tuple[float, float, float, float] | None = None
) -> tuple[bytes, tuple[int, int], tuple[int, int, int, int]] | str:
    """An uploaded file -> (the JPEG to keep - the whole picture, its size,
    the frame in its pixels: x, y, width, height), or an error code:
    "format" (not a picture Room Tiles reads) / "too_big". `crop`: see
    crop_box."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        im = Image.open(io.BytesIO(raw))
        if im.format not in ("JPEG", "MPO", "PNG", "WEBP"):
            return "format"
        if im.width * im.height > MAX_PIXELS:
            return "too_big"
        if im.format in ("JPEG", "MPO"):
            im.draft("RGB", (ORIGINAL_MAX, ORIGINAL_MAX))  # (decodes at 1/2, 1/4... - far faster)
        im = ImageOps.exif_transpose(im)
        im = _srgb(im)
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            flat = Image.new("RGB", im.size, (255, 255, 255))
            flat.paste(im, mask=im.getchannel("A"))
            im = flat
        im = im.convert("RGB")
        if max(im.size) > ORIGINAL_MAX:
            k = ORIGINAL_MAX / max(im.size)
            im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.Resampling.LANCZOS)
        left, top, right, bottom = crop_box(im.width, im.height, crop)
        out = io.BytesIO()
        # (baseline, not progressive: the panels' JPEG decoder reads baseline only;
        # nothing of the original's metadata is passed on)
        im.save(out, "JPEG", quality=QUALITY, optimize=True)
        return out.getvalue(), (im.width, im.height), (left, top, right - left, bottom - top)
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError):
        return "format"


def _srgb(im: Any) -> Any:
    """A picture with a color profile (a phone's Display P3) converted to
    sRGB - without one, its colors would look off once the profile is gone."""
    icc = im.info.get("icc_profile")
    if not icc:
        return im
    try:
        from PIL import ImageCms

        src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        dst = ImageCms.createProfile("sRGB")
        mode = "RGB" if im.mode not in ("RGB", "RGBA") else im.mode
        return ImageCms.profileToProfile(im.convert(mode), src, dst, outputMode=mode)
    except Exception:  # noqa: BLE001 - no color management, an odd profile: colors kept as they are
        return im


def new_id() -> str:
    return f"photo_{uuid.uuid4().hex[:8]}"


def file_name(photo_id: str, jpeg: bytes) -> str:
    return f"{photo_id}-{hashlib.sha256(jpeg).hexdigest()[:8]}.jpg"


def save(folder: Path, name: str, jpeg: bytes) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / f".{name}.tmp"
    tmp.write_bytes(jpeg)
    os.replace(tmp, folder / name)


def delete(folder: Path, name: str) -> None:
    """A photo's picture and its sizes."""
    stem = name.removesuffix(".jpg")
    for p in [folder / name, *((folder / CACHE).glob(f"{stem}-*.jpg") if (folder / CACHE).is_dir() else [])]:
        try:
            p.unlink()
        except FileNotFoundError:
            pass


def view_box(
    size: tuple[int, int], frame: tuple[int, int, int, int], shape: tuple[int, int]
) -> tuple[float, float, float, float]:
    """The part of the picture (left, top, right, bottom) a screen of this
    shape (width, height) shows: the frame, widened on its short side to the
    screen's shape with the picture around it (centered on the frame, moved
    to stay inside the picture). Where the picture is too small for that,
    the frame is trimmed evenly instead. MIRRORED in
    frontend/src/core/pictures.ts viewBox."""
    w, h = size
    fx, fy, fw, fh = frame
    want = shape[0] / shape[1]
    if fw / fh < want:  # the screen is wider: widen
        vh = fh
        vw = vh * want
        if vw > w:
            vw, vh = w, w / want
    else:  # taller: heighten
        vw = fw
        vh = vw / want
        if vh > h:
            vw, vh = h * want, h
    cx, cy = fx + fw / 2, fy + fh / 2
    left = min(max(cx - vw / 2, 0.0), w - vw)
    top = min(max(cy - vh / 2, 0.0), h - vh)
    return (left, top, left + vw, top + vh)


def shape_of(size: str) -> tuple[int, int] | None:
    """A framed size's name -> (width, height); None: not one (`full` and
    the fits included)."""
    return SIZES.get(size)


def fit_size(need: str, size: tuple[int, int]) -> str | None:
    """`?fit=<px>` for a picture of `size` -> the size to send: "fit<n>",
    the smallest of FITS at least `need` px (and smaller than the picture),
    else "full"; None: not a number."""
    if not need.isdigit():
        return None
    for fit in FITS:
        if fit >= int(need) and fit < max(size):
            return f"fit{fit}"
    return "full"


def read(folder: Path, name: str, size: str, frame: tuple[int, int, int, int] | None = None) -> bytes | None:
    """The picture at a size (made once, then kept), or None: no such file.
    `frame`: the photo's (model.Photo.frame; none: the whole picture)."""
    src = folder / name
    if not src.is_file():
        return None
    fit = int(size[3:]) if size.startswith("fit") and size[3:].isdigit() else 0
    shape = shape_of(size)
    if shape is None and not fit:
        return src.read_bytes()
    stem = name.removesuffix(".jpg")
    if fit:
        return _fitted(folder, src, stem, fit)
    tag = f"{shape[0]}x{shape[1]}"
    kept_name = f"{stem}-{tag}-{'_'.join(map(str, frame)) if frame else 'all'}.jpg"
    kept = folder / CACHE / kept_name
    if kept.is_file():
        return kept.read_bytes()
    from PIL import Image

    with Image.open(src) as im:
        box = view_box(im.size, frame or (0, 0, *im.size), shape)
        im = im.convert("RGB").resize(shape, Image.Resampling.LANCZOS, box=box)  # (exactly the screen's size)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=PANEL_QUALITY, optimize=True)
    jpeg = out.getvalue()
    save(folder / CACHE, kept_name, jpeg)
    for old in (folder / CACHE).glob(f"{stem}-{tag}-*.jpg"):  # (an older frame's)
        if old.name != kept_name:
            old.unlink(missing_ok=True)
    return jpeg


def _fitted(folder: Path, src: Path, stem: str, fit: int) -> bytes:
    """The whole picture with its long side `fit` px (made once, then kept)."""
    kept_name = f"{stem}-fit{fit}.jpg"
    kept = folder / CACHE / kept_name
    if kept.is_file():
        return kept.read_bytes()
    from PIL import Image

    with Image.open(src) as im:
        k = fit / max(im.size)
        if k >= 1:
            return src.read_bytes()  # (no bigger than it is)
        shape = (max(1, round(im.width * k)), max(1, round(im.height * k)))
        im = im.convert("RGB").resize(shape, Image.Resampling.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=PANEL_QUALITY, optimize=True)
    jpeg = out.getvalue()
    save(folder / CACHE, kept_name, jpeg)
    return jpeg


# ---- the document ----------------------------------------------------------------


def edit(store: Any, op: Any) -> Any:
    """`op(work_copy)` on a copy of the data; only a copy that still
    validates replaces the live data (as services._edit)."""
    work = RoomTilesData.from_dict(store.data.as_dict())
    out = op(work)
    work.validate()
    sections, result = out if out and isinstance(out[0], tuple) else (out, None)
    if sections:
        store.data = work
        store.async_changed(sections)
    return result


# ---- HTTP -----------------------------------------------------------------------


def folder_of(hass: HomeAssistant) -> Path:
    return Path(hass.config.path(DIR_NAME))


class PhotoUploadView(HomeAssistantView):
    """POST a photo (the file as the body) - an admin's. Query: `name`,
    `area` (it becomes the area's last photo) and `crop` (the frame: "x,y,w,h",
    fractions of the upright picture; none: the largest centered). Answers {"ok": true, "photo": id} or
    {"ok": false, "error": admin / not_set_up / too_big / format / ...}."""

    url = UPLOAD_URL
    name = "api:room_tiles:photo"
    requires_auth = True

    def __init__(self, store_of: Any) -> None:
        self._store_of = store_of

    async def post(self, request: web.Request) -> web.Response:
        from . import ops

        if not request["hass_user"].is_admin:
            return web.json_response({"ok": False, "error": "admin"}, status=403)
        store = self._store_of()
        if store is None:
            return web.json_response({"ok": False, "error": "not_set_up"}, status=503)
        if request.content_length and request.content_length > MAX_UPLOAD:
            return web.json_response({"ok": False, "error": "too_big"})
        raw = await request.read()
        if not raw:
            return web.json_response({"ok": False, "error": "format"})
        hass: HomeAssistant = request.app["hass"]
        q = request.query
        # refused before the work - each with its reason for the dashboard's
        # words: "full" (MAX_PHOTOS already), "area" (no such area now),
        # "name" (empty, too long, another photo's)
        # (MIRRORED: frontend/src/core/house.ts photoRefusal)
        from .const import MAX_PHOTOS

        why = "full" if len(store.data.photos) >= MAX_PHOTOS else "area" if store.data.area(q.get("area", "")) is None else ""
        try:
            ops.check_new_photo(store.data, q.get("name", ""), q.get("area", ""))
        except ModelError as err:
            return web.json_response({"ok": False, "error": why or "name", "message": str(err)})
        try:
            crop = tuple(float(v) for v in q["crop"].split(",")) if q.get("crop") else None
            if crop is not None and len(crop) != 4:
                raise ValueError
        except ValueError:
            return web.json_response({"ok": False, "error": "refused", "message": "crop is x,y,w,h"})
        done = await hass.async_add_executor_job(process, raw, crop)
        if isinstance(done, str):
            return web.json_response({"ok": False, "error": done})
        jpeg, size, frame = done
        pid = new_id()
        name = file_name(pid, jpeg)
        folder = folder_of(hass)
        await hass.async_add_executor_job(save, folder, name, jpeg)
        try:
            edit(
                store,
                lambda w: ops.add_photo(w, q.get("name", ""), name, size, q.get("area", ""), photo_id=pid, crop=frame),
            )
        except ModelError as err:  # (changed meanwhile)
            await hass.async_add_executor_job(delete, folder, name)
            return web.json_response({"ok": False, "error": "refused", "message": str(err)})
        _LOGGER.debug("photo %s added (%dx%d, %d KB)", pid, size[0], size[1], len(jpeg) // 1024)
        return web.json_response({"ok": True, "photo": pid, "size": list(size)})


class PhotoFileView(HomeAssistantView):
    """GET a photo's picture: `?size=full|thumb|tile` or `?fit=<px>`. Any signed-in user
    (the dashboard asks for a signed link for an <img>); only the pictures
    of photos Room Tiles has."""

    url = FILE_URL
    name = "api:room_tiles:photo_file"
    requires_auth = True

    def __init__(self, store_of: Any) -> None:
        self._store_of = store_of

    async def get(self, request: web.Request, file: str) -> web.Response:
        store = self._store_of()
        photo = next((p for p in store.data.photos if p.file == file), None) if store and PHOTO_FILE.match(file) else None
        if photo is None:
            return web.Response(status=404)
        if "fit" in request.query:
            size = fit_size(request.query["fit"], photo.size)
            if size is None:
                return web.Response(status=400)
        else:
            size = request.query.get("size", "full")
            if size != "full" and size not in DASHBOARD_SIZES:
                return web.Response(status=400)
        hass: HomeAssistant = request.app["hass"]
        jpeg = await hass.async_add_executor_job(read, folder_of(hass), file, size, photo.frame)
        if jpeg is None:
            return web.Response(status=404)
        # (the name changes with the picture: cached for good)
        return web.Response(
            body=jpeg, content_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"}
        )
