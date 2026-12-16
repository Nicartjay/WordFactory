import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * One-off (the user allowed the direct API for this job because gflow-cli was not loaded): paints the bookcloth
 * texture used by the spellbook index tabs.
 *
 *   tab-cloth  1:1  opaque  -> client/public/ui/tab-cloth.webp  (neutral mid-grey linen, tinted per tab in CSS)
 *
 * Reads GEMINI_API_KEY from env or the root `.env` (never printed).
 *   node scripts/generate-gemini-tab-texture.mjs [--install]
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "client/public/ui/tab-cloth.webp");
const REVIEW = path.join(os.tmpdir(), "awf-tab-texture");
const API = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-nano-banana-3";
const INSTALL = process.argv.includes("--install");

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
  "A perfectly flat, straight-on macro photograph of a piece of woven bookbinding cloth (fine linen buckram), filling the whole frame edge to edge. " +
  "Visible crossed warp and weft threads with tiny slubs and a very fine fibre grain, evenly lit with soft diffuse light, no shadows, no folds, no wrinkles, no stitching, no edges. " +
  "Completely neutral mid-grey colour (no tint at all, so it can be colour-tinted later), medium contrast, matte, seamless and uniform across the image so it tiles. " +
  "NO text, NO letters, NO logos, NO glow, NO sparkles.";

fs.mkdirSync(REVIEW, { recursive: true });
let buf = null;
for (const imageConfig of [{ aspectRatio: "1:1", background: "opaque", imageSize: "1K" }, { aspectRatio: "1:1", background: "opaque" }]) {
  for (let i = 0; i < 4 && !buf; i++) {
    const res = await fetch(`${API}/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig },
      }),
    });
    const text = await res.text();
    if (res.ok) {
      const part = (JSON.parse(text).candidates?.[0]?.content?.parts ?? []).find((p) => (p.inlineData ?? p.inline_data)?.data);
      if (part) buf = Buffer.from((part.inlineData ?? part.inline_data).data, "base64");
      break;
    }
    console.log(`HTTP ${res.status}: ${text.slice(0, 160)}`);
    if (res.status === 400 || res.status === 403 || res.status === 404) break;
    await new Promise((r) => setTimeout(r, 4000 * 2 ** i));
  }
  if (buf) break;
}
if (!buf) {
  console.error("no image returned");
  process.exit(1);
}
const raw = path.join(REVIEW, "tab-cloth.png");
fs.writeFileSync(raw, buf);
console.log("review copy:", raw);
if (INSTALL) {
  const small = path.join(REVIEW, "tab-cloth-512.png");
  execFileSync("sips", ["-z", "512", "512", raw, "--out", small], { stdio: "ignore" });
  execFileSync("cwebp", ["-quiet", "-q", "82", small, "-o", OUT]);
  console.log("installed:", path.relative(ROOT, OUT), fs.statSync(OUT).size, "bytes");
}
