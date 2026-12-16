import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";
import { CARD_CATALOG } from "../shared/dist/index.js";

/**
 * Generates game audio with the Gemini API:
 *   - AOE card announcer voice clips (#081-#100)   -> client/public/audio/aoe/{id}.mp3
 *   - Looping arcane tabletop BGM (Lyria 4)        -> client/public/audio/bgm.mp3
 *   - (opt-in) short SFX via Lyria 4                -> client/public/audio/sfx/{name}.mp3
 *
 * Usage:
 *   node scripts/generate-gemini-audio.mjs               # aoe + bgm
 *   node scripts/generate-gemini-audio.mjs --only=aoe    # only voices
 *   node scripts/generate-gemini-audio.mjs --only=bgm    # only music
 *   node scripts/generate-gemini-audio.mjs --sfx         # also try SFX (experimental: Lyria returns music, not SFX)
 *   node scripts/generate-gemini-audio.mjs --force       # regenerate existing files
 *   node scripts/generate-gemini-audio.mjs --voice=Fenrir
 *
 * Reads GEMINI_API_KEY from the environment or the root `.env`. The key is never printed.
 * The client falls back to procedural Web Audio / speechSynthesis for any missing file,
 * so a partial run is always safe.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const AUDIO_DIR = path.resolve(ROOT_DIR, "client/public/audio");
const API = "https://generativelanguage.googleapis.com/v1beta";

const args = process.argv.slice(2);
const flag = (name) => args.some((a) => a === `--${name}`);
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};

const FORCE = flag("force");
const ONLY = opt("only", "all");
const WITH_SFX = flag("sfx");
const VOICE = opt("voice", "Fenrir");

const TTS_MODELS = [
  "gemini-2.5-flash-preview-tts",
  "gemini-3.1-flash-tts-preview",
  "gemini-2.5-pro-preview-tts",
];
// All music is made with Lyria 4 (the older Lyria 3 / 3.5 models are no longer used).
const MUSIC_MODELS = ["lyria-4"];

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

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** POST helper with 429/5xx backoff. Never logs headers or the key. */
async function postJson(url, body, attempts = 6) {
  let lastErr = "";
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.json();
    const text = await res.text();
    lastErr = `HTTP ${res.status}: ${text.slice(0, 300)}`;
    if (res.status === 403 || res.status === 401) {
      throw new Error(`${lastErr}\n(Permission denied - check GEMINI_API_KEY in .env)`);
    }
    if (res.status === 404 || res.status === 400) throw new Error(lastErr);
    let wait = Math.min(60_000, 4000 * 2 ** i);
    const retry = text.match(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/);
    if (retry) wait = Math.ceil(Number(retry[1]) * 1000) + 500;
    console.log(`   ${res.status} - retrying in ${Math.round(wait / 1000)}s (${i + 1}/${attempts})`);
    await sleep(wait);
  }
  throw new Error(lastErr);
}

function pcmToWav(pcm, sampleRate = 24000, channels = 1, bits = 16) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE((sampleRate * channels * bits) / 8, 28);
  header.writeUInt16LE((channels * bits) / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function extFromMime(mime) {
  if (/mpeg|mp3/.test(mime)) return "mp3";
  if (/wav|wave|x-wav/.test(mime)) return "wav";
  if (/ogg/.test(mime)) return "ogg";
  if (/aac|mp4|m4a/.test(mime)) return "m4a";
  return "bin";
}

/** Writes final audio to outBase + (.mp3 when ffmpeg exists, else .wav). Returns the path. */
function finalizeAudio(inputPath, outBase, { loudnorm = true, trimSeconds, trimSilence = false, loopFade = false } = {}) {
  if (!hasFfmpeg) {
    const out = `${outBase}.wav`;
    fs.copyFileSync(inputPath, out);
    return out;
  }
  const out = `${outBase}.mp3`;
  const ff = ["-y", "-loglevel", "error", "-i", inputPath];
  if (trimSeconds) ff.push("-t", String(trimSeconds));
  const filters = [];
  // Strip leading/trailing silence so voice clips fire instantly and end cleanly
  if (trimSilence) {
    const cut = "silenceremove=start_periods=1:start_threshold=-50dB";
    filters.push(cut, "areverse", cut, "areverse");
  }
  if (loudnorm) filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  // A looping track is faded in and out so the restart never clicks or cuts a note off
  if (loopFade) {
    const secs = clipSeconds(inputPath);
    if (secs && secs > 8) filters.push("afade=t=in:d=1.5", `afade=t=out:st=${(secs - 3).toFixed(2)}:d=3`);
  }
  if (filters.length) ff.push("-af", filters.join(","));
  ff.push("-ar", "44100", "-codec:a", "libmp3lame", "-q:a", "4", out);
  execFileSync("ffmpeg", ff);
  return out;
}

function firstAudioPart(json) {
  for (const cand of json.candidates ?? []) {
    for (const part of cand.content?.parts ?? []) {
      const inline = part.inlineData ?? part.inline_data;
      if (inline?.data && /audio/.test(inline.mimeType ?? inline.mime_type ?? "")) {
        return {
          mime: inline.mimeType ?? inline.mime_type,
          data: Buffer.from(inline.data, "base64"),
        };
      }
    }
  }
  return null;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "awf-audio-"));
