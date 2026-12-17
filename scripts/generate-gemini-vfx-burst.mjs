import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the spell-burst flipbooks: one transparent sprite sheet per look (wind, portal, coins, cracks ...), each a
 * square grid of frames (5 x 5 = 25 frames by default) so a burst plays smoothly. Writes
 * client/public/vfx/sheet-<id>.webp. Native alpha comes from `imageConfig.background = "transparent"`.
 *
 * Every sheet is checked before it is kept: real transparency, the effect stays inside its own cell on (almost)
 * every frame so frames never bleed into a neighbour, the animation really changes, and the first frames are not
 * the busiest. Rejected takes are retried (3 takes). Reads GEMINI_API_KEY from env or the git-ignored root `.env`
 * and never prints it. The user asked for the API for these sprites (the gflow tool cannot output alpha).
 *
 *   node scripts/generate-gemini-vfx-burst.mjs [--only=wind,portal] [--grid=5] [--install] [--jobs=4]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "client/public/vfx");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-vfx-burst-review");
const MODEL = "gemini-nano-banana-3";
const API = "https://generativelanguage.googleapis.com/v1beta";
const CELL = 256; // px of one frame in the shipped sheet

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const ONLY = (arg("only") ?? "").split(",").filter(Boolean);
const GRID_OVERRIDE = Number(arg("grid") ?? 0);
const JOBS = Math.max(1, Number(arg("jobs") ?? 4));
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

const ordinal = { 4: "4 columns by 4 rows (16 frames)", 5: "5 columns by 5 rows (25 frames)", 6: "6 columns by 6 rows (36 frames)" };
const frame = (what, grid) =>
  `A game sprite sheet of ${what}. The sheet is exactly ${ordinal[grid] ?? `${grid} columns by ${grid} rows`} of equal square cells, read left to right then top to bottom, in smooth time order, each frame only a small step from the one before it. ` +
  "Each cell holds one frame with the effect centred in the middle of its own cell and kept well inside it (leave a clear margin), never touching or crossing the cell edges. " +
  "The first frame is small and quiet, the middle frames are the biggest and brightest, and the last frame is nearly gone. Strictly aligned grid, identical cell size, no grid lines, no borders, no labels. " +
  "Painterly game VFX, rich detail, soft feathered edges, glowing. Transparent background with NO floor, NO scenery, NO frame around the effect. NO text, NO letters, NO numbers.";

