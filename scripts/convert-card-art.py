"""Turns the 2048px paintings that gflow-cli saved (NNN.jpg or NNN.png) into the files the game loads.

Writes client/public/cards/NNN.webp (512), client/public/cards/thumb/NNN.webp (256) and
client/art-src/cards/NNN.jpg (512 original). A paper-white margin the painting sometimes gets is trimmed first.
Run it, then `python3 scripts/sync-card-manifest.py`. No image is generated here; it only converts files.
"""
import os, sys
import numpy as np
from PIL import Image

def trim_white_margin(im):
    """Crop a uniform near-white border (a paper margin the painting sometimes gets) plus a small safety inset."""
    a = np.asarray(im.convert("L")).astype(float)
    h, w = a.shape
    def run(get, n):
        for i in range(n):
            if get(i).mean() < 200:
                return i
        return n
    m = max(run(lambda i: a[i], h // 3), run(lambda i: a[h - 1 - i], h // 3),
            run(lambda i: a[:, i], w // 3), run(lambda i: a[:, w - 1 - i], w // 3))
    if m < 4:
        return im, 0
    m += 10
    return im.crop((m, m, w - m, h - m)), m

import pathlib
SRC = os.environ.get("CARD_ART_SRC", str(pathlib.Path.home() / "Downloads/gflow-cli/wordfactory-cards"))
ROOT = str(pathlib.Path(__file__).resolve().parent.parent / "client")
done = []
for n in range(101, 201):
    nid = f"{n:03d}"
    path = next((os.path.join(SRC, f"{nid}{e}") for e in (".jpg", ".png") if os.path.exists(os.path.join(SRC, f"{nid}{e}"))), None)
    if not path:
        continue
    im = Image.open(path).convert("RGB")
    if im.size[0] != im.size[1]:
        print("NOT SQUARE", nid, im.size); continue
    im, trimmed = trim_white_margin(im)
    if trimmed:
        print("trimmed", nid, trimmed, "px margin")
    big = im.resize((512, 512), Image.LANCZOS)
    big.save(f"{ROOT}/art-src/cards/{nid}.jpg", quality=92, optimize=True)
    big.save(f"{ROOT}/public/cards/{nid}.webp", "WEBP", quality=82, method=6)
    im.resize((256, 256), Image.LANCZOS).save(f"{ROOT}/public/cards/thumb/{nid}.webp", "WEBP", quality=80, method=6)
    done.append(nid)
print(len(done), "converted:", done[0] if done else None, "..", done[-1] if done else None)