process.on("exit", () => fs.rmSync(tmpDir, { recursive: true, force: true }));

function already(outBase) {
  return !FORCE && (fs.existsSync(`${outBase}.mp3`) || fs.existsSync(`${outBase}.wav`));
}

// ---------------------------------------------------------------- AOE voices
// Gemini TTS speaks EVERYTHING after the colon, so only the card name may follow it.
// Never add labels such as "Card name:" or long instructions to the spoken text.
const buildVoicePrompt = (name) =>
  `Say in a deep, booming, theatrical arena-announcer voice, slow and ominous: ${name}!`;

const MAX_CLIP_SECONDS = 4.5;
const TRANSCRIBE_MODEL = "gemini-3.5-flash";
const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

function clipSeconds(filePath) {
  if (!hasFfmpeg) return null;
  try {
    return Number(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", filePath],
        { encoding: "utf8" }
      ).trim()
    );
  } catch {
    return null;
  }
}

async function transcribe(filePath) {
  const mimeType = filePath.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
  const json = await postJson(`${API}/models/${TRANSCRIBE_MODEL}:generateContent`, {
    contents: [
      {
        parts: [
          { text: "Transcribe this audio verbatim. Output only the exact words spoken, no commentary." },
          { inlineData: { mimeType, data: fs.readFileSync(filePath).toString("base64") } },
        ],
      },
    ],
  });
  return (json.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(" ").trim();
}

/** Throws a { rejected: true } error unless the clip says exactly the card name and nothing else. */
async function verifyClip(filePath, cardName) {
  const secs = clipSeconds(filePath);
  if (secs !== null && secs > MAX_CLIP_SECONDS) {
    throw Object.assign(new Error(`clip is ${secs.toFixed(1)}s (>${MAX_CLIP_SECONDS}s) - extra words spoken`), { rejected: true });
  }
  let heard;
  try {
    heard = await transcribe(filePath);
  } catch (err) {
    if (/Permission denied/.test(err.message)) throw err;
    console.log(`     (transcript check unavailable: ${String(err.message).split("\n")[0]}; duration check only)`);
    return;
  }
  const want = normalize(cardName);
  const got = normalize(heard);
  const ok = got === want || (Math.abs(got.length - want.length) <= 4 && levenshtein(got, want) <= 3);
  if (!ok) {
    throw Object.assign(new Error(`heard "${heard}" instead of "${cardName}"`), { rejected: true });
  }
}

async function generateAoeVoices() {
  const aoe = CARD_CATALOG.filter(
    (c) => c.targetScope === "ALL_ENEMIES" || c.targetScope === "GLOBAL_ALL"
  );
  const dir = path.join(AUDIO_DIR, "aoe");
  fs.mkdirSync(dir, { recursive: true });
  console.log(`\nAOE voices: ${aoe.length} cards (voice ${VOICE})`);

  let ok = 0;
  let modelIdx = 0;
  for (const card of aoe) {
    const base = path.join(dir, card.id);
    if (already(base)) {
      console.log(`  #${card.id} ${card.name} - exists, skipping`);
      ok++;
      continue;
    }
    let done = false;
    let tries = 0;
    while (!done && modelIdx < TTS_MODELS.length) {
      const model = TTS_MODELS[modelIdx];
      try {
        const json = await postJson(`${API}/models/${model}:generateContent`, {
          contents: [{ parts: [{ text: buildVoicePrompt(card.name) }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
          },
        });
        const audio = firstAudioPart(json);
        if (!audio) throw new Error("no audio part in response");
        const rate = Number(audio.mime.match(/rate=(\d+)/)?.[1] ?? 24000);
        const wavPath = path.join(tmpDir, `${card.id}.wav`);
        fs.writeFileSync(wavPath, /wav/.test(audio.mime) ? audio.data : pcmToWav(audio.data, rate));
        const out = finalizeAudio(wavPath, base, { trimSilence: true });
        try {
          await verifyClip(out, card.name);
        } catch (verr) {
          fs.rmSync(out, { force: true });
          throw verr;
        }
        const secs = clipSeconds(out);
        console.log(
          `  #${card.id} ${card.name} -> ${path.relative(ROOT_DIR, out)} (${model}${secs ? `, ${secs.toFixed(1)}s` : ""}, verified)`
        );
        ok++;
        done = true;
      } catch (err) {
        console.log(`  #${card.id} ${card.name} failed on ${model}: ${String(err.message).split("\n")[0]}`);
        if (/Permission denied/.test(err.message)) throw err;
        if (err.rejected) {
          // Bad take (extra words / wrong words): retry the same model, give up on this card after 3.
          if (++tries >= 3) break;
          continue;
        }
        modelIdx++;
      }
    }
    if (!done) console.log(`  #${card.id} ${card.name} - skipped (client uses speechSynthesis fallback)`);
    await sleep(400);
  }
  console.log(`AOE voices done: ${ok}/${aoe.length}`);
  return ok;
}

// ---------------------------------------------------------------- music / SFX
async function generateMusic(prompt, outBase, opts = {}) {
  for (const model of MUSIC_MODELS) {
    try {
      const json = await postJson(`${API}/models/${model}:generateContent`, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["AUDIO"] },
      });
      const audio = firstAudioPart(json);
      if (!audio) throw new Error("no audio part in response");
      const ext = extFromMime(audio.mime);
      const raw = path.join(tmpDir, `music-${path.basename(outBase)}.${ext}`);
      fs.writeFileSync(
        raw,
        /L16|pcm/i.test(audio.mime)
          ? pcmToWav(audio.data, Number(audio.mime.match(/rate=(\d+)/)?.[1] ?? 44100), 2)
          : audio.data
      );
      const out = finalizeAudio(raw, outBase, opts);
      console.log(`  -> ${path.relative(ROOT_DIR, out)} (${model}, ${audio.mime})`);
      return true;
    } catch (err) {
      console.log(`  ${model} failed: ${String(err.message).split("\n")[0]}`);
      if (/Permission denied/.test(err.message)) throw err;
    }
  }
  return false;
}

async function generateBgm() {
  console.log("\nBGM (Lyria 4)");
  const base = path.join(AUDIO_DIR, "bgm");
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  if (already(base)) {
    console.log("  bgm exists, skipping (use --force to regenerate)");
    return true;
  }
  return generateMusic(
    "A warm, relaxed, non-fatiguing instrumental loop for a cozy fantasy tabletop word game. " +
      "Soft marimba and harp arpeggios, gentle wooden percussion, a warm low string pad, light celesta sparkles. " +
      "Steady medium-slow tempo around 90 BPM, major-key with a touch of mystery, no vocals, no sudden loud hits, " +
      "consistent volume so it can loop seamlessly in the background for several minutes.",
    base,
    { loopFade: true }
  );
}

// trim = seconds kept after leading silence is stripped
const SFX_SPECS = {
  lightning: {
    trim: 2.2,
    prompt:
      "Sound effect only, no music, no melody, no rhythm. A single violent lightning strike: a sharp electric crack followed by a deep rolling thunder boom and fading crackle. Dry, close-miked, one-shot.",
  },
  glitch: {
    trim: 1.1,
    prompt:
      "Sound effect only, no music, no melody, no rhythm. A short digital glitch burst: stuttering bitcrushed static, data corruption zaps and a quick pitch-dropping electronic tear. One-shot.",
  },
  explosion: {
    trim: 2.6,
    prompt:
      "Sound effect only, no music, no melody, no rhythm. A single heavy explosion: a punchy transient, deep sub-bass boom, and falling debris crackle fading to silence. One-shot.",
  },
  "cube-land": {
    trim: 0.45,
    prompt:
      "Sound effect only, no music, no melody, no rhythm. One short tactile clack of a heavy wooden block landing on a felt-covered wooden table, with a tiny ceramic click. Dry, close-miked, one-shot.",
  },
};

async function generateSfx() {
  console.log(
    "\nSFX via Lyria 4 is EXPERIMENTAL: Lyria is a music model and, when tested, returned melodies/beats instead of\n" +
      "sound effects. Audition every file before keeping it; delete any that are musical. The client falls back to\n" +
      "its procedural Web Audio SFX whenever /audio/sfx/{name}.mp3 is absent."
  );
  const dir = path.join(AUDIO_DIR, "sfx");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, spec] of Object.entries(SFX_SPECS)) {
    const base = path.join(dir, name);
    if (already(base)) {
      console.log(`  ${name} exists, skipping`);
      continue;
    }
    console.log(`  ${name}`);
    await generateMusic(spec.prompt, base, { trimSeconds: spec.trim, trimSilence: true });
  }
}

// ---------------------------------------------------------------- main
console.log(`Gemini audio generator (ffmpeg: ${hasFfmpeg ? "yes -> mp3" : "no -> wav"})`);
try {
  if (ONLY === "all" || ONLY === "aoe") await generateAoeVoices();
  if (ONLY === "all" || ONLY === "bgm") await generateBgm();
  if (WITH_SFX || ONLY === "sfx") await generateSfx();
  console.log("\nDone.");
} catch (err) {
  console.error(`\nAborted: ${err.message}`);
  process.exit(1);
}