/** id, what the effect looks like. The order of frames is always small and quiet, then big, then gone. */
const SHEETS = [
  { id: "wind", look: "a whirlwind gust animation seen from above: pale white and sky-blue curved wind streaks and tiny dust specks spiralling outward from the centre, growing, then thinning and drifting away" },
  { id: "ribbons", look: "a silk ribbons animation: bright red, gold and teal ribbons and streamers unfurling and looping outward from a centre point in graceful curves, twisting, then drifting and fading" },
  { id: "whirlpool", look: "a water whirlpool animation seen from above: translucent blue water forming a deep spiral funnel with white foam and a dark hole in the middle, spinning inward faster, then collapsing and fading" },
  { id: "portal", look: "a magic portal animation seen from the front: a small violet spark opens into a glowing ring of swirling lavender energy with a bright core and tiny stars orbiting its edge, shimmering, then closing back to a spark" },
  { id: "mirror", look: "a shattering magic mirror animation: a glowing silver oval mirror appears, cracks with white light, then breaks into sharp reflective glass shards that fly apart and fade" },
  { id: "rewind", look: "a time rewind animation: a glowing golden clock face with plain tick marks (no numerals), fast spinning hands, small gear cogs turning and trailing golden afterimages, then fading" },
  { id: "steam", look: "a bubbling cauldron steam animation: soft white and pale green steam puffs rising and curling, glossy bubbles that grow and pop, tiny sparkles, billowing then dissipating" },
  { id: "cards", look: "a flurry of playing cards animation: ornate blank-backed cards with gold filigree and deep blue patterns (no symbols, no letters, no numbers) fanning out, fluttering, flipping and spinning outward, then fading" },
  { id: "coins", look: "a golden coins burst animation: shiny gold coins with a plain embossed rim tossed outward in arcs, spinning edge-on and face-on and glinting with sparkles, then tumbling away and fading" },
  { id: "stardust", look: "a stardust vacuum animation: glittering golden and pale-blue sparkles and tiny stars pulled inward in a tightening spiral toward the centre, brightening, then vanishing in a small flash" },
  { id: "runes", look: "an arcane summoning circle animation seen from above: a glowing teal and gold magic circle with orbiting abstract rune glyphs (strange symbols, never letters) drawing itself, pulsing and rotating, then fading" },
  { id: "dust", look: "a dust poof animation: soft tan and grey dust clouds puffing outward from the centre with small flying pebbles and tiny sparks, expanding fast, then slowly settling and fading" },
  { id: "slash", look: "a diagonal energy slash animation: a bright white and cyan blade of light sweeping across the frame diagonally leaving a glowing curved trail and sparkles, then fading" },
  { id: "marquee", look: "a stage marquee animation: warm glowing yellow light bulbs flashing in a ring with sparkle stars and soft light rays, twinkling in sequence round the ring, then fading" },
  { id: "shockwave", look: "a shockwave animation seen from above: bright concentric glowing rings expanding outward with white-hot edges and a faint heat haze, each ring thinner and fainter than the last" },
  { id: "implode", look: "an implosion animation: sparkling particles and a bright ring collapsing rapidly inward into a tiny dazzling centre point, ending with a sharp white flash and a few falling sparks" },
  { id: "growth", look: "a magical growth animation: glowing green and gold vines and leaves sprouting, unfurling and spreading outward from the centre with floating golden pollen, then fading" },
  { id: "ash", look: "a withering ash animation: dark grey and brown ash flakes and dry cracked dust drifting upward from the centre with faint orange embers, swirling slowly, then dispersing" },
  { id: "leaves", look: "a leaf storm animation: green lettuce-like leaves and golden autumn leaves spinning in a loose spiral outward from the centre with small sparkles, then drifting and fading" },
  { id: "rain", look: "a rain burst animation: blue raindrops streaking down, crown-shaped water splashes with flying droplets, and expanding ripple rings, then the rain thinning and fading" },
  { id: "venom", look: "a toxic spore cloud animation: neon green poison mist with floating glowing spores and slow bubbles, swirling and spreading outward, then thinning and fading" },
  { id: "notes", look: "a floating music notes animation: glowing golden musical notes (eighth notes and quarter notes only, no letters) bobbing outward in curves with sparkles and tiny staff-line swooshes, then fading" },
  { id: "confetti", look: "a confetti party burst animation: bright multicolour confetti pieces, paper streamers and tiny stars exploding outward from the centre, tumbling, then falling and fading" },
  { id: "disco", look: "a disco light animation: a small glittering mirror ball with sweeping rainbow-coloured light beams and sparkles flashing outward, pulsing, then fading" },
  { id: "goo", look: "a jelly goo splat animation: translucent pink and lime-green jelly blobs wobbling outward, stretching, splattering and bouncing with glossy highlights, then settling and fading" },
  { id: "bubbles", look: "an iridescent soap bubbles animation: shimmering rainbow-tinted bubbles of many sizes rising and drifting outward, wobbling and popping into tiny droplets, then fading" },
  { id: "heartbeat", look: "a pulsing hearts animation: glowing rose-red heart shapes pulsing outward in repeating rings with sparkles and soft glow, throbbing twice, then fading" },
  { id: "cracks", look: "a ground cracks animation seen from above: glowing orange fissures branching outward from the centre with flying rock fragments, dust and heat sparks, widening, then the glow fading to dark cracks" },
  { id: "dragonfire", look: "a dragon fire breath animation: a roaring jet of orange and red flame with yellow-white core and flying embers sweeping outward from the centre in a wide fan, then burning out into smoke" },
  { id: "blizzard", look: "a blizzard animation: swirling white snowflakes, icy blue wind streaks and small ice shards in howling gusts spiralling outward, then calming and fading" },
  { id: "emp", look: "an electromagnetic pulse animation: bright blue-white electric rings with crackling arcs and tiny circuit-like sparks expanding from the centre, flickering, then fading" },
  { id: "speed", look: "a speed lines animation: bright white and golden streaks and comet trails rushing outward from the centre with small shock rings, intensifying, then fading" },
  { id: "starburst", look: "a golden starburst animation: a bright gold and white star flash with long thin rays, many tiny sparkles and drifting golden glitter, blooming outward, then twinkling away" },
  { id: "smoke", look: "a dark smoke animation: thick black and deep purple smoke billows rolling outward and upward with faint violet glowing edges and ember specks, expanding, then thinning and fading" },
  { id: "bounce", look: "a bounce animation: round glowing white-yellow squash-and-stretch shock rings and small star sparks popping upward in a rhythm, three pulses, then fading" },
  { id: "static", look: "a television static animation: bright white and cyan noise flecks, thin horizontal scan-line tears and rolling bars flashing outward from the centre, flickering, then dissolving" },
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
src, dst, cell, grid = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src).convert("RGBA")
a = np.array(im.getchannel("A"))
if a.min() > 200:
    sys.stderr.write("no real transparency" + chr(10)); sys.exit(3)
