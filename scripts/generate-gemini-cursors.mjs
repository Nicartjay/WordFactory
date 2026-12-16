import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the game's mouse cursors with Nano Banana 3 (native alpha), then shrinks them to
 * 32x32 and 64x64 PNGs for CSS `cursor: image-set(...)`.
 *
 *   arrow       default pointer
 *   hand-point  link / button hand
 *   hand-open   grab
 *   hand-fist   grabbing
 *   forbidden   not-allowed
 *   text        I-beam over text fields
 *
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *
 *   node scripts/generate-gemini-cursors.mjs [--only=arrow,hand-point] [--install]
 *
 * Raw 1K renders and the trimmed previews go to a temp review folder; --install writes
 * client/public/cursors/<name>.png (32px) and <name>@2x.png (64px).
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "client/public/cursors");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-cursor-review");
const MODEL = "gemini-nano-banana-3";
const API = "https://generativelanguage.googleapis.com/v1beta";

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",") : [];
const INSTALL = process.argv.includes("--install");
// --reuse: skip the API and rebuild from the raw renders already in the review folder
const REUSE = process.argv.includes("--reuse");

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
  "A single small game-UI mouse cursor icon, drawn as a clean hand-painted illustration with bold shapes that stay readable when shrunk to 32 pixels. " +
  "Warm antique brass and gold with dark walnut-brown accents, soft highlight on the upper left. " +
  "A thick, clean, near-black dark brown outline of even width all the way around the whole shape so it reads on both a dark wooden desk and cream paper. " +
  "Centred, one object only, large in the frame with a small margin, on a fully transparent background, no ground shadow, no glow halo, no background. " +
  "NO text, NO letters, NO numbers, NO emoji, NO logos, NO sparkle clutter.";

