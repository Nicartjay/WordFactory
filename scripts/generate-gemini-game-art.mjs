import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the in-match table backgrounds and the logo with Nano Banana 3.
 *
 *   bg-desktop  16:9   -> client/public/game-table-desktop.jpg
 *   bg-mobile   9:16   -> client/public/game-table-mobile.jpg
 *   logo-a..d   21:9   -> review folder only (transparent PNG; pick one and install it by hand)
 *
 * The backgrounds keep the middle of the frame clear because the 3D tray sits
 * there: about 48% of the screen width and centred about 49% down on desktop,
 * about 94% wide on a phone. Light comes from the upper left to match the lamp
 * in the 3D scene, so the tray's shadow falls the same way as the shadows in the photo.
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *
 *   node scripts/generate-gemini-game-art.mjs [--only=bg-desktop,logo-a] [--install]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "client/public");
const REVIEW_DIR = path.join(os.tmpdir(), "awf-game-art-review");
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

const TABLE_STYLE =
  "Warm raking light from the upper left, so every prop casts a soft shadow toward the lower right. " +
  "Muted palette: walnut brown, antique brass, cream, deep teal shadows. Subtle film grain, natural wear, shallow depth of field toward the edges. " +
  "Absolutely NO text, NO letters, NO numbers, NO logos, NO people, NO hands, NO frame, NO border, NO glowing magic effects, NO neon.";

const LOGO_BASE =
  "A game logo lockup, centred, as a single crafted object with a transparent background and no shadow floor. " +
  "Top: the word ARCANE spelled exactly A R C A N E on six small ivory wooden letter cubes in a single row with dark engraved serif capitals. " +
  "Below: the words WORD FACTORY spelled exactly W O R D  F A C T O R Y in large engraved serif capitals. " +
  "Spell every word exactly and use no other text. " +
  "It must look like it belongs on an old walnut workshop table: real dark walnut wood grain, antique brushed brass, ivory bone, tiny rivets, soft studio lighting from the upper left. " +
  "Hand-crafted and tactile, not glossy plastic, not neon, no gradients-on-gradients, no lens flare, no sparkles.";

const JOBS = [
  {
    id: "bg-desktop",
    aspect: "16:9",
    opaque: true,
    out: "game-table-desktop.jpg",
    width: 2048,
    prompt:
      "A top-down, straight-on photograph of an old dark walnut workshop table in a word-game factory, filling the whole frame edge to edge. " +
      "The exact middle of the frame, a calm clear area about 50 percent of the frame width and 80 percent of its height, is clean evenly lit walnut wood grain with NOTHING on it, because a game board will sit there. " +
      "Props are placed only in the left and right outer thirds and the corners: blank wooden cubes with worn corners and no letters, a brass pocket watch, small brass gears, a corked ink bottle, a quill, folded blank parchment, a leather dice cup, a brass loupe. " +
      "Props are small, sparse and never touch the middle area. " +
      TABLE_STYLE,
  },
  {
    id: "bg-mobile",
    aspect: "9:16",
    opaque: true,
    out: "game-table-mobile.jpg",
    width: 1080,
    prompt:
      "A top-down, straight-on photograph of an old dark walnut workshop table in a word-game factory, in portrait orientation, filling the whole frame edge to edge. " +
      "The middle of the frame, from about 20 percent to 82 percent of its height and across its full width, is clean evenly lit walnut wood grain with NOTHING on it, because a game board will sit there. " +
      "Props are small and sparse and only in the top 16 percent and in the bottom corners: a quill and folded blank parchment at the top left, a corked ink bottle and a brass pocket watch at the top right, a few blank wooden cubes with worn corners and no letters, a few small brass gears. " +
      TABLE_STYLE,
  },
  { id: "logo-a", aspect: "21:9", opaque: false, prompt: `${LOGO_BASE} The words sit engraved in brushed brass on a dark walnut plaque with a thin brass border and four small brass rivets.` },
  { id: "logo-b", aspect: "21:9", opaque: false, prompt: `${LOGO_BASE} The words WORD FACTORY are carved deep into one thick slab of dark walnut and filled with warm brass inlay, with a thin brass underline and two small brass gears at either end.` },
  { id: "logo-c", aspect: "21:9", opaque: false, prompt: `${LOGO_BASE} The words WORD FACTORY are cut from solid brass as raised capitals mounted on a dark walnut board with a subtle riveted iron strap along the bottom edge.` },
  { id: "logo-d", aspect: "21:9", opaque: false, prompt: `${LOGO_BASE} The words WORD FACTORY are made of large ivory letter tiles with dark engraved letters set along a dark walnut tray with brass corners, like a word game rack.` },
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

const TRIM_PY = `
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGBA")
alpha = im.getchannel("A")
lo, hi = alpha.getextrema()
if lo > 200:
    sys.stderr.write("no real transparency, alpha min " + str(lo) + chr(10))
    sys.exit(3)
box = alpha.point(lambda v: 255 if v >= 10 else 0).getbbox()
if not box:
    sys.exit(2)
im.crop(box).save(dst)
`;

fs.mkdirSync(REVIEW_DIR, { recursive: true });
const todo = JOBS.filter((j) => ONLY.length === 0 || ONLY.includes(j.id));
console.log(`Generating ${todo.length} image(s) -> ${REVIEW_DIR}${INSTALL ? " (will install backgrounds)" : ""}`);

let failures = 0;
await Promise.all(
  todo.map(async (job) => {
    try {
      const buffer = await generateImage(job);
      const rawPath = path.join(REVIEW_DIR, `${job.id}.raw`);
      fs.writeFileSync(rawPath, buffer);
      if (job.opaque) {
        const outPath = path.join(REVIEW_DIR, job.out);
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", rawPath, "-vf", `scale=${job.width}:-2:flags=lanczos`, "-q:v", "5", outPath]);
        console.log(`  ${job.id} ok (${Math.round(fs.statSync(outPath).size / 1024)} KB)`);
        if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, job.out));
      } else {
        const outPath = path.join(REVIEW_DIR, `${job.id}.png`);
        execFileSync("python3", ["-I", "-c", TRIM_PY, rawPath, outPath], { stdio: ["ignore", "inherit", "inherit"] });
        console.log(`  ${job.id} ok`);
      }
    } catch (err) {
      failures++;
      console.log(`  ${job.id} FAILED: ${err.message}`);
    }
  })
);
process.exit(failures ? 1 : 0);
