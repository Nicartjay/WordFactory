import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the transparent sprite textures that the 3D spell effects use (fire,
 * smoke, sparks, lightning, ice, shockwave, runes, light rays, void, glitch).
 * Nano Banana 3 renders real RGBA PNGs via `imageConfig.background = "transparent"`.
 * Results are checked for genuine alpha, trimmed, and written as WebP files to
 * client/public/vfx/<id>.webp. Reads GEMINI_API_KEY from env or the root `.env`
 * (never printed).
 *
 *   node scripts/generate-gemini-vfx-sprites.mjs [--only=fire,smoke] [--install]
 *
 * Without --install the results stay in a review folder.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "client/public/vfx");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-vfx-review");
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

const BASE =
  "A single isolated visual-effects sprite for a real-time game, painted photorealistically with rich detail and soft feathered edges, " +
  "centred with a generous empty margin all around. Transparent background with NO floor, NO scenery, NO backdrop, NO frame, NO border. " +
  "NO text, NO letters, NO numbers, NO watermark, NO people, NO hands.";

// aspect: Gemini aspect ratio; square: pad the trimmed result to a square (rings and fans must stay centred)
const SPRITES = [
  { id: "fire", aspect: "1:1", square: true, size: 512, look: "a single billowing fireball puff seen from the front: a white-hot yellow core melting into orange and deep red flame tongues with soft translucent edges and tiny flying embers" },
  { id: "smoke", aspect: "1:1", square: true, size: 512, look: "a single volumetric puff of dark grey-brown smoke, lit softly from one side, with billowing curls and very soft translucent edges" },
  { id: "sparks", aspect: "1:1", square: true, size: 512, look: "a radial burst of glowing yellow-white sparks and orange embers flying outward from the centre, each with a short motion streak, on nothing else" },
  { id: "flare", aspect: "1:1", square: true, size: 512, look: "a bright white-gold star flare: an intense glowing core with soft light halo and thin long rays crossing at the centre" },
  { id: "lightning", aspect: "9:16", square: false, size: 640, look: "one tall vertical forked lightning bolt running from the very top edge to the very bottom edge, with a white-hot core, a bright electric cyan-blue glow and two or three thin branching forks" },
  { id: "ice", aspect: "1:1", square: true, size: 512, look: "a cluster of sharp translucent glassy ice crystal shards bursting upward from the centre, pale blue and white with bright refracted highlights and a cold glow" },
  { id: "frostmist", aspect: "1:1", square: true, size: 512, look: "a soft cloud of pale icy blue-white mist with tiny sparkling ice crystals drifting in it, very soft translucent edges" },
  { id: "shockwave", aspect: "1:1", square: true, size: 512, look: "a circular shockwave ring seen from directly above: a thin hollow ring of bright light and flung dust with a completely empty transparent centre and empty transparent outside" },
  { id: "rune", aspect: "1:1", square: true, size: 512, look: "a glowing golden magic summoning circle seen from directly above: concentric rings, geometric lines and ancient rune marks made of bright gold light, centred, with an empty transparent space between the lines" },
  { id: "rays", aspect: "1:1", square: true, size: 512, look: "golden divine light rays fanning out evenly from the exact centre like a sunburst, soft and translucent, fading to nothing toward the edges" },
  { id: "void", aspect: "1:1", square: true, size: 512, look: "a swirling spiral vortex seen from directly above: a black hole centre with violet and magenta spiral arms of cosmic dust and tiny stars, fading softly at the edges" },
  { id: "glitch", aspect: "1:1", square: true, size: 512, look: "a burst of cyan and magenta digital glitch fragments: scattered thin horizontal bars, torn pixel blocks and scan-line slices around a centre point" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(prompt, aspect) {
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
            imageConfig: { aspectRatio: aspect, background: "transparent" },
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
    if ([400, 401, 403, 404].includes(res.status)) throw new Error(lastErr);
    await sleep(Math.min(30_000, 4000 * 2 ** attempt));
  }
  throw new Error(lastErr);
}

const TRIM_PY = `
import sys
from PIL import Image
src, dst, size, square = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4] == "1"
im = Image.open(src).convert("RGBA")
alpha = im.getchannel("A")
lo, hi = alpha.getextrema()
if lo > 200:
    sys.stderr.write("no real transparency, alpha min " + str(lo) + chr(10))
    sys.exit(3)
box = alpha.point(lambda v: 255 if v >= 10 else 0).getbbox()
if not box:
    sys.exit(2)
im = im.crop(box)
w, h = im.size
pad = max(2, round(max(w, h) * 0.03))
if square:
    side = max(w, h) + pad * 2
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - w) // 2, (side - h) // 2), im)
else:
    canvas = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    canvas.paste(im, (pad, pad), im)
cw, ch = canvas.size
k = size / max(cw, ch)
canvas = canvas.resize((max(1, round(cw * k)), max(1, round(ch * k))), Image.LANCZOS)
canvas.save(dst, "WEBP", quality=88, method=6)
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
if (INSTALL) fs.mkdirSync(PUBLIC_DIR, { recursive: true });
const todo = SPRITES.filter((s) => ONLY.length === 0 || ONLY.includes(s.id));
console.log(`Generating ${todo.length} sprite(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);

let failures = 0;
for (const sp of todo) {
  try {
    const buffer = await generateImage(`${BASE}\n\nSubject: ${sp.look}.`, sp.aspect);
    const rawPath = path.join(REVIEW_DIR, `${sp.id}.raw.png`);
    const outPath = path.join(REVIEW_DIR, `${sp.id}.webp`);
    fs.writeFileSync(rawPath, buffer);
    execFileSync("python3", ["-I", "-c", TRIM_PY, rawPath, outPath, String(sp.size), sp.square ? "1" : "0"], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    console.log(`  ${sp.id} ok (${Math.round(fs.statSync(outPath).size / 1024)} KB)`);
    if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, `${sp.id}.webp`));
  } catch (err) {
    failures++;
    console.log(`  ${sp.id} FAILED: ${err.message}`);
  }
}
process.exit(failures ? 1 : 0);
