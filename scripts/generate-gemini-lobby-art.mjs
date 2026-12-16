import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Paints the homepage tabletop backdrop with a Gemini image model and writes
 * client/public/lobby-table.jpg. Reads GEMINI_API_KEY from env or root `.env` (never printed).
 *
 *   node scripts/generate-gemini-lobby-art.mjs [--out=/some/review.jpg]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const outArg = process.argv.find((a) => a.startsWith("--out="));
const OUT = outArg ? outArg.slice(6) : path.join(ROOT, "client/public/lobby-table.jpg");
const MODELS = ["gemini-3.1-flash-image", "gemini-3-pro-image", "gemini-2.5-flash-image"];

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

const PROMPT =
  "A top-down, straight-on photograph-like painting of an old walnut workshop table in a word-game factory, shot in warm raking window light. " +
  "Scattered around the EDGES only: blank wooden cubes with worn corners (no letters on them), a brass pocket watch, small brass gears, a corked ink bottle, a quill, folded blank parchment, a leather dice cup, a brass loupe. " +
  "The CENTER and most of the frame stay as clean, calm, uncluttered walnut wood grain so UI can sit on top. " +
  "Muted warm palette: walnut brown, antique brass, cream, deep teal shadows. Shallow depth of field at the edges, subtle film grain, natural imperfections. " +
  "Absolutely NO text, NO letters, NO numbers, NO logos, NO people, NO hands, NO frame, NO border, NO glowing magic effects, NO neon.";

for (const model of MODELS) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ text: PROMPT }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "16:9" } },
    }),
  });
  if (!res.ok) {
    console.log(`${model}: HTTP ${res.status} ${(await res.text()).slice(0, 140).replace(/\s+/g, " ")}`);
    continue;
  }
  const json = await res.json();
  const part = (json.candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
  if (!part) {
    console.log(`${model}: no image returned`);
    continue;
  }
  const raw = path.join(os.tmpdir(), "awf-lobby-raw.png");
  fs.writeFileSync(raw, Buffer.from((part.inlineData ?? part.inline_data).data, "base64"));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-vf", "scale=1920:-2:flags=lanczos", "-q:v", "5", OUT]);
  fs.rmSync(raw, { force: true });
  console.log(`ok via ${model} -> ${OUT}`);
  process.exit(0);
}
console.error("all image models failed");
process.exit(1);
