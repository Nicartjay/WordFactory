import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Paints the surface images for the 3D tray (the user allowed the direct API for texture work because gflow-cli was
 * not loaded in the session). Raw results go to a review folder; `scripts/make-tray-texture-maps.py` turns them into the
 * WebP albedo / bump / roughness files in client/public/textures.
 *
 *   wood-rail    1:1 opaque       medium walnut, grain along X
 *   wood-slab    1:1 opaque       near-black ebonised walnut
 *   felt         1:1 opaque       slate-blue billiard felt
 *   brass        1:1 opaque       brushed antique brass
 *   screw-head   1:1 transparent  slotted round brass screw head, top view
 *   hex-nut      1:1 transparent  hex bolt head / nut, top view
 *
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *   node scripts/generate-gemini-tray-textures.mjs [--only=wood-rail,felt]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REVIEW = path.join(os.tmpdir(), "awf-tray-textures");
const API = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-nano-banana-3";
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? onlyArg.slice(7).split(",") : [];

function loadKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const m = fs.readFileSync(path.join(ROOT, ".env"), "utf8").match(/^GEMINI_API_KEY\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}
const KEY = loadKey();
if (!KEY) {
  console.error("GEMINI_API_KEY missing");
  process.exit(1);
}

const FLAT =
  "Perfectly flat, straight-on macro photograph filling the whole frame edge to edge, even soft diffuse light, no cast shadows, no perspective, no vignette, no folds. " +
  "NO text, NO letters, NO logos, NO glow, NO sparkles.";
const OBJECT =
  "Orthographic top-down studio photograph of ONE single object, perfectly centred and square-on to the camera, even soft light, tiny wear and fine machining marks, on a completely transparent background. " +
  "NO text, NO letters, NO numbers, NO logos, NO glow, NO sparkles, NO shadow on the background.";

const JOBS = [
  {
    id: "wood-rail",
    opaque: true,
    prompt:
      "A piece of polished dark walnut wood with clearly visible straight grain running horizontally, a few fine growth lines and tiny open pores, rich chocolate brown with warmer and cooler streaks, subtle satin finish. " +
      FLAT,
  },
  {
    id: "wood-slab",
    opaque: true,
    prompt:
      "A piece of ebonised, nearly black walnut wood with fine straight grain running horizontally, very dark espresso brown with slightly lighter pore lines, matte oiled finish. " +
      FLAT,
  },
  {
    id: "felt",
    opaque: true,
    prompt:
      "Slate blue-grey woollen billiard-table felt, fine dense fibres, soft mottled nap with faint lighter and darker patches, matte, mid-dark value. " + FLAT,
  },
  {
    id: "brass",
    opaque: true,
    prompt:
      "A sheet of brushed antique brass, fine parallel horizontal brushing lines, warm gold with slight tarnish variation, matte satin metal. " + FLAT,
  },
  {
    id: "screw-head",
    opaque: false,
    prompt:
      "A single antique brass round-head slotted screw seen from directly above: a circular head with a softly domed face, one straight deep slot across the middle, fine machining rings and tiny scratches. " +
      "The circular head fills the frame so that its edge touches the middle of all four image edges. " +
      OBJECT,
  },
  {
    id: "hex-nut",
    opaque: false,
    prompt:
      "A single antique brass hexagonal bolt head seen from directly above: a regular hexagon with chamfered corners and a slightly domed top face, a small round washer ring pattern on top, fine machining rings and tiny scratches. " +
      "The hexagon is oriented with two corners pointing exactly left and right, and it fills the frame so that those two corners touch the middle of the left and right image edges. " +
      OBJECT,
  },
];

fs.mkdirSync(REVIEW, { recursive: true });

async function paint(job) {
  const configs = job.opaque
    ? [{ aspectRatio: "1:1", background: "opaque", imageSize: "1K" }, { aspectRatio: "1:1", background: "opaque" }]
    : [{ aspectRatio: "1:1", background: "transparent" }];
  for (const imageConfig of configs) {
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${API}/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: job.prompt }] }],
          generationConfig: { responseModalities: ["IMAGE"], imageConfig },
        }),
      });
      const text = await res.text();
      if (res.ok) {
        const part = (JSON.parse(text).candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
        if (part) return Buffer.from((part.inlineData ?? part.inline_data).data, "base64");
        break;
      }
      console.log(`  ${job.id}: HTTP ${res.status} ${text.slice(0, 120).replace(/\s+/g, " ")}`);
      if (res.status === 400 || res.status === 403 || res.status === 404) break;
      await new Promise((r) => setTimeout(r, 4000 * 2 ** i));
    }
  }
  return null;
}

for (const job of JOBS) {
  if (ONLY.length && !ONLY.includes(job.id)) continue;
  process.stdout.write(`${job.id} ... `);
  const buf = await paint(job);
  if (!buf) {
    console.log("FAILED");
    continue;
  }
  const out = path.join(REVIEW, `${job.id}.png`);
  fs.writeFileSync(out, buf);
  console.log(`ok (${Math.round(buf.length / 1024)} KB)`);
}
console.log("review folder:", REVIEW);
