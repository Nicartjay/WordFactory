import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the physical "card stock" used by MagicCard with a Gemini image model:
 * five category frames (marbled enamel), a parchment for the text box and an
 * iridescent holo foil used by the pointer-driven foil layers.
 * Writes client/public/card-frames/*.jpg. Reads GEMINI_API_KEY from env or the
 * root `.env` and never prints it.
 *
 *   node scripts/generate-gemini-card-stock.mjs [--only=spell,holo] [--force]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "client/public/card-frames");
const MODELS = ["gemini-nano-banana-3", "gemini-3-pro-image", "gemini-3.1-flash-image"];
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg ? new Set(onlyArg.slice(7).split(",")) : null;
const FORCE = process.argv.includes("--force");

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

const NO =
  "Absolutely NO text, NO letters, NO numbers, NO symbols, NO logos, NO borders, NO frame, NO objects, NO characters, NO people.";

const frame = (colour) =>
  `A flat, straight-on macro texture of premium collectible trading-card stock in ${colour}: ` +
  "marbled enamel lacquer with fine gold-leaf flecks, a faint brushed-metal grain and very subtle engraved filigree, " +
  "slightly darker toward the edges. Even studio lighting, perfectly flat, no perspective, filling the whole frame edge to edge. " +
  NO;

const JOBS = [
  { id: "spell", aspect: "2:3", width: 512, prompt: frame("deep emerald green") },
  { id: "curse", aspect: "2:3", width: 512, prompt: frame("dark crimson red") },
  { id: "quick", aspect: "2:3", width: 512, prompt: frame("rich sapphire blue") },
  { id: "trap", aspect: "2:3", width: 512, prompt: frame("royal violet and deep magenta") },
  { id: "relic", aspect: "2:3", width: 512, prompt: frame("antique gold and burnished bronze") },
  {
    id: "parchment",
    aspect: "1:1",
    width: 512,
    prompt:
      "A flat, straight-on macro scan of aged cream parchment paper with soft mottled tan stains, visible paper fibres " +
      "and faint darkening toward the edges, evenly lit, filling the whole frame. " +
      NO,
  },
  {
    id: "back",
    aspect: "2:3",
    width: 512,
    prompt:
      "The back of a premium collectible trading card, perfectly flat and straight-on, filling the whole frame edge to edge: " +
      "deep midnight violet marbled lacquer, a thin antique-gold border with ornate corner filigree, and a large centred " +
      "symmetrical sigil made of interlocking brass gears around a small cube, radiating fine gold lines. " +
      "NO text, NO letters, NO numbers, NO logos, NO people, NO characters.",
  },
  {
    id: "holo",
    aspect: "1:1",
    width: 512,
    prompt:
      "A flat, straight-on abstract iridescent holographic foil diffraction texture: smooth flowing diagonal bands of pink, cyan, " +
      "yellow, lime green and violet melting into one another, with a fine sparkling glitter grain, filling the whole frame edge to edge. " +
      "NO text, NO objects, NO shapes, NO people.",
  },
];

fs.mkdirSync(OUT_DIR, { recursive: true });

async function paint(job) {
  for (const model of MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      let res;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
          body: JSON.stringify({
            contents: [{ parts: [{ text: job.prompt }] }],
            generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: job.aspect } },
          }),
        });
      } catch (e) {
        console.log(`  ${job.id} ${model}: ${String(e.message ?? e).slice(0, 80)}`);
        continue;
      }
      if (!res.ok) {
        console.log(`  ${job.id} ${model}: HTTP ${res.status}`);
        break;
      }
      const json = await res.json();
      const part = (json.candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
      if (!part) {
        console.log(`  ${job.id} ${model}: no image (attempt ${attempt})`);
        continue;
      }
      const raw = path.join(os.tmpdir(), `awf-stock-${job.id}.png`);
      fs.writeFileSync(raw, Buffer.from((part.inlineData ?? part.inline_data).data, "base64"));
      const out = path.join(OUT_DIR, `${job.id}.jpg`);
      execFileSync("ffmpeg", [
        "-y", "-loglevel", "error", "-i", raw,
        "-vf", `scale=${job.width}:-2:flags=lanczos`, "-q:v", "4", out,
      ]);
      fs.rmSync(raw, { force: true });
      console.log(`ok ${job.id} via ${model} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
      return true;
    }
  }
  return false;
}

let failed = 0;
for (const job of JOBS) {
  if (ONLY && !ONLY.has(job.id)) continue;
  const dest = path.join(OUT_DIR, `${job.id}.jpg`);
  if (!FORCE && fs.existsSync(dest)) {
    console.log(`skip ${job.id} (exists)`);
    continue;
  }
  if (!(await paint(job))) {
    console.error(`FAILED ${job.id}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);