const JOBS = [
  {
    id: "arrow",
    tip: "tip-left",
    prompt:
      "A classic mouse arrow pointer, a slim kite-shaped arrow with the sharp tip at the very top left, tilted so the tip points up and to the left, " +
      "made of polished brass with a darker walnut-brown inner facet down one side, and a single tiny four-point gold glint near the tip. " +
      STYLE,
  },
  {
    id: "hand-point",
    tip: "tip",
    prompt:
      "A pointing hand cursor: a gloved wizard hand in a cream leather glove with a brass cuff and a small brass button, index finger extended straight up with the fingertip at the very top, " +
      "the other three fingers curled down and the thumb tucked on the side. Seen from the front. " +
      STYLE,
  },
  {
    id: "hand-open",
    prompt:
      "An open grabbing hand cursor: a gloved wizard hand in a cream leather glove with a brass cuff, palm facing the viewer, fingers together and slightly spread and pointing up, thumb out to the side, as if about to pick something up. " +
      STYLE,
  },
  {
    id: "hand-fist",
    prompt:
      "A closed grabbing hand cursor: a gloved wizard hand in a cream leather glove with a brass cuff, fingers curled tightly into a gripping fist, knuckles facing up, thumb wrapped over the fingers, as if holding something. " +
      STYLE,
  },
  {
    id: "text",
    prompt:
      "A text-edit I-beam cursor: a tall, slim, perfectly vertical antique brass I-beam, thin straight shaft with a small flared serif bar at the top and an identical one at the bottom, " +
      "like a typesetter's brass sort or a slim pen nib stood upright, polished brass with one darker walnut-brown facet down the right side. Straight and symmetrical, much taller than wide. " +
      STYLE,
  },
  {
    id: "forbidden",
    prompt:
      "A not-allowed cursor: a round antique brass seal medallion with a thick dark red enamel ring and a single diagonal dark red enamel bar crossing it from the upper left to the lower right, a plain empty dark walnut centre. " +
      STYLE,
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(job) {
  let lastErr = "not attempted";
  const imageConfig = { aspectRatio: "1:1", background: "transparent" };
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(`${API}/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: job.prompt }] }],
          generationConfig: { responseModalities: ["IMAGE"], imageConfig },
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

// Trims to the alpha bbox, drops stray specks, adds a solid dark-brown outline (so a cream glove still
// reads on cream paper), pads to a square, bleeds edge colour (no white fringe), and writes a 32px and a
// 64px PNG. Prints the hotspot in 32px coordinates: "tip" = topmost opaque pixel (arrow, pointing finger),
// "centre" = middle of the image.
const SHRINK_PY = `
import sys, json
from PIL import Image, ImageFilter, ImageChops
src, out32, out64, prev, hot = sys.argv[1:6]
im = Image.open(src).convert("RGBA")
a = im.getchannel("A")
if a.getextrema()[0] > 200:
    sys.stderr.write("no real transparency" + chr(10)); sys.exit(3)
mask = a.point(lambda v: 255 if v >= 24 else 0).filter(ImageFilter.MedianFilter(5))
box = mask.getbbox()
if not box: sys.exit(2)
im = im.crop(box)
w, h = im.size
side = max(w, h)
# outline about 1.1 px wide at 32px, so side/32 * 1.1
ring = max(6, round(side / 32 * 1.1))
pad = ring + max(2, round(side * 0.03))
S = side + pad * 2
sq = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sq.paste(im, ((S - w) // 2, (S - h) // 2))
al = sq.getchannel("A").point(lambda v: v if v >= 24 else 0)
grown = al.point(lambda v: 255 if v > 0 else 0).filter(ImageFilter.GaussianBlur(ring * 0.75)).point(lambda v: 255 if v > 40 else 0)
grown = grown.filter(ImageFilter.GaussianBlur(1.2))
# the outline keeps the shape alpha where it is already solid; elsewhere it is the grown mask
outline = Image.new("RGBA", (S, S), (34, 20, 10, 255))
outline.putalpha(grown)
out = Image.alpha_composite(outline, sq)
# bleed colour into transparent pixels so LANCZOS never mixes white or black into the edge
r, g, b, aa = out.split()
rgb = Image.merge("RGB", (r, g, b))
solid = aa.point(lambda v: 255 if v > 200 else 0)
bleed = rgb.copy()
for _ in range(6):
    bleed = bleed.filter(ImageFilter.MaxFilter(3))
    bleed.paste(rgb, mask=solid)
    rgb = Image.composite(rgb, bleed, solid)
clean = Image.merge("RGBA", (*rgb.split(), aa))
for size, dst in ((32, out32), (64, out64)):
    clean.resize((size, size), Image.LANCZOS).save(dst, optimize=True)
c32 = Image.open(out32).convert("RGBA")
pa = c32.getchannel("A").load()
tip = None
for y in range(32):
    xs = [x for x in range(32) if pa[x, y] > 110]
    if xs:
        tip = (xs[0] if sys.argv[6] == "tip-left" else (xs[0] + xs[-1]) // 2, y)
        break
centre = (16, 16)
big = clean.resize((256, 256), Image.LANCZOS)
back = Image.new("RGBA", (256, 256), (70, 52, 36, 255)); back.alpha_composite(big); back.save(prev)
json.dump({"tip": tip, "centre": centre}, open(hot, "w"))
print(json.dumps({"trim": box, "tip": tip}))
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
const todo = JOBS.filter((j) => ONLY.length === 0 || ONLY.includes(j.id));
console.log(`Generating ${todo.length} cursor(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);
if (INSTALL) fs.mkdirSync(OUT_DIR, { recursive: true });

let failures = 0;
await Promise.all(
  todo.map(async (job) => {
    try {
      const rawPath = path.join(REVIEW_DIR, `${job.id}.raw.png`);
      if (!(REUSE && fs.existsSync(rawPath))) fs.writeFileSync(rawPath, await generateImage(job));
      const o32 = path.join(REVIEW_DIR, `${job.id}.png`);
      const o64 = path.join(REVIEW_DIR, `${job.id}@2x.png`);
      const prev = path.join(REVIEW_DIR, `${job.id}.preview.png`);
      const hot = path.join(REVIEW_DIR, `${job.id}.hotspot.json`);
      const info = execFileSync("python3", ["-I", "-c", SHRINK_PY, rawPath, o32, o64, prev, hot, job.tip ?? "centre"], {
        stdio: ["ignore", "pipe", "inherit"],
      })
        .toString()
        .trim();
      console.log(`  ${job.id} ok ${info} (${fs.statSync(o32).size} B / ${fs.statSync(o64).size} B)`);
      if (INSTALL) {
        fs.copyFileSync(o32, path.join(OUT_DIR, `${job.id}.png`));
        fs.copyFileSync(o64, path.join(OUT_DIR, `${job.id}@2x.png`));
      }
    } catch (err) {
      failures++;
      console.log(`  ${job.id} FAILED: ${err.message}`);
    }
  })
);
process.exit(failures ? 1 : 0);
