"""Room photos: the pictures (docs/DESIGN.md "Room photos").

A photo's data (name, area, markers, links...) is a model.Photo in the
document; its picture is a file in <config>/room_tiles_photos/:

- **Added** from the dashboard (PhotoUploadView: an admin POSTs the file).
  Turned upright (EXIF orientation), its colors made sRGB, scaled to at most
  MASTER px on its long side and saved as a plain (baseline) JPEG with no
  metadata at all - no EXIF, no GPS, no camera details: these are pictures
  of the inside of someone's home.
- **Named** `<photo id>-<first 8 hex of its SHA-256>.jpg`: a new picture is
  a new name, so a cached old one is never shown.
- **Sizes** (PhotoFileView, `?size=`): `full` (the stored picture), `thumb`
  (a tile's picture) and `panel` (fitted to a panel's view, 1024 x 552 - a
  panel never scales). Made on first ask and kept in `.cache/`.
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
MASTER = 2048  # px, the stored picture's long side at most
QUALITY = 85
MAX_UPLOAD = 16 * 1024 * 1024  # (HA's own request limit)
MAX_PIXELS = 60_000_000  # bigger than any phone's photo; refuses a "decompression bomb"
SIZES: dict[str, tuple[int, int]] = {"thumb": (480, 480), "panel": (1024, 552)}

UPLOAD_URL = "/api/room_tiles/photo"
FILE_URL = "/api/room_tiles/photo/{file}"


# ---- the pictures (executor: never on the event loop) ----------------------------


def process(raw: bytes) -> tuple[bytes, tuple[int, int]] | str:
    """An uploaded file -> (the JPEG to keep, its size), or an error code:
    "format" (not a picture Room Tiles reads) / "too_big"."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        im = Image.open(io.BytesIO(raw))
        if im.format not in ("JPEG", "MPO", "PNG", "WEBP"):
            return "format"
        if im.width * im.height > MAX_PIXELS:
            return "too_big"
        if im.format in ("JPEG", "MPO"):
            im.draft("RGB", (MASTER, MASTER))  # (decodes at 1/2, 1/4... - far faster)
        im = ImageOps.exif_transpose(im)
        im = _srgb(im)
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            flat = Image.new("RGB", im.size, (255, 255, 255))
            flat.paste(im, mask=im.getchannel("A"))
            im = flat
        im = im.convert("RGB")
        im.thumbnail((MASTER, MASTER), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        # (baseline, not progressive: the panels' JPEG decoder reads baseline only;
        # nothing of the original's metadata is passed on)
        im.save(out, "JPEG", quality=QUALITY, optimize=True)
        return out.getvalue(), (im.width, im.height)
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


def read(folder: Path, name: str, size: str) -> bytes | None:
    """The picture at a size (made once, then kept), or None: no such file."""
    src = folder / name
    if not src.is_file():
        return None
    if size not in SIZES:
        return src.read_bytes()
    stem = name.removesuffix(".jpg")
    kept = folder / CACHE / f"{stem}-{size}.jpg"
    if kept.is_file():
        return kept.read_bytes()
    from PIL import Image

    with Image.open(src) as im:
        im.draft("RGB", SIZES[size])
        im = im.convert("RGB")
        im.thumbnail(SIZES[size], Image.Resampling.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=QUALITY, optimize=True)
    jpeg = out.getvalue()
    save(folder / CACHE, kept.name, jpeg)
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
    """POST a photo (the file as the body) - an admin's. Query: `name` and
    `area` (it becomes the area's last photo). Answers {"ok": true, "photo": id} or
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
        try:  # (refused before the work: too many, a bad area...)
            ops.check_new_photo(store.data, q.get("name", ""), q.get("area", ""))
        except ModelError as err:
            return web.json_response({"ok": False, "error": "refused", "message": str(err)})
        done = await hass.async_add_executor_job(process, raw)
        if isinstance(done, str):
            return web.json_response({"ok": False, "error": done})
        jpeg, size = done
        pid = new_id()
        name = file_name(pid, jpeg)
        folder = folder_of(hass)
        await hass.async_add_executor_job(save, folder, name, jpeg)
        try:
            edit(
                store,
                lambda w: ops.add_photo(w, q.get("name", ""), name, size, q.get("area", ""), photo_id=pid),
            )
        except ModelError as err:  # (changed meanwhile)
            await hass.async_add_executor_job(delete, folder, name)
            return web.json_response({"ok": False, "error": "refused", "message": str(err)})
        _LOGGER.debug("photo %s added (%dx%d, %d KB)", pid, size[0], size[1], len(jpeg) // 1024)
        return web.json_response({"ok": True, "photo": pid, "size": list(size)})


class PhotoFileView(HomeAssistantView):
    """GET a photo's picture: `?size=full|thumb|panel`. Any signed-in user
    (the dashboard asks for a signed link for an <img>); only the pictures
    of photos Room Tiles has."""

    url = FILE_URL
    name = "api:room_tiles:photo_file"
    requires_auth = True

    def __init__(self, store_of: Any) -> None:
        self._store_of = store_of

    async def get(self, request: web.Request, file: str) -> web.Response:
        store = self._store_of()
        if store is None or not PHOTO_FILE.match(file) or not any(p.file == file for p in store.data.photos):
            return web.Response(status=404)
        size = request.query.get("size", "full")
        if size != "full" and size not in SIZES:
            return web.Response(status=400)
        hass: HomeAssistant = request.app["hass"]
        jpeg = await hass.async_add_executor_job(read, folder_of(hass), file, size)
        if jpeg is None:
            return web.Response(status=404)
        # (the name changes with the picture: cached for good)
        return web.Response(
            body=jpeg, content_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"}
        )
