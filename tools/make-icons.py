#!/usr/bin/env python3
"""Draws the app icon: a T-account (the accountant's debit/credit sketch) with postings
down each side and a gold double rule beneath it (the mark for a final total).

Run from the project folder:   python3 tools/make-icons.py
Needs Pillow (pip install pillow). Change the colors below to restyle the icon.
"""
import os
from PIL import Image, ImageDraw

BLUE = (0, 53, 148)       # Pitt royal blue
WHITE = (255, 255, 255)
SOFT = (188, 210, 255)    # the "postings"
GOLD = (255, 184, 28)     # the double rule

ROOT = os.path.join(os.path.dirname(__file__), '..')

# Everything is drawn on a 512 x 512 grid and scaled. (x0, y0, x1, y1, radius, color)
SHAPES = [
    (116, 108, 396, 152, 10, WHITE),   # the top of the T
    (236, 108, 276, 336, 10, WHITE),   # the stem
    (138, 186, 214, 200, 7, SOFT),     # debits
    (138, 226, 196, 240, 7, SOFT),
    (138, 266, 214, 280, 7, SOFT),
    (298, 206, 374, 220, 7, SOFT),     # credits
    (298, 246, 356, 260, 7, SOFT),
    (116, 370, 396, 382, 6, GOLD),     # the double rule
    (116, 394, 396, 406, 6, GOLD),
]
CENTER_Y = (108 + 406) / 2


def draw(size, scale, rounded):
    s = size * 4  # draw large, shrink for smooth edges
    k = s / 512
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(0.22 * s), fill=BLUE)
    else:
        d.rectangle([0, 0, s, s], fill=BLUE)

    def tx(x):
        return (256 + (x - 256) * scale) * k

    def ty(y):
        return (256 + (y - CENTER_Y) * scale) * k

    for x0, y0, x1, y1, r, color in SHAPES:
        d.rounded_rectangle([tx(x0), ty(y0), tx(x1), ty(y1)], radius=r * scale * k, fill=color)
    return img.resize((size, size), Image.LANCZOS)


def save(img, *parts):
    path = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)
    print('wrote', os.path.normpath(path), img.size)


# "any": rounded corners, for browsers and Android home screens
save(draw(512, 0.92, True), 'public', 'icons', 'icon-512.png')
save(draw(192, 0.92, True), 'public', 'icons', 'icon-192.png')
# "maskable": full-bleed, with everything inside the safe zone so Android can cut it into any shape
save(draw(512, 0.74, False).convert('RGB'), 'public', 'icons', 'icon-maskable-512.png')
# iPhone home screen: full-bleed square (iOS rounds the corners itself)
save(draw(180, 0.84, False).convert('RGB'), 'app', 'apple-icon.png')
# ---------------------------------------------------------------------------
# Browser tabs are tiny, so they get a simpler, chunkier drawing: just the T and the double rule.
# ---------------------------------------------------------------------------
TAB_SHAPES = [
    (84, 80, 428, 168, 18, WHITE),     # top of the T
    (212, 80, 300, 352, 18, WHITE),    # stem
    (84, 384, 428, 430, 12, GOLD),     # double rule
    (84, 452, 428, 498, 12, GOLD),
]


def draw_tab(size):
    s = size * 8
    k = s / 512
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(0.2 * s), fill=BLUE)
    for x0, y0, x1, y1, r, color in TAB_SHAPES:
        d.rounded_rectangle([x0 * k, y0 * k, x1 * k, y1 * k], radius=r * k, fill=color)
    return img.resize((size, size), Image.LANCZOS)


# An .ico file can hold several sizes; each one here is drawn for that size, not shrunk from a big one.
import io
import struct

pngs = []
for px in (16, 32, 48):
    buf = io.BytesIO()
    draw_tab(px).save(buf, format='PNG')
    pngs.append((px, buf.getvalue()))
header = struct.pack('<HHH', 0, 1, len(pngs))
offset = 6 + 16 * len(pngs)
entries = b''
body = b''
for px, data in pngs:
    entries += struct.pack('<BBBBHHII', px, px, 0, 0, 1, 32, len(data), offset)
    body += data
    offset += len(data)
with open(os.path.join(ROOT, 'app', 'favicon.ico'), 'wb') as f:
    f.write(header + entries + body)
print('wrote app/favicon.ico (16, 32, 48)')

rects = ''.join(
    f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="{r}" fill="rgb{c}"/>' for x0, y0, x1, y1, r, c in TAB_SHAPES
)
svg = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
    f'<rect width="512" height="512" rx="104" fill="rgb{BLUE}"/>{rects}</svg>\n'
)
with open(os.path.join(ROOT, 'app', 'icon.svg'), 'w') as f:
    f.write(svg)
print('wrote app/icon.svg')
