#!/usr/bin/env python3
"""Draw the holiday themes' music tile icons (assets/themes/<theme>/ui/
icon_music.png and icon_music_off.png): two joined notes with a dark outline,
as those themes' other pictures - Christmas: candy cane stems, ornaments for
heads; Holly & Ivy: gold, with holly on the beam. Playing: sound arcs beside
them. 60 x 60, drawn at 8x and shrunk.

Usage: make_holiday_music_icons.py"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

THEMES = Path(__file__).resolve().parents[1] / "themes"
K = 8
N = 60 * K
DARK = (43, 26, 20, 255)
CLEAR = (0, 0, 0, 0)


def u(v):
    return round(v * K)


def layer():
    im = Image.new("RGBA", (N, N), CLEAR)
    return im, ImageDraw.Draw(im)


def filled(mask, paint):
    out = Image.new("RGBA", (N, N), CLEAR)
    out.paste(paint, (0, 0), mask)
    return out


def masks():
    """The heads' and the stems + beam's shapes."""
    heads = Image.new("L", (N, N), 0)
    for x in (17, 38):
        one = Image.new("L", (N, N), 0)
        ImageDraw.Draw(one).ellipse([u(x - 8.5), u(40), u(x + 8), u(53)], fill=255)
        heads = ImageChops.lighter(heads, one.rotate(15, center=(u(x), u(46.5)), resample=Image.BICUBIC))
    frame = Image.new("L", (N, N), 0)
    d = ImageDraw.Draw(frame)
    for x, top in ((20.5, 17), (41.5, 13)):
        d.rectangle([u(x), u(top), u(x + 5), u(46)], fill=255)
    d.polygon([(u(20.5), u(14)), (u(46.5), u(8.5)), (u(46.5), u(18)), (u(20.5), u(23.5))], fill=255)
    return heads, frame


def arcs(d, color):
    for r in (0, 4.5):
        d.arc([u(1.5 + r), u(22 + r), u(17 - r + 2), u(42 - r)], 130, 230, fill=color, width=u(1.7))
        d.arc([u(40.5 + r), u(22 + r), u(56 - r), u(42 - r)], -50, 50, fill=color, width=u(1.7))


def leaf(im, x, y, angle):
    one, d = layer()
    d.polygon([(u(x + a), u(y + b)) for a, b in ((0, 0), (3, -3.4), (5, -2.2), (7.5, -3.6), (9, -1.8), (12.5, 0), (9, 1.8), (7.5, 3.6), (5, 2.2), (3, 3.4))],
              fill=(47, 143, 78, 255), outline=(20, 60, 34, 255), width=u(0.7))
    im.alpha_composite(one.rotate(angle, center=(u(x), u(y)), resample=Image.BICUBIC))


def note(theme, on):
    heads, frame = masks()
    im, d = layer()
    both = ImageChops.lighter(heads, frame)
    if on:
        arcs(d, (232, 72, 80, 255) if theme == "holly_ivy" else (255, 212, 74, 255))
        im.paste(CLEAR, (0, 0), both.filter(ImageFilter.MaxFilter(u(2.6) | 1)))
    im.alpha_composite(filled(both.filter(ImageFilter.MaxFilter(u(1.4) | 1)), Image.new("RGBA", (N, N), DARK)))
    if theme == "christmas":
        stripes = Image.new("RGBA", (N, N), (255, 248, 238, 255))
        s = ImageDraw.Draw(stripes)
        for y in range(-60, 120, 9):
            s.polygon([(0, u(y)), (N, u(y - 30)), (N, u(y - 25.5)), (0, u(y + 4.5))], fill=(214, 40, 47, 255) if on else (150, 44, 48, 255))
        im.alpha_composite(filled(frame, stripes))
        im.alpha_composite(filled(heads, Image.new("RGBA", (N, N), (47, 158, 91, 255) if on else (34, 92, 58, 255))))
    else:
        gold = Image.new("RGBA", (N, N), (217, 172, 74, 255) if on else (158, 128, 66, 255))
        im.alpha_composite(filled(both, gold))
    shine, d = layer()
    for x in (17, 38):
        d.ellipse([u(x - 5), u(42.3), u(x - 0.5), u(45.3)], fill=(255, 255, 255, 150 if on else 60))
    im.alpha_composite(shine.filter(ImageFilter.GaussianBlur(u(0.5))))
    if theme == "holly_ivy":
        leaf(im, 32, 14.5, 25)
        leaf(im, 31, 15, 170)
        d = ImageDraw.Draw(im)
        for x, y in ((29.5, 13), (33.5, 12.6), (31.6, 16.4)):
            d.ellipse([u(x - 2.3), u(y - 2.3), u(x + 2.3), u(y + 2.3)], fill=(206, 32, 41, 255), outline=(94, 12, 18, 255), width=u(0.6))
    return im.resize((60, 60), Image.LANCZOS)


for name in ("christmas", "holly_ivy"):
    for on in (True, False):
        note(name, on).save(THEMES / name / "ui" / f"icon_music{'' if on else '_off'}.png", optimize=True)
