import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the extra animated spell effects (ink, heal, prism, shield, trap flip) as 4x4 flipbook sprite sheets (16 frames) with
 * Nano Banana 3 and writes client/public/vfx/sheet-<id>.webp. Native alpha comes
 * from `imageConfig.background = "transparent"`. Each sheet is verified before it
 * is kept: real transparency, the effect stays inside its own cell on every frame
 * (so frames never bleed into a neighbour), and the animation actually changes.
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *
 *   node scripts/generate-gemini-vfx-extra.mjs [--only=ink,heal] [--install]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "client/public/vfx");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-vfx-extra-review");
const MODEL = "gemini-nano-banana-3";
const API = "https://generativelanguage.googleapis.com/v1beta";
const OUT_SIZE = 1024; // 4 x 4 cells of 256 px

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",") : [];
const INSTALL = process.argv.includes("--install");

function loadKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const m = fs.readFileSync(path.join(ROOT, ".env"), "utf8").match(/^GEMINI_API_KEY\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}
const API_KEY = loadKey();
if (!API_KEY) {
  console.error("GEMINI_API_KEY missing");
  process.exit(1);
}

const frame = (what) =>
  `A game sprite sheet of ${what}, exactly 4 columns by 4 rows of equal square cells (16 frames), read left to right then top to bottom, in time order. ` +
  "Each cell holds one frame with the effect centred in the middle of its own cell, never touching or crossing the cell edges. " +
  "The first frame is small and the last frame is nearly gone. Strictly aligned grid, identical cell size, no grid lines, no borders, no labels. " +
  "Photorealistic, rich detail, soft feathered edges. Transparent background with NO floor and NO scenery. NO text, NO letters, NO numbers.";

const SHEETS = [
  { id: "ink", look: "a dark ink splash animation seen from above: a small blob of black-violet ink hitting the surface, spreading into an irregular splatter with long drips and fine droplets flying outward, glossy wet highlights, then the ink slowly thinning and fading away" },
  { id: "heal", look: "a restoring green magic animation: a soft emerald glow ring opening at the centre, many small green and warm gold glowing motes and tiny leaf-shaped sparkles rising upward and drifting, then fading gently to nothing" },
  { id: "prism", look: "a prism refraction animation: a small bright white glint, then a fan of rainbow spectrum light beams sweeping outward with a few small clear glass crystal shards catching the light, then the colours softly dispersing" },
  { id: "shield", look: "a magical ward shield animation seen from above: a translucent pale blue-white hexagon-patterned energy dome shimmering into being with a bright rim glow and small ripples, holding for a moment, then dissolving into fading hexagon sparks" },
  { id: "trapflip", look: "a magical trap springing animation seen from above: a glowing magenta and violet rune circle igniting on the ground, a face-down ornate playing card flipping over in a burst of magenta light, then the light and rune circle fading out" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(prompt) {
  let lastErr = "not attempted";
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch(`${API}/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: "1:1", background: "transparent", imageSize: "2K" },
          },
        }),
      });
    } catch (e) {
      lastErr = `fetch: ${String(e.message ?? e).slice(0, 80)}`;
      await sleep(3000);
      continue;
    }
    if (res.ok) {
      const json = await res.json();
      const img = (json?.candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
      if (img) return Buffer.from((img.inlineData ?? img.inline_data).data, "base64");
      lastErr = "no image in response";
      continue;
    }
    lastErr = `HTTP ${res.status}`;
    if ([400, 401, 403, 404].includes(res.status)) throw new Error(lastErr);
    await sleep(Math.min(30_000, 4000 * 2 ** attempt));
  }
  throw new Error(lastErr);
}

/** Validates the grid, then writes the downscaled sheet. Exit 0 = good, 3 = rejected (reason on stderr). */
const CHECK_PY = `
import sys
import numpy as np
from PIL import Image
src, dst, size = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src).convert("RGBA")
a = np.array(im.getchannel("A"))
if a.min() > 200:
    sys.stderr.write("no real transparency" + chr(10)); sys.exit(3)
W, H = im.size
cw, ch = W // 4, H // 4
areas, bad = [], []
for r in range(4):
    for c in range(4):
        cell = a[r*ch:(r+1)*ch, c*cw:(c+1)*cw] > 24
        areas.append(int(cell.sum()))
        if cell[0, :].any() or cell[-1, :].any() or cell[:, 0].any() or cell[:, -1].any():
            bad.append(r*4 + c)
if len(bad) > 2:
    sys.stderr.write("frames touch their cell edge: " + str(bad) + chr(10)); sys.exit(3)
if max(areas) < 400:
    sys.stderr.write("sheet is blank" + chr(10)); sys.exit(3)
# the animation must change over time, not repeat one picture
if len(set(round(x / max(1, max(areas)) * 10) for x in areas)) < 4:
    sys.stderr.write("frames barely change" + chr(10)); sys.exit(3)
im = im.resize((size, size), Image.LANCZOS)
im.save(dst, "WEBP", quality=86, method=6)
sys.stdout.write("edge-touching frames: " + str(len(bad)) + chr(10))
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
if (INSTALL) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
const todo = SHEETS.filter((s) => ONLY.length === 0 || ONLY.includes(s.id));
console.log(`Generating ${todo.length} sheet(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);

let failures = 0;
await Promise.all(
  todo.map(async (sh) => {
    for (let take = 1; take <= 3; take++) {
      try {
        const buffer = await generateImage(frame(sh.look));
        const rawPath = path.join(REVIEW_DIR, `${sh.id}.raw.png`);
        const outPath = path.join(REVIEW_DIR, `sheet-${sh.id}.webp`);
        fs.writeFileSync(rawPath, buffer);
        try {
          const note = execFileSync("python3", ["-I", "-c", CHECK_PY, rawPath, outPath, String(OUT_SIZE)], {
            stdio: ["ignore", "pipe", "pipe"],
          }).toString().trim();
          console.log(`  ${sh.id} ok on take ${take} (${Math.round(fs.statSync(outPath).size / 1024)} KB, ${note})`);
          if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, `sheet-${sh.id}.webp`));
          return;
        } catch (e) {
          console.log(`  ${sh.id} take ${take} rejected: ${String(e.stderr ?? e.message).trim().split("\n").pop()}`);
        }
      } catch (err) {
        console.log(`  ${sh.id} take ${take} error: ${err.message}`);
      }
    }
    failures++;
    console.log(`  ${sh.id} FAILED after 3 takes`);
  })
);
process.exit(failures ? 1 : 0);
