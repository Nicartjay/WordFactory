#!/usr/bin/env python3
"""
Turns the raw tray images from scripts/generate-gemini-tray-textures.mjs into the WebP files the 3D tray loads
(client/public/textures/tray-*.webp): an albedo per surface plus a grey height map for bump.

    python3 -I scripts/make-tray-texture-maps.py <review-folder>

Each albedo is colour-matched to the tray's original palette (so the board keeps its look) and the felt gets the
baked edge shadow that makes the floor read as recessed. Screws and bolt heads are cropped square and kept transparent.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / "client/public/textures"
out.mkdir(parents=True, exist_ok=True)


def load(name):
    return Image.open(src / f"{name}.png").convert("RGBA")


def match_mean(img, target, lo=0.45, hi=1.5):
    """Scale each channel so the picture's average colour lands on `target` (the original tray palette)."""
    a = np.asarray(img.convert("RGB")).astype(np.float32)
    mean = a.reshape(-1, 3).mean(axis=0)
    gain = np.clip(np.array(target, dtype=np.float32) / np.maximum(mean, 1), lo, hi)
    return Image.fromarray(np.clip(a * gain, 0, 255).astype(np.uint8), "RGB")


def height_map(img, radius, strength, size):
    """Grey height: the picture minus its own blur, so only the fine relief (grain, fibre, brushing) is left."""
    g = img.convert("L").resize((size, size), Image.LANCZOS)
    a = np.asarray(g).astype(np.float32)
    blur = np.asarray(g.filter(ImageFilter.GaussianBlur(radius))).astype(np.float32)
    d = (a - blur) * strength
    return Image.fromarray(np.clip(128 + d, 0, 255).astype(np.uint8), "L")


def rough_map(img, base, spread, size=256):
    """Roughness (green channel): `base` grey, with the fine relief pushing it a little up or down."""
    h = np.asarray(height_map(img, 4, 3.0, size)).astype(np.float32)
    return Image.fromarray(np.clip(base + (h - 128) * spread, 0, 255).astype(np.uint8), "L")


def save(img, name, q, size=None, **kw):
    if size:
        img = img.resize((size, size), Image.LANCZOS)
    p = out / f"{name}.webp"
    img.save(p, "WEBP", quality=q, method=6, **kw)
    print(f"{p.name}: {p.stat().st_size // 1024} KB")


# ---- wood: grain runs along X, colours match the old procedural walnut
rail = match_mean(load("wood-rail"), (97, 57, 30))
save(rail, "tray-wood-rail", 84, 1024)
save(height_map(rail, 4, 3.0, 512), "tray-wood-rail-bump", 70)
save(rough_map(rail, 150, 0.6), "tray-wood-rail-rough", 70)

slab = match_mean(load("wood-slab"), (58, 34, 18))
save(slab, "tray-wood-slab", 84, 1024)
save(height_map(slab, 4, 3.4, 512), "tray-wood-slab-bump", 70)
save(rough_map(slab, 175, 0.5), "tray-wood-slab-rough", 70)

# ---- felt with baked edge occlusion (the floor sits lower than the rails)
felt = match_mean(load("felt"), (52, 65, 83))
fa = np.asarray(felt.resize((1024, 1024), Image.LANCZOS)).astype(np.float32)
n = 1024
ys, xs = np.mgrid[0:n, 0:n].astype(np.float32)
ex = np.minimum(xs, n - 1 - xs) / (n * 0.12)
ey = np.minimum(ys, n - 1 - ys) / (n * 0.12)
edge = np.clip(np.minimum(ex, ey), 0, 1)
ao = 0.55 + 0.45 * edge * edge * (3 - 2 * edge)
felt_ao = Image.fromarray(np.clip(fa * ao[..., None], 0, 255).astype(np.uint8), "RGB")
save(felt_ao, "tray-felt", 84)
save(height_map(felt, 2.5, 3.6, 512), "tray-felt-bump", 70)

# ---- brushed brass: used on the trim strips and the studs
brass = match_mean(load("brass"), (214, 176, 84), 0.7, 1.3)
save(brass, "tray-brass", 84, 512)
save(height_map(brass, 3, 3.0, 512), "tray-brass-bump", 70)
save(rough_map(brass, 120, 0.9), "tray-brass-rough", 70)


# ---- screw and bolt heads: tight square crop, transparent outside
def square_object(name, size, pad=0):
    im = load(name)
    box = im.getchannel("A").point(lambda v: 255 if v > 24 else 0).getbbox()
    im = im.crop(box)
    w, h = im.size
    side = max(w, h) + pad * 2
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - w) // 2, (side - h) // 2))
    return canvas.resize((size, size), Image.LANCZOS)


screw = square_object("screw-head", 384)
save(screw, "tray-screw", 86, None, exact=True)
nut = square_object("hex-nut", 384)
save(nut, "tray-hexnut", 86, None, exact=True)
print("done ->", out)
