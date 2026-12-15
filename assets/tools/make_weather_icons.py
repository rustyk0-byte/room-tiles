"""Draw the weather tile's icons (masters/ui/weather_<icon>.png, 160 x 160)
in the tile icons' flat style - the 12 icons of weather.py ICON_NAMES - and
the Light theme's own versions (assets/themes/light/ui/: clouds, snow and fog
darker, for its white tiles). Alpha on / off only. Replace with hand-made art
any time (same names); a theme may draw its own (docs/THEMES.md).

    python3 assets/tools/make_weather_icons.py
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
MASTERS = ROOT / "custom_components/room_tiles/themes/masters/ui"
LIGHT_THEME = ROOT / "assets/themes/light/ui"

SIZE = 160
S = 6.4  # drawn in a 100-unit square at 640 px (4x), shrunk to 160
N = round(100 * S)
CLEAR = (0, 0, 0, 0)

DARK_COLORS = {
    "sun": (255, 184, 28, 255),  # (the light tiles' amber, a touch yellower)
    "moon": (240, 228, 186, 255),
    "star": (240, 228, 186, 255),
    "cloud": (216, 218, 220, 255),
    "cloud_back": (150, 154, 160, 255),
    "storm": (126, 131, 139, 255),
    "rain": (79, 166, 245, 255),
    "snow": (236, 242, 248, 255),
    "fog": (170, 174, 180, 255),
    "wind": (200, 210, 220, 255),
    "bolt": (255, 196, 30, 255),
    "warn": (255, 160, 0, 255),
    "warn_mark": (30, 30, 30, 255),
}
LIGHT_COLORS = {
    **DARK_COLORS,
    "sun": (245, 166, 0, 255),
    "moon": (196, 170, 84, 255),
    "star": (196, 170, 84, 255),
    "cloud": (168, 175, 186, 255),
    "cloud_back": (120, 128, 140, 255),
    "storm": (96, 104, 116, 255),
    "rain": (32, 128, 220, 255),
    "snow": (120, 160, 205, 255),
    "fog": (140, 147, 158, 255),
    "wind": (110, 128, 148, 255),
    "warn_mark": (255, 255, 255, 255),
}


def u(v: float) -> float:
    return v * S


def layer() -> tuple[Image.Image, ImageDraw.ImageDraw]:
    im = Image.new("RGBA", (N, N), CLEAR)
    return im, ImageDraw.Draw(im)


def disc(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill) -> None:
    d.ellipse([u(cx - r), u(cy - r), u(cx + r), u(cy + r)], fill=fill)


def stroke(d: ImageDraw.ImageDraw, pts: list[tuple[float, float]], w: float, fill) -> None:
    """A line with round ends (and joints)."""
    d.line([(u(x), u(y)) for x, y in pts], fill=fill, width=round(u(w)), joint="curve")
    for x, y in (pts[0], pts[-1]):
        disc(d, x, y, w / 2, fill)


def cut(under: Image.Image, shape: Image.Image, grow: float) -> Image.Image:
    """`under` with a gap around `shape` (the flat style's outline): shape's
    pixels, grown by `grow` units, made clear."""
    from PIL import ImageFilter

    mask = shape.getchannel("A").filter(ImageFilter.MaxFilter(2 * round(u(grow)) + 1))
    a = ImageChops.subtract(under.getchannel("A"), mask)
    out = under.copy()
    out.putalpha(a)
    return out


def over(*layers: Image.Image) -> Image.Image:
    out = Image.new("RGBA", (N, N), CLEAR)
    for im in layers:
        out.alpha_composite(im)
    return out


def sun(cx: float, cy: float, r: float, c) -> Image.Image:
    im, d = layer()
    disc(d, cx, cy, r, c["sun"])
    for k in range(8):
        a = k * math.pi / 4
        p0 = (cx + math.cos(a) * (r + 6), cy + math.sin(a) * (r + 6))
        p1 = (cx + math.cos(a) * (r + 14), cy + math.sin(a) * (r + 14))
        stroke(d, [p0, p1], 6, c["sun"])
    return im


def moon(cx: float, cy: float, r: float, c) -> Image.Image:
    im, d = layer()
    disc(d, cx, cy, r, c["moon"])
    bite, bd = layer()
    disc(bd, cx + r * 0.55, cy - r * 0.35, r * 0.85, (0, 0, 0, 255))
    im.putalpha(ImageChops.subtract(im.getchannel("A"), bite.getchannel("A")))
    return im


def star(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill) -> None:
    pts = []
    for k in range(8):
        a = -math.pi / 2 + k * math.pi / 4
        rr = r if k % 2 == 0 else r * 0.38
        pts.append((u(cx + math.cos(a) * rr), u(cy + math.sin(a) * rr)))
    d.polygon(pts, fill=fill)


def cloud(x: float, y: float, w: float, fill) -> Image.Image:
    """A cloud whose base runs from x to x + w at y (its height ~0.55 w)."""
    im, d = layer()
    h = w * 0.30
    d.rounded_rectangle([u(x), u(y - h), u(x + w), u(y)], radius=u(h / 2), fill=fill)
    disc(d, x + w * 0.32, y - h * 0.9, w * 0.22, fill)
    disc(d, x + w * 0.62, y - h * 1.15, w * 0.27, fill)
    return im


def drops(d: ImageDraw.ImageDraw, xs: list[float], y: float, fill, length: float = 12) -> None:
    for x in xs:
        stroke(d, [(x + 3, y), (x - 3, y + length)], 5.5, fill)


def flake(d: ImageDraw.ImageDraw, cx: float, cy: float, r: float, fill) -> None:
    for k in range(3):
        a = k * math.pi / 3
        dx, dy = math.cos(a) * r, math.sin(a) * r
        stroke(d, [(cx - dx, cy - dy), (cx + dx, cy + dy)], 3.6, fill)


# ---- the 12 icons --------------------------------------------------------------


def sunny(c):
    return sun(50, 50, 21, c)


def clear_night(c):
    m = moon(46, 54, 28, c)
    im, d = layer()
    star(d, 76, 24, 7, c["star"])
    star(d, 84, 46, 4.5, c["star"])
    return over(m, im)


def _partly(behind: Image.Image, c) -> Image.Image:
    front = cloud(18, 80, 70, c["cloud"])
    return over(cut(behind, front, 4), front)


def partly_cloudy(c):
    return _partly(sun(38, 38, 16, c), c)


def partly_cloudy_night(c):
    return _partly(moon(38, 40, 22, c), c)


def cloudy(c):
    back = cloud(38, 52, 54, c["cloud_back"])
    front = cloud(8, 80, 70, c["cloud"])
    return over(cut(back, front, 4), front)


def _sky_with(fill_key: str, c) -> Image.Image:
    return cloud(12, 60, 76, c[fill_key])


def fog(c):
    im, d = layer()
    for y, x0, x1 in ((70, 14, 74), (81, 24, 88), (92, 12, 64)):
        stroke(d, [(x0, y), (x1, y)], 6, c["fog"])
    top = cloud(18, 58, 64, c["cloud"])
    return over(cut(im, top, 3), top)


def rainy(c):
    im, d = layer()
    drops(d, [28, 44, 60, 76], 70, c["rain"], 16)
    return over(im, _sky_with("cloud_back", c))


def snowy(c):
    im, d = layer()
    for x, y in ((30, 78), (50, 86), (70, 78)):
        flake(d, x, y, 7.5, c["snow"])
    return over(im, _sky_with("cloud", c))


def sleet(c):
    im, d = layer()
    drops(d, [32, 64], 70, c["rain"], 14)
    flake(d, 48, 82, 7, c["snow"])
    flake(d, 78, 84, 6, c["snow"])
    return over(im, _sky_with("cloud_back", c))


def lightning(c):
    im, d = layer()
    pts = [(56, 52), (38, 80), (51, 80), (44, 99), (70, 68), (56, 68), (64, 52)]
    d.polygon([(u(x), u(y)) for x, y in pts], fill=c["bolt"])
    sky = _sky_with("storm", c)
    return over(cut(sky, im, 3.5), im)


def windy(c):
    im, d = layer()
    w = c["wind"]
    for y, x0, x1, r, up in ((30, 10, 64, 9, True), (52, 10, 80, 10, True), (74, 10, 56, 8, False)):
        stroke(d, [(x0, y), (x1, y)], 6, w)
        # the curl at the end: three quarters of a circle, up (down for the last)
        cy = y - r if up else y + r
        box = [u(x1 - r), u(cy - r), u(x1 + r), u(cy + r)]
        if up:  # (PIL's angles run clockwise from 3 o'clock)
            d.arc(box, start=180, end=450, fill=w, width=round(u(6)))
        else:
            d.arc(box, start=270, end=540, fill=w, width=round(u(6)))
        disc(d, x1 - r, cy, 3, w)  # (its round end)
    return im


def exceptional(c):
    im, d = layer()
    tri = [(50, 14), (90, 84), (10, 84)]
    d.polygon([(u(x), u(y)) for x, y in tri], fill=c["warn"])
    for x, y in tri:  # (rounded corners)
        disc(d, x, y, 0.1, c["warn"])
    d.rounded_rectangle([u(46), u(36), u(54), u(64)], radius=u(4), fill=c["warn_mark"])
    disc(d, 50, 74, 4.6, c["warn_mark"])
    return im


ICONS = {
    "sunny": sunny,
    "clear_night": clear_night,
    "partly_cloudy": partly_cloudy,
    "partly_cloudy_night": partly_cloudy_night,
    "cloudy": cloudy,
    "fog": fog,
    "rainy": rainy,
    "snowy": snowy,
    "sleet": sleet,
    "lightning": lightning,
    "windy": windy,
    "exceptional": exceptional,
}
# drawn differently in the Light theme (its own pictures)
LIGHT_OWN = ("clear_night", "partly_cloudy_night", "partly_cloudy", "cloudy", "fog", "rainy", "snowy", "sleet",
             "lightning", "windy", "exceptional")


def save(im: Image.Image, path: Path) -> None:
    small = im.resize((SIZE, SIZE), Image.LANCZOS)
    small.putalpha(small.getchannel("A").point(lambda v: 255 if v >= 128 else 0))
    path.parent.mkdir(parents=True, exist_ok=True)
    small.save(path, optimize=True)


def main() -> None:
    masters = Path(sys.argv[1]) if len(sys.argv) > 1 else MASTERS
    light = Path(sys.argv[2]) if len(sys.argv) > 2 else LIGHT_THEME
    for name, draw in ICONS.items():
        save(draw(DARK_COLORS), masters / f"weather_{name}.png")
        if name in LIGHT_OWN:
            save(draw(LIGHT_COLORS), light / f"weather_{name}.png")


if __name__ == "__main__":
    main()
