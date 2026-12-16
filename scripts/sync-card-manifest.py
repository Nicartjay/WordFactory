"""Rewrites PAINTED_CARD_IDS from the webp files on disk and deletes any copperplate .svg a painting replaced."""
import os, re
import pathlib
ROOT = str(pathlib.Path(__file__).resolve().parent.parent / "client")
cards = f"{ROOT}/public/cards"
thumbs = f"{cards}/thumb"
ids = sorted(f[:3] for f in os.listdir(cards) if re.fullmatch(r"\d{3}\.webp", f) and os.path.exists(f"{thumbs}/{f}"))
path = f"{ROOT}/src/components/cards/paintedCardIds.ts"
s = open(path).read()
new_list = ",".join(f'"{i}"' for i in ids)
s = re.sub(r'new Set<string>\(\[.*?\]\);', f'new Set<string>([{new_list}]);', s, count=1, flags=re.S)
open(path, "w").write(s)
removed = []
for i in ids:
    svg = f"{cards}/{i}.svg"
    if os.path.exists(svg):
        os.remove(svg); removed.append(i)
left = sorted(f[:3] for f in os.listdir(cards) if f.endswith(".svg"))
print(f"painted: {len(ids)}  svg removed: {len(removed)}  svg still in use: {left}")
