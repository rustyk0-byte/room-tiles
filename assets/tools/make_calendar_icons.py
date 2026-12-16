"""Draw the calendar tile's icons (masters/ui/, 160 x 160) in the weather
icons' flat style: the moon's 8 phases (calendar_tile.py MOON_PHASES),
sunrise, sunset, high and low tide, and the calendar itself (the tile
picker's row) - and the Light theme's own versions where its white tiles
need darker colors (assets/themes/light/ui/). Alpha on / off only. Replace
with hand-made art any time (same names); a theme may draw its own
(docs/THEMES.md).

    python3 assets/tools/make_calendar_icons.py
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

from PIL import Image, ImageChops

sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_weather_icons import (  # noqa: E402
    DARK_COLORS, LIGHT_COLORS, LIGHT_THEME, MASTERS, CLEAR, cut, disc, layer, over, save, stroke, u,
)

DARK = {
    **DARK_COLORS,
    "moon_dark": (84, 88, 96, 255),  # the moon's unlit part
    "crater": (214, 201, 152, 255),
    "horizon": (150, 154, 160, 255),
    "water": (79, 166, 245, 255),
    "arrow": (236, 240, 244, 255),
    "page": (236, 240, 244, 255),
    "page_top": (230, 72, 60, 255),
    "page_day": (150, 154, 160, 255),
    "page_today": (79, 166, 245, 255),
}
LIGHT = {
    **LIGHT_COLORS,
    "moon_dark": (196, 202, 212, 255),
    "crater": (170, 145, 64, 255),
    "horizon": (120, 128, 140, 255),
    "water": (32, 128, 220, 255),
    "arrow": (84, 96, 112, 255),
    "page": (214, 220, 228, 255),
    "page_top": (220, 56, 44, 255),
    "page_day": (120, 128, 140, 255),
    "page_today": (32, 128, 220, 255),
}

# each phase's place in the moon's month (0 new, 0.5 full): the crescents
# and gibbous ones drawn a little past halfway, so they read at 32 px
PHASES = {
    "new_moon": 0.0,
    "waxing_crescent": 0.16,
    "first_quarter": 0.25,
    "waxing_gibbous": 0.36,
    "full_moon": 0.5,
    "waning_gibbous": 0.64,
    "last_quarter": 0.75,
    "waning_crescent": 0.84,
}


def _mask(img: Image.Image) -> Image.Image:
    return img.getchannel("A")


def moon_phase(p: float, c) -> Image.Image:
    """The moon at `p` of its month, as seen from the north: the unlit part
    dim, the lit part (lit from the right while waxing) with three craters."""
    cx, cy, r = 50, 50, 40
    dark, dd = layer()
    disc(dd, cx, cy, r, c["moon_dark"])
    # the lit part: half the disc, with the terminator (an ellipse of width
    # r * |cos|) added (gibbous) or taken away (crescent)
    half, hd = layer()
    box = [u(cx - r), u(cy - r), u(cx + r), u(cy + r)]
    waxing = p <= 0.5
    if waxing:
        hd.pieslice(box, -90, 90, fill=(0, 0, 0, 255))  # (the right half)
    else:
        hd.pieslice(box, 90, 270, fill=(0, 0, 0, 255))
    k = abs(math.cos(2 * math.pi * p)) * r
    ell, ed = layer()
    ed.ellipse([u(cx - k), u(cy - r), u(cx + k), u(cy + r)], fill=(0, 0, 0, 255))
    frac = (1 - math.cos(2 * math.pi * p)) / 2  # (how much of it is lit)
    if frac <= 0.001:
        lit_a = Image.new("L", dark.size, 0)
    elif frac >= 0.999:
        lit_a = _mask(dark)
    elif frac < 0.5:
        lit_a = ImageChops.subtract(_mask(half), _mask(ell))
    else:
        lit_a = ImageChops.lighter(_mask(half), _mask(ell))
    lit = Image.new("RGBA", dark.size, c["moon"])
    lit.putalpha(ImageChops.multiply(lit_a, _mask(dark)))
    craters, cd = layer()
    for x, y, cr in ((36, 36, 7), (60, 58, 9), (40, 68, 5), (64, 30, 4.5)):
        disc(cd, x, y, cr, c["crater"])
    craters.putalpha(ImageChops.multiply(_mask(craters), lit.getchannel("A")))
    return over(dark, lit, craters)


def _arrow(d, x: float, y0: float, y1: float, w: float, fill) -> None:
    """An arrow from y0 to y1 (its head at y1)."""
    stroke(d, [(x, y0), (x, y1)], w, fill)
    h = 13 if y1 < y0 else -13
    stroke(d, [(x - 13, y1 + h), (x, y1), (x + 13, y1 + h)], w, fill)


def sun_edge(rising: bool, c) -> Image.Image:
    """Half a sun on the horizon, an arrow under it: up for sunrise, down
    for sunset."""
    hy = 60
    sun_im, sd = layer()
    disc(sd, 50, hy, 22, c["sun"])
    for k in range(5):
        a = math.pi + k * math.pi / 4
        p0 = (50 + math.cos(a) * 30, hy + math.sin(a) * 30)
        p1 = (50 + math.cos(a) * 40, hy + math.sin(a) * 40)
        stroke(sd, [p0, p1], 7, c["sun"])
    keep, kd = layer()  # (only what is above the horizon)
    kd.rectangle([0, 0, u(100), u(hy - 7)], fill=(0, 0, 0, 255))
    sun_im.putalpha(ImageChops.multiply(_mask(sun_im), _mask(keep)))
    line, ld = layer()
    stroke(ld, [(8, hy), (92, hy)], 7, c["horizon"])
    arrow, ad = layer()
    if rising:
        _arrow(ad, 50, 96, 74, 8, c["arrow"])
    else:
        _arrow(ad, 50, 72, 94, 8, c["arrow"])
    return over(sun_im, line, arrow)


def _wave(d, y: float, fill, w: float = 7) -> None:
    pts = [(x, y + 5 * math.sin((x - 10) / 80 * 4 * math.pi)) for x in range(10, 91, 2)]
    stroke(d, pts, w, fill)


def tide(high: bool, c) -> Image.Image:
    """Two waves and an arrow: high tide (the water up, the arrow up), low
    tide (the water down, the arrow down)."""
    im, d = layer()
    if high:
        _wave(d, 60, c["water"])
        _wave(d, 80, c["water"])
        _arrow(d, 50, 42, 10, 7, c["arrow"])
    else:
        _wave(d, 72, c["water"])
        _wave(d, 90, c["water"])
        _arrow(d, 50, 12, 46, 7, c["arrow"])
    return im


def calendar(c) -> Image.Image:
    """A calendar page: a red top with two rings, the days, today in blue."""
    im, d = layer()
    d.rounded_rectangle([u(12), u(18), u(88), u(90)], radius=u(10), fill=c["page"])
    top, td = layer()
    td.rounded_rectangle([u(12), u(18), u(88), u(90)], radius=u(10), fill=c["page_top"])
    band, bd = layer()
    bd.rectangle([0, 0, u(100), u(38)], fill=(0, 0, 0, 255))
    top.putalpha(ImageChops.multiply(_mask(top), _mask(band)))
    days, dd = layer()
    for row, y in enumerate((50, 64, 78)):
        for col, x in enumerate((26, 42, 58, 74)):
            key = "page_today" if (row, col) == (1, 2) else "page_day"
            dd.rounded_rectangle([u(x - 5), u(y - 4.5), u(x + 5), u(y + 4.5)], radius=u(2), fill=c[key])
    rings, rd = layer()
    for x in (32, 68):
        stroke(rd, [(x, 10), (x, 26)], 7, c["arrow"] if c is DARK else c["page_day"])
    page = over(im, top, days)
    return over(cut(page, rings, 3), rings)


ICONS = {
    **{f"moon_{n}": (lambda c, p=p: moon_phase(p, c)) for n, p in PHASES.items()},
    "sunrise": lambda c: sun_edge(True, c),
    "sunset": lambda c: sun_edge(False, c),
    "tide_high": lambda c: tide(True, c),
    "tide_low": lambda c: tide(False, c),
    "calendar": calendar,
}


def main() -> None:
    masters = Path(sys.argv[1]) if len(sys.argv) > 1 else MASTERS
    light = Path(sys.argv[2]) if len(sys.argv) > 2 else LIGHT_THEME
    for name, draw in ICONS.items():
        save(draw(DARK), masters / f"{name}.png")
        save(draw(LIGHT), light / f"{name}.png")
        if (light / f"{name}.png").read_bytes() == (masters / f"{name}.png").read_bytes():
            (light / f"{name}.png").unlink()  # (the same: the Light theme uses the master)


if __name__ == "__main__":
    main()
