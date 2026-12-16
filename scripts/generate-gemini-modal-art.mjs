import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the artwork the in-game modals (Help, Grimoire, Results) are built from,
 * with Nano Banana 3.
 *
 *   modal-frame  1:1   transparent  -> client/public/ui/modal-frame.png   (9-slice border-image, empty centre)
 *   modal-wood   21:9  opaque       -> client/public/ui/modal-wood.jpg    (header and tab strips)
 *   modal-paper  1:1   opaque       -> client/public/ui/modal-paper.jpg   (calm cream body, readable text)
 *   modal-plate  21:9  transparent  -> client/public/ui/modal-plate.png   (brass title plaque)
 *   book-cover   3:4   transparent       -> client/public/ui/book-cover.png    (leather spellbook cover on transparent, empty centre)
 *   book-endpaper 3:4  opaque       -> client/public/ui/book-endpaper.jpg (marbled paper inside the covers)
 *
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *
 *   node scripts/generate-gemini-modal-art.mjs [--only=modal-frame] [--install]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const UI_DIR = path.join(ROOT, "client/public/ui");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-modal-art-review");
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

const LOOK =
  "Photographic and tactile, like a real object from an old walnut workshop: real dark walnut wood grain, antique brushed brass, soft studio light from the upper left, subtle wear. " +
  "NOT glossy plastic, NOT neon, NO glow, NO sparkles, NO lens flare. NO text, NO letters, NO numbers, NO logos.";