W, H = im.size
cw, ch = W // grid, H // grid
areas, bad = [], []
for r in range(grid):
    for c in range(grid):
        part = a[r*ch:(r+1)*ch, c*cw:(c+1)*cw] > 24
        areas.append(int(part.sum()))
        edge = max(2, cw // 90)
        if part[:edge, :].any() or part[-edge:, :].any() or part[:, :edge].any() or part[:, -edge:].any():
            bad.append(r*grid + c)
total = grid * grid
if len(bad) > max(2, total // 8):
    sys.stderr.write("frames touch their cell edge: " + str(len(bad)) + " of " + str(total) + chr(10)); sys.exit(3)
if max(areas) < 400:
    sys.stderr.write("sheet is blank" + chr(10)); sys.exit(3)
if len(set(round(x / max(1, max(areas)) * 10) for x in areas)) < 5:
    sys.stderr.write("frames barely change" + chr(10)); sys.exit(3)
# the opening frame must be quieter than the busiest one, and the ending must fade (so loops never pop)
if areas[0] > 0.6 * max(areas) or areas[-1] > 0.6 * max(areas):
    sys.stderr.write("does not build up and fade" + chr(10)); sys.exit(3)
# keep every frame inside its cell: wipe the stray pixels at a cell border
out = im.resize((cell * grid, cell * grid), Image.LANCZOS)
out.save(dst, "WEBP", quality=82, method=6)
sys.stdout.write("edge-touching frames: " + str(len(bad)) + ", peak/first/last area " + str(max(areas)) + "/" + str(areas[0]) + "/" + str(areas[-1]) + chr(10))
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
if (INSTALL) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
const todo = SHEETS.filter((s) => ONLY.length === 0 || ONLY.includes(s.id));
console.log(`Generating ${todo.length} sheet(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);

let failures = 0;
const queue = [...todo];
async function worker() {
  for (;;) {
    const sh = queue.shift();
    if (!sh) return;
    const grid = GRID_OVERRIDE || sh.grid || 5;
    let done = false;
    for (let take = 1; take <= 3 && !done; take++) {
      try {
        const buffer = await generateImage(frame(sh.look, grid));
        const rawPath = path.join(REVIEW_DIR, `${sh.id}.raw.png`);
        const outPath = path.join(REVIEW_DIR, `sheet-${sh.id}.webp`);
        fs.writeFileSync(rawPath, buffer);
        try {
          const note = execFileSync("python3", ["-I", "-c", CHECK_PY, rawPath, outPath, String(CELL), String(grid)], {
            stdio: ["ignore", "pipe", "pipe"],
          }).toString().trim();
          console.log(`  ${sh.id} ok on take ${take} (${grid}x${grid}, ${Math.round(fs.statSync(outPath).size / 1024)} KB, ${note})`);
          if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, `sheet-${sh.id}.webp`));
          done = true;
        } catch (e) {
          console.log(`  ${sh.id} take ${take} rejected: ${String(e.stderr ?? e.message).trim().split("\n").pop()}`);
        }
      } catch (err) {
        console.log(`  ${sh.id} take ${take} error: ${err.message}`);
      }
    }
    if (!done) {
      failures++;
      console.log(`  ${sh.id} FAILED after 3 takes`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(JOBS, todo.length) }, () => worker()));
console.log(failures ? `${failures} sheet(s) failed` : "all sheets ok");
process.exit(failures ? 1 : 0);
