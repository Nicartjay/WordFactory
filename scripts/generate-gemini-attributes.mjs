import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the eight card attribute emblems with Nano Banana 3 as free-standing
 * icons (no square tile behind them) and writes transparent PNGs to
 * client/public/attributes/<name>.png.
 *
 * Nano Banana 3 (and only Nano Banana 3) renders real RGBA PNGs: the request
 * sets `generationConfig.imageConfig.background = "transparent"`, so no
 * chroma-key or fringe cleanup is needed. Each result is checked for a genuine
 * alpha range, then trimmed to its own bounds and centred on a square canvas.
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *
 *   node scripts/generate-gemini-attributes.mjs [--only=fire,frost] [--install]
 *
 * Without --install the results land in a review folder so they can be checked first.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "client/public/attributes");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-attributes-review");
const OUT_SIZE = 128;
// Only Nano Banana 3 supports `background: "transparent"`; there is deliberately no fallback model.
const MODEL = "gemini-nano-banana-3";
const API = "https://generativelanguage.googleapis.com/v1beta";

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

const STYLE =
  "A single free-standing game icon in a polished collectible-card style: a glossy hand-painted enamel and antique brass emblem, " +
  "bold readable silhouette, crisp dark outline, soft inner highlights and a gentle metallic bevel, rich saturated colour, " +
  "viewed straight-on and perfectly centred with a generous margin around it. It is an object on its own, NOT inside a square, " +
  "NOT on a tile, NOT on a plaque and NOT in a frame. " +
  "Transparent background with NO floor, NO cast shadow and NO glow around it. " +
  "NO text, NO letters, NO numbers, NO watermark, NO people, NO hands.";

const ICONS = [
  { id: "light", look: "a radiant golden sun emblem: a round brass disc with a bright warm-white enamel core and eight pointed gilded rays" },
  { id: "fire", look: "a roaring flame emblem: layered enamel flames from deep crimson through orange to pale yellow, set on a small brass base ring" },
  { id: "frost", look: "an ice crystal emblem: a six-armed snowflake of glassy pale-blue and white faceted ice with a bright cyan-blue glow in its centre and silver edging" },
  { id: "storm", look: "a lightning emblem: a thick jagged yellow-gold bolt with white-hot edges, wrapped by a small ring of deep blue storm cloud enamel" },
  { id: "shadow", look: "a night emblem: a polished violet-and-indigo crescent moon with a small four-pointed silver star beside it, with a deep purple enamel body and silver trim" },
  { id: "chrono", look: "a time emblem: an ornate brass hourglass with glass bulbs holding glowing teal sand, with brass caps top and bottom" },
  { id: "void", look: "a void emblem: a swirling dark purple and magenta spiral vortex with a black centre, wrapped in a thin amethyst ring" },
  { id: "gold", look: "a royal emblem: a three-pointed polished gold crown with small round red and blue jewels set along the band" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(prompt) {
  let lastErr = "not attempted";
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(`${API}/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ["IMAGE"],
            imageConfig: { aspectRatio: "1:1", background: "transparent" },
          },
        }),
      });
    } catch (e) {
      lastErr = `${MODEL}: ${String(e.message ?? e).slice(0, 80)}`;
      await sleep(3000);
      continue;
    }
    if (res.ok) {
      const json = await res.json();
      const img = (json?.candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
      if (img) return Buffer.from((img.inlineData ?? img.inline_data).data, "base64");
      lastErr = `${MODEL}: no image in response`;
      continue;
    }
    lastErr = `${MODEL}: HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404) throw new Error(lastErr);
    await sleep(Math.min(30_000, 4000 * 2 ** attempt));
  }
  throw new Error(lastErr);
}

const TRIM_PY = `
import sys
from PIL import Image
src, dst, size = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src).convert("RGBA")
alpha = im.getchannel("A")
lo, hi = alpha.getextrema()
if lo > 200:
    sys.stderr.write("no real transparency, alpha min " + str(lo) + chr(10))
    sys.exit(3)
box = alpha.point(lambda v: 255 if v >= 16 else 0).getbbox()
if not box:
    sys.exit(2)
im = im.crop(box)
w, h = im.size
side = max(w, h)
pad = max(2, round(side * 0.04))
canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (0, 0, 0, 0))
canvas.paste(im, ((side + pad * 2 - w) // 2, (side + pad * 2 - h) // 2), im)
canvas = canvas.resize((size, size), Image.LANCZOS)
canvas.save(dst)
`;

function trim(rawPath, outPath) {
  execFileSync("python3", ["-I", "-c", TRIM_PY, rawPath, outPath, String(OUT_SIZE)], { stdio: ["ignore", "inherit", "inherit"] });
}

fs.mkdirSync(REVIEW_DIR, { recursive: true });
const todo = ICONS.filter((i) => ONLY.length === 0 || ONLY.includes(i.id));
console.log(`Generating ${todo.length} emblem(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);

let failures = 0;
for (const icon of todo) {
  try {
    const buffer = await generateImage(`${STYLE}\n\nSubject: ${icon.look}.`);
    const rawPath = path.join(REVIEW_DIR, `${icon.id}.raw.png`);
    const outPath = path.join(REVIEW_DIR, `${icon.id}.png`);
    fs.writeFileSync(rawPath, buffer);
    trim(rawPath, outPath);
    console.log(`  ${icon.id} ok`);
    if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, `${icon.id}.png`));
  } catch (err) {
    failures++;
    console.log(`  ${icon.id} FAILED: ${err.message}`);
  }
}
process.exit(failures ? 1 : 0);