const JOBS = [
  {
    id: "modal-frame",
    aspect: "1:1",
    opaque: false,
    out: "modal-frame.png",
    prompt:
      "A flat, straight-on, perfectly symmetric square picture frame with a completely empty centre. " +
      "Dark walnut wood frame with a shallow carved bevel and a thin brass inlay line, an even thickness of about 8 percent of the image width on all four sides. " +
      "Small antique brass corner brackets with tiny rivets on each of the four corners. " +
      "The straight sections between the corners are plain wood grain running along the edge with the thin brass line and NO ornaments, so they can be stretched. " +
      "Everything outside the frame and the whole empty area inside the frame is fully transparent. " +
      LOOK,
  },
  {
    id: "modal-wood",
    aspect: "21:9",
    opaque: true,
    out: "modal-wood.jpg",
    width: 1600,
    prompt:
      "A flat, straight-on, top-down close-up of dark walnut wood planks laid horizontally, fine grain running left to right, evenly lit, " +
      "one very thin brass strip running along the very bottom edge. No objects on it. Even tone so cream text on top stays readable. " +
      LOOK,
  },
  {
    id: "modal-paper",
    aspect: "1:1",
    opaque: true,
    out: "modal-paper.jpg",
    width: 1024,
    prompt:
      "A flat, straight-on, top-down close-up of clean aged cream paper stock, a very pale warm ivory, with fine fibres and a very faint soft vignette at the very edges only. " +
      "Evenly lit and calm so dark text on top stays easy to read. No stains, no folds, no writing, no objects. " +
      "NO text, NO letters, NO numbers, NO logos.",
  },
  {
    id: "modal-plate",
    aspect: "21:9",
    opaque: false,
    out: "modal-plate.png",
    prompt:
      "A single blank engraved antique brass title plaque, wide and thin with softly bevelled edges and four tiny rivets, straight-on, centred, on a transparent background. " +
      "Brushed warm brass with fine scratches, nothing written on it. " +
      LOOK,
  },
  {
    id: "book-cover",
    aspect: "3:4",
    opaque: false,
    out: "book-cover.png",
    prompt:
      "A flat, straight-on, top-down photograph of the front of one old leather-bound spellbook cover, as a single object with slightly rounded corners, on a fully transparent background. " +
      "The cover touches all four edges of the image, so there is no margin and no shadow around it. " +
      "Deep oxblood-brown full-grain leather with fine natural creases and scuffs, a blind-embossed double border line set in from the edges, " +
      "four antique brass corner caps with tiny rivets, and a vertical row of stitched leather seam along the left edge for the spine. " +
      "The large middle of the cover is plain, empty leather with a very faint circular embossed ring, no symbol and no lettering, because a plaque will be added on top. " +
      LOOK,
  },
  {
    id: "book-endpaper",
    aspect: "3:4",
    opaque: true,
    out: "book-endpaper.jpg",
    width: 768,
    prompt:
      "A flat, straight-on, top-down photograph of antique marbled endpaper, a fine swirled comb pattern in muted oxblood red, deep teal and cream with thin gold flecks, " +
      "aged and slightly mottled, evenly lit, filling the whole frame edge to edge. No objects, no folds. " +
      "NO text, NO letters, NO numbers, NO logos.",
  },
  {
    id: "desk-shadow",
    aspect: "16:9",
    opaque: false,
    out: "desk-shadow.png",
    prompt:
      "Soft, out-of-focus dappled shadows of leafy branches and a window frame, as cast by afternoon sun onto a table top. " +
      "Only the soft dark shadow shapes are drawn, in pure black with smooth feathered edges and varied density, spread over the whole frame, " +
      "and everything else is fully transparent. No objects, no leaves drawn in colour, no light areas, no text.",
  },
  {
    id: "grimoire-desk",
    aspect: "16:9",
    opaque: true,
    out: "grimoire-desk.jpg",
    width: 2048,
    prompt:
      "A straight-on, top-down photograph of a large antique dark walnut desk top, wide planks with visible grain, filling the whole frame edge to edge. " +
      "The surface is completely empty and calm, with no objects at all, no paper, no tools, no stains, so a book can be placed in the middle. " +
      "Warm soft light from the upper left, very gentle natural wear and tiny scratches, subtle film grain, slightly darker toward the corners. " +
      "NO text, NO letters, NO numbers, NO logos, NO people, NO hands.",
  },
  {
    id: "book-paper",
    aspect: "3:4",
    opaque: true,
    out: "book-paper.jpg",
    width: 900,
    prompt:
      "A flat, straight-on, top-down close-up of a single sheet of aged rag-paper parchment for an old workshop ledger, warm cream with a faint honey tint, " +
      "visible fine paper fibres and a very subtle laid-line grain, the outer edges slightly toasted and a little darker, the middle calm, light and evenly lit so dark text and small paintings sit on it easily. " +
      "No stains in the middle, no folds, no writing, no objects, no border lines. " +
      "NO text, NO letters, NO numbers, NO logos.",
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(job) {
  let lastErr = "not attempted";
  const configs = job.opaque
    ? [{ aspectRatio: job.aspect, background: "opaque", imageSize: "2K" }, { aspectRatio: job.aspect, background: "opaque" }]
    : [{ aspectRatio: job.aspect, background: "transparent" }];
  for (const imageConfig of configs) {
    for (let attempt = 0; attempt < 3; attempt++) {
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
      if ([401, 403].includes(res.status)) throw new Error(lastErr);
      if ([400, 404].includes(res.status)) break; // try the next config
      await sleep(Math.min(30_000, 4000 * 2 ** attempt));
    }
  }
  throw new Error(lastErr);
}

// Keeps the real alpha, trims transparent margins and reports the frame geometry.
const TRIM_PY = `
import sys, json
from PIL import Image
src, dst, mode = sys.argv[1], sys.argv[2], sys.argv[3]
im = Image.open(src).convert("RGBA")
alpha = im.getchannel("A")
lo, hi = alpha.getextrema()
if lo > 200:
    sys.stderr.write("no real transparency, alpha min " + str(lo) + chr(10))
    sys.exit(3)
box = alpha.point(lambda v: 255 if v >= 16 else 0).getbbox()
if not box:
    sys.exit(2)
if mode != "full":
    im = im.crop(box)
info = {"w": im.width, "h": im.height}
if mode == "frame":
    a = im.getchannel("A")
    w, h = im.size
    # the centre must be empty, otherwise this is a plaque and not a frame
    centre = a.getpixel((w // 2, h // 2))
    info["centreAlpha"] = centre
    if centre > 16:
        sys.stderr.write("frame centre is not transparent (alpha " + str(centre) + ")" + chr(10))
        sys.exit(4)
    def thickness(points):
        out = []
        for (x, y, dx, dy) in points:
            n = 0
            while 0 <= x < w and 0 <= y < h and a.getpixel((x, y)) >= 16:
                x += dx; y += dy; n += 1
            out.append(n)
        return out
    mid_x, mid_y = w // 2, h // 2
    info["edgePx"] = thickness([(mid_x, 0, 0, 1), (mid_x, h - 1, 0, -1), (0, mid_y, 1, 0), (w - 1, mid_y, -1, 0)])
im.save(dst)
print(json.dumps(info))
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
const todo = JOBS.filter((j) => ONLY.length === 0 || ONLY.includes(j.id));
console.log(`Generating ${todo.length} image(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);
if (INSTALL) fs.mkdirSync(UI_DIR, { recursive: true });

let failures = 0;
await Promise.all(
  todo.map(async (job) => {
    try {
      const buffer = await generateImage(job);
      const rawPath = path.join(REVIEW_DIR, `${job.id}.raw`);
      fs.writeFileSync(rawPath, buffer);
      const outPath = path.join(REVIEW_DIR, job.out);
      if (job.opaque) {
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", rawPath, "-vf", `scale=${job.width}:-2:flags=lanczos`, "-q:v", "5", outPath]);
        console.log(`  ${job.id} ok (${Math.round(fs.statSync(outPath).size / 1024)} KB)`);
      } else {
        const mode = job.id === "modal-frame" ? "frame" : job.id === "desk-shadow" ? "full" : "plate";
        const info = execFileSync("python3", ["-I", "-c", TRIM_PY, rawPath, outPath, mode], { stdio: ["ignore", "pipe", "inherit"] }).toString().trim();
        console.log(`  ${job.id} ok ${info}`);
      }
      if (INSTALL) fs.copyFileSync(outPath, path.join(UI_DIR, job.out));
    } catch (err) {
      failures++;
      console.log(`  ${job.id} FAILED: ${err.message}`);
    }
  })
);
process.exit(failures ? 1 : 0);
