import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
import { CARD_CATALOG } from "../shared/dist/index.js";

/**
 * Generates museum-grade hand-inked gouache & antique gold-leaf paintings for all
 * cards not yet present as `client/public/cards/XXX.jpg`, using the Gemini API
 * (Nano Banana `gemini-2.5-flash-image` with automatic Imagen fallback).
 *
 * Reads GEMINI_API_KEY from environment or root `.env`.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const OUT_DIR = path.resolve(ROOT_DIR, "client/public/cards");
const BRIEFS_PATH = path.resolve(__dirname, "card_art_briefs.json");

function loadApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT_DIR, ".env");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf8");
    const match = content.match(/^GEMINI_API_KEY\s*=\s*(.+)$/m);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  }
  return null;
}

const ART_BIBLE_PREFIX =
  "Generate a 1:1 square edge-to-edge FULL-BLEED collectible trading-card painting filling 100% of the canvas all the way to every edge and corner with rich DARK atmospheric background shadow (NEVER white paper, NEVER cream background, NEVER a vignette, NEVER a margin, NEVER a painted rectangular frame or border). Medium: Hand-inked gouache watercolor and antique gold-leaf fantasy illustration inspired by classic 1990s Japanese collectible duel cards and European illuminated engravings. Crisp dark sumi ink linework, rich matte gouache brushwork, dramatic chiaroscuro lighting, bold high-contrast centered focal silhouette readable even at thumbnail size. STRICTLY NO text, NO letters, NO numbers, NO watermarks, NO white margins, NO card borders, NO frames, NO neon cyberpunk airbrush glow, NO plastic 3D CGI look, NO generic random sparkles.";

const CATEGORY_PALETTE = {
  SPELL: "Deep spruce emerald, antique gold leaf, warm ivory light, bronze shadows.",
  CURSE: "Deep cinnabar crimson, smoky charcoal obsidian, bruised plum, pale bone-ivory highlights.",
  QUICK_PLAY: "Cerulean cobalt, electric turquoise, crisp silver lightning, deep Prussian indigo.",
  TRAP: "Royal magenta, amethyst violet, gleaming mirror silver, dramatic theater-spotlight shadows.",
  RELIC: "Burnished bronze, molten amber gold, volcanic vermilion, celestial starlight indigo.",
};

const NANO_BANANA_MODELS = [
  "gemini-3-pro-image-preview",
  "gemini-3.1-flash-image-preview",
  "gemini-3-flash-image-preview",
  "gemini-2.5-flash-image",
  "gemini-2.5-flash-image-preview",
];

const IMAGEN_MODELS = [
  "imagen-4.0-generate-001",
  "imagen-3.0-generate-002",
];

async function pickWorkingModel(apiKey) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=100`
  );
  if (!res.ok) {
    throw new Error(`Failed to list Gemini models (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  const available = new Set(
    (data.models ?? []).map((m) => String(m.name).replace(/^models\//, ""))
  );

  for (const m of NANO_BANANA_MODELS) {
    if (available.has(m)) return { kind: "gemini", model: m };
  }
  for (const m of IMAGEN_MODELS) {
    if (available.has(m)) return { kind: "imagen", model: m };
  }

  // Fallback check: any model with "image" or "imagen" in its name
  for (const m of available) {
    if (m.includes("flash-image") || m.includes("pro-image")) {
      return { kind: "gemini", model: m };
    }
  }
  for (const m of available) {
    if (m.includes("imagen")) {
      return { kind: "imagen", model: m };
    }
  }

  throw new Error(
    `No image generation model found on this API key. Available sample: ${[...available].slice(0, 15).join(", ")}`
  );
}

async function generateOneImage(apiKey, provider, prompt) {
  if (provider.kind === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${provider.model}:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["IMAGE"],
        },
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      const err = new Error(`HTTP ${res.status}: ${txt.slice(0, 260)}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts ?? [];
    const imgPart = parts.find((p) => p.inlineData?.data);
    if (!imgPart) {
      throw new Error("No inlineData image returned in Gemini response");
    }
    return {
      buffer: Buffer.from(imgPart.inlineData.data, "base64"),
      mimeType: imgPart.inlineData.mimeType || "image/png",
    };
  } else {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${provider.model}:predict?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: { sampleCount: 1, aspectRatio: "1:1" },
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      const err = new Error(`HTTP ${res.status}: ${txt.slice(0, 260)}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    const b64 = json?.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error("No bytesBase64Encoded in Imagen response");
    return {
      buffer: Buffer.from(b64, "base64"),
      mimeType: "image/png",
    };
  }
}

function saveOptimizedJpeg(cardId, buffer) {
  const rawPath = path.join(OUT_DIR, `${cardId}_tmp.png`);
  const finalPath = path.join(OUT_DIR, `${cardId}.jpg`);
  fs.writeFileSync(rawPath, buffer);
  try {
    execFileSync("sips", [
      "-Z",
      "512",
      "-s",
      "format",
      "jpeg",
      "-s",
      "formatOptions",
      "84",
      rawPath,
      "--out",
      finalPath,
    ], { stdio: "ignore" });
    fs.unlinkSync(rawPath);
  } catch {
    fs.renameSync(rawPath, finalPath);
  }
  // Clean up any fallback .svg now that the real painting exists!
  const svgPath = path.join(OUT_DIR, `${cardId}.svg`);
  if (fs.existsSync(svgPath)) fs.unlinkSync(svgPath);
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.error("Missing GEMINI_API_KEY (pass env var or place in .env).");
    process.exit(1);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const briefs = JSON.parse(fs.readFileSync(BRIEFS_PATH, "utf8"));

  const provider = await pickWorkingModel(apiKey);
  console.log(`Selected model: ${provider.model} (${provider.kind})`);

  const onlyIds = process.env.ONLY_IDS
    ? new Set(process.env.ONLY_IDS.split(",").map((s) => s.trim()))
    : null;

  const missing = CARD_CATALOG.filter((c) =>
    onlyIds ? onlyIds.has(c.id) : !fs.existsSync(path.join(OUT_DIR, `${c.id}.jpg`))
  );
  console.log(`Remaining cards to paint: ${missing.length}/100`);

  const CONCURRENCY = Number(process.env.CONCURRENCY ?? 4);
  let cursor = 0;
  let painted = 0;
  let failed = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= missing.length) return;
      const card = missing[idx];
      const subject =
        briefs[card.id] ?? `${card.name}: ${card.description} (${card.flavor})`;
      const prompt = `${ART_BIBLE_PREFIX}\nPalette: ${CATEGORY_PALETTE[card.category]}\nSubject: ${subject}`;

      let attempt = 0;
      while (attempt < 4) {
        attempt++;
        try {
          const { buffer } = await generateOneImage(apiKey, provider, prompt);
          saveOptimizedJpeg(card.id, buffer);
          painted++;
          console.log(`[${painted}/${missing.length}] Painted #${card.id} ${card.name}`);
          break;
        } catch (err) {
          if (err.status === 429 || err.status === 503) {
            const waitMs = Math.min(20000, 2500 * Math.pow(2, attempt - 1));
            console.warn(
              `  Rate limit/transient on #${card.id} (attempt ${attempt}), waiting ${waitMs}ms...`
            );
            await sleep(waitMs);
          } else {
            console.error(`  Error painting #${card.id} (${card.name}): ${err.message}`);
            if (attempt >= 2) {
              failed++;
              break;
            }
            await sleep(1500);
          }
          if (attempt === 4) failed++;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Refresh paintedCardIds.ts manifest automatically!
  execFileSync("node", [path.join(__dirname, "generate-copperplate-plates.mjs")], {
    stdio: "inherit",
  });

  console.log(`Done! Painted ${painted} new cards, ${failed} failed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
