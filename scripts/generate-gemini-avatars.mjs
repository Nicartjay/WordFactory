import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Generates the 8 cube-wizard lobby/HUD avatars with Gemini image models.
 * Gemini cannot output alpha, so each portrait is painted on a flat chroma-key
 * green and keyed out with ffmpeg into a 192x192 transparent PNG.
 *
 * Usage:
 *   node scripts/generate-gemini-avatars.mjs                 # all 8 -> /tmp review dir only
 *   node scripts/generate-gemini-avatars.mjs --install       # also copy into client/public/avatars
 *   node scripts/generate-gemini-avatars.mjs --only=phoenix  # one or more ids (comma separated)
 *
 * Reads GEMINI_API_KEY from the environment or root `.env`. The key is never printed.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.resolve(ROOT_DIR, "client/public/avatars");
const REVIEW_DIR = path.resolve(os.tmpdir(), "awf-avatars-review");
const API = "https://generativelanguage.googleapis.com/v1beta";
const OUT_SIZE = 192;

const args = process.argv.slice(2);
const INSTALL = args.includes("--install");
const ONLY = (args.find((a) => a.startsWith("--only=")) ?? "").slice(7).split(",").filter(Boolean);

const MODELS = ["gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-2.5-flash-image"];

function loadApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT_DIR, ".env");
  if (fs.existsSync(envPath)) {
    const m = fs.readFileSync(envPath, "utf8").match(/^GEMINI_API_KEY\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}
const API_KEY = loadApiKey();
if (!API_KEY) {
  console.error("GEMINI_API_KEY is missing. Add it to the root .env and re-run.");
  process.exit(1);
}

// ids and labels must match AVATAR_PRESETS in client/src/components/hud/WizardAvatar.tsx
const AVATARS = [
  {
    id: "arcanist",
    label: "Oracle",
    look: "an all-seeing oracle: deep teal robe with gold trim, a tall pointed hat with a single glowing emerald eye emblem on the front, faint gold constellations on the robe",
  },
  {
    id: "dragonlord",
    label: "Wyrm",
    look: "a dragon-lord: crimson and bronze scale armor, a horned dragon-skull hood with two curved horns, ember-orange glowing eyes, a tiny dragon-tooth necklace",
  },
  {
    id: "alchemist",
    label: "Midas",
    look: "a golden alchemist: a bright yellow-gold robe, round brass goggles pushed up on a gold pointed hat, a small glowing potion flask held in one hand, gold coins orbiting",
  },
  {
    id: "chrono",
    label: "Chrono",
    look: "a time mage: indigo and silver robe, a hat shaped like an hourglass, brass clock-gear shoulder pads, a ring of small floating golden gears around the head",
  },
  {
    id: "mirage",
    label: "Mirror",
    look: "an illusionist: a split two-tone robe, half violet and half silver mirror-polished, a pointed hat with a shattered-mirror brim, a faint ghostly duplicate silhouette offset behind",
  },
  {
    id: "shadow",
    label: "Trickster",
    look: "a shadow trickster: a charcoal-black hooded cloak, a wide mischievous grin cut into the cube face, purple glowing eyes, one hand holding a playing-card-shaped blade, a jester hat with two curled points",
  },
  {
    id: "phoenix",
    label: "Phoenix",
    look: "a phoenix mage: a red and orange feathered cloak, a flame-feather crest rising from the hat, glowing ember trim, small flames licking up from the shoulders",
  },
  {
    id: "sovereign",
    label: "Sovereign",
    look: "a sovereign archmage: a deep royal-purple and ivory ermine-trimmed robe, a jeweled gold crown instead of a hat, a short golden scepter, regal and calm",
  },
];

const STYLE =
  "A single character avatar icon: a chunky cute wizard whose HEAD is a perfect rounded cube (a letter-tile style block, " +
  "with a simple friendly face on the front: two eyes, no mouth detail required). Stylized 3D-rendered collectible toy look, " +
  "smooth matte clay-and-gold materials, soft studio lighting, bold clean readable silhouette that still reads clearly when shrunk to 20 pixels. " +
  "Head and shoulders only, centered, filling about 80 percent of the frame. 1:1 square image. " +
  "The background MUST be one perfectly flat solid pure chroma-key green (#00FF00) with NO gradient, NO shadow on the background, " +
  "NO floor, NO ground, NO glow that bleeds into the background, and NO green anywhere on the character itself. " +
  "Absolutely NO text, NO letters, NO numbers, NO watermark, NO frame, NO border, NO emoji.";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function generateImage(prompt) {
  let lastErr = "no model tried";
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await fetch(`${API}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ["IMAGE"] },
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const parts = json?.candidates?.[0]?.content?.parts ?? [];
        const img = parts.find((p) => (p.inlineData ?? p.inline_data)?.data);
        if (img) {
          const inline = img.inlineData ?? img.inline_data;
          return { model, buffer: Buffer.from(inline.data, "base64") };
        }
        lastErr = `${model}: no image in response`;
        break;
      }
      const text = await res.text();
      lastErr = `${model}: HTTP ${res.status} ${text.slice(0, 160).replace(/\s+/g, " ")}`;
      if (res.status === 401 || res.status === 403) throw new Error(lastErr);
      if (res.status === 404 || res.status === 400) break; // try next model
      await sleep(Math.min(40_000, 4000 * 2 ** attempt));
    }
  }
  throw new Error(lastErr);
}

/** Key out the flat green, despill any green fringe, trim to a square and scale to OUT_SIZE. */
function keyToTransparent(rawPath, outPath) {
  const filter = ["colorkey=0x00FF00:0.30:0.10", "despill=type=green:mix=0.6:expand=0.2", "format=rgba"].join(",");
  const tmpKeyed = `${outPath}.keyed.png`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", rawPath, "-vf", filter, "-frames:v", "1", tmpKeyed]);
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    tmpKeyed,
    "-vf",
    `scale=${OUT_SIZE}:${OUT_SIZE}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${OUT_SIZE}:${OUT_SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba`,
    "-frames:v",
    "1",
    outPath,
  ]);
  fs.rmSync(tmpKeyed, { force: true });
}

fs.mkdirSync(REVIEW_DIR, { recursive: true });
const todo = AVATARS.filter((a) => ONLY.length === 0 || ONLY.includes(a.id));
console.log(`Generating ${todo.length} avatar(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}`);

let failures = 0;
for (const av of todo) {
  const prompt = `${STYLE}\n\nCharacter: ${av.look}.`;
  try {
    const { model, buffer } = await generateImage(prompt);
    const rawPath = path.join(REVIEW_DIR, `${av.id}.raw.png`);
    const outPath = path.join(REVIEW_DIR, `${av.id}.png`);
    fs.writeFileSync(rawPath, buffer);
    keyToTransparent(rawPath, outPath);
    console.log(`  ${av.id} (${av.label}) ok via ${model}`);
    if (INSTALL) fs.copyFileSync(outPath, path.join(PUBLIC_DIR, `${av.id}.png`));
  } catch (err) {
    failures++;
    console.log(`  ${av.id} (${av.label}) FAILED: ${err.message}`);
  }
}
console.log(failures ? `Done with ${failures} failure(s).` : "Done.");
process.exit(failures ? 1 : 0);
