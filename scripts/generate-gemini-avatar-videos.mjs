import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

/**
 * Generates a 4-second 16:9 character-select reveal video (with native audio)
 * for each of the 8 cube-wizard avatars using Gemini Omni 1.2 Flash
 * (`reference_to_video` via the Interactions API), seeded from each avatar's
 * portrait PNG in `client/public/avatars/<id>.png`.
 *
 * Each video is web-encoded (H.264 MP4 with faststart + loudnorm audio) and
 * paired with a WebP poster extracted from frame 0 so the picker never flashes
 * black before playback begins.
 *
 * Usage:
 *   node scripts/generate-gemini-avatar-videos.mjs                  # all 8 -> /tmp review dir
 *   node scripts/generate-gemini-avatar-videos.mjs --install        # also copy into client/public/avatars/videos
 *   node scripts/generate-gemini-avatar-videos.mjs --only=wyrm,phoenix  # filter by id (comma separated)
 *   node scripts/generate-gemini-avatar-videos.mjs --force          # regenerate even if cached in review dir
 *   node scripts/generate-gemini-avatar-videos.mjs --reencode       # re-encode cached raw MP4s without calling API
 *
 * Reads GEMINI_API_KEY from the environment or root `.env`. The key is never printed.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const AVATARS_DIR = path.resolve(ROOT_DIR, "client/public/avatars");
const PUBLIC_VIDEOS_DIR = path.resolve(ROOT_DIR, "client/public/avatars/videos");
const REVIEW_DIR = path.resolve(os.tmpdir(), "awf-avatar-videos-review");
const API = "https://generativelanguage.googleapis.com/v1beta";
const MODEL = "gemini-omni-1.2-flash";

const args = process.argv.slice(2);
const INSTALL = args.includes("--install");
const FORCE = args.includes("--force");
const REENCODE_ONLY = args.includes("--reencode");
const ONLY = (args.find((a) => a.startsWith("--only=")) ?? "")
  .slice(7)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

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
if (!API_KEY && !REENCODE_ONLY) {
  console.error("GEMINI_API_KEY is missing. Add it to the root .env and re-run.");
  process.exit(1);
}

const SHARED_STAGE =
  "stands centered on a warm candlelit antique dark walnut tabletop workshop with softly blurred wooden shelves, old leather books, and warm glowing candles in the background.";

const SHARED_RULES =
  "Preserve the exact chunky 3D matte-clay and brushed-gold collectible figurine design, exact colors, and exact cube-head face from the reference image without morphing the cube head or changing its proportions. " +
  "Frame 0 opens already cleanly composed with the wizard centered and fully visible from top of hat or crown to lower robe. " +
  "Continuous single shot, stable framing, no cuts, no scene changes, no extra characters, no text, no letters, no numbers, no watermark, no speech or dialogue.";

// ids and labels must match AVATAR_PRESETS in client/src/components/hud/WizardAvatar.tsx
const AVATARS = [
  {
    id: "arcanist",
    label: "Oracle",
    look:
      "smooth rounded pale-cream cube head with two simple round glossy black eyes and no mouth, deep navy-blue pointed wizard hat with gold trim, faint gold star constellations, and a single large gold-rimmed mystical blue vertical-slit eye emblem on the front, wearing a matching navy-blue robe with gold trim",
    shot: "Medium close-up, eye level, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a calm composed hero pose, the little wizard gently floats upward a small distance and tilts its cube head curiously as the golden eye emblem on its hat flares with soft radiant cyan-sapphire starlight and delicate golden constellation lines and tiny star motes orbit slowly around the hat brim, then settles smoothly back down into a confident ready pose.",
    camera:
      "Slow smooth push-in from medium close-up to slightly closer portrait framing, stopping smoothly as the wizard settles.",
    lighting: "Warm golden candlelight key light with a soft sapphire-cyan arcane rim light.",
    audio: "Gentle shimmering celestial chime and soft crystalline arcane sparkle.",
  },
  {
    id: "dragonlord",
    label: "Wyrm",
    look:
      "smooth rounded peach-tan cube head with two simple dark brown dot eyes and no mouth, wearing a sculpted tan-bronze horned dragon-skull hood with two curved dark horns, tiny fangs hanging over the brow, and glowing fiery-orange eyes inside the skull sockets, layered crimson and hammered-gold scale armor pauldrons and tunic with a small ivory dragon-tooth necklace",
    shot: "Medium close-up, subtle low angle for heroic stature, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a sturdy composed hero pose, the little dragon-lord gives a confident playful stomp and lifts its cube chin proudly; the dragon-skull hood's ember eyes blaze bright molten orange, two delicate wisps of warm grey-gold smoke curl up from the skull's nostrils, and tiny glowing embers drift slowly upward from its crimson-and-gold scale armor before it settles into a fierce ready stance.",
    camera:
      "Slow smooth push-in with a subtle upward tilt as the glowing embers rise, settling cleanly on the proud hero pose.",
    lighting: "Warm golden candlelight key light with a fiery ember-orange rim glow from below.",
    audio: "Cute deep resonant mini-dragon rumble, soft crackling hearth embers, and a warm metallic armor clink.",
  },
  {
    id: "alchemist",
    label: "Midas",
    look:
      "smooth rounded golden-amber cube head with two simple dark dot eyes and no mouth, bright yellow-gold pointed wizard hat with round brass goggles resting on the front, golden yellow high-collared robe, holding up a round glass flask filled with glowing amber-orange potion in one rounded golden hand, with shiny gold coins orbiting in a halo around its hat and shoulders",
    shot: "Medium close-up, eye level, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a cheerful composed hero pose, the golden alchemist lifts and gently swirls the glowing amber glass potion flask; the molten-gold potion bubbles and flashes brightly inside the glass, making the orbiting shiny gold coins spin briskly in a glittering ring around its hat and shoulders with sparkling gold dust before slowing back to a buoyant gleaming hover.",
    camera:
      "Slow smooth push-in with a gentle 5-degree drift right so the orbiting gold coins show lively 3D parallax, settling cleanly centered.",
    lighting: "Warm golden candlelight key light with bright liquid-amber glow illuminating the face from the flask.",
    audio: "Bubbling glass potion fizz, bright clinking spinning gold coins, and a warm glittering alchemical chime.",
  },
  {
    id: "chrono",
    label: "Chrono",
    look:
      "smooth rounded warm-tan cube head with two simple dark round eyes and no mouth, topped with an upright brass-and-glass hourglass with golden sand resting directly on top of the cube head, antique bronze clock-gear shoulder pads, deep indigo robe with layered silver lapels, and small floating golden brass clockwork gears hovering around its head",
    shot: "Medium close-up, eye level, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a poised composed hero pose, the brass hourglass atop its cube head catches a warm golden glint as fine golden sand begins streaming down through the glass neck; the floating golden clockwork gears around its head spin briskly in interlocked rhythm, freeze together cleanly for a crisp half-second beat as a faint indigo-and-gold time ripple shimmers behind it, then resume a calm steady turn.",
    camera:
      "Controlled slow push-in that pauses cleanly right on the frozen clockwork beat and holds rock steady.",
    lighting: "Warm golden candlelight key light with a crisp cool-indigo and antique-brass rim highlight.",
    audio: "Crisp antique pocket-watch ticking, delicate brass gear clicks, and a brief resonant chronomancy chime on the beat.",
  },
  {
    id: "mirage",
    label: "Mirror",
    look:
      "smooth rounded soft-tan cube head with two simple black round eyes and no mouth, lavender-violet pointed wizard hat with a gold pointed tip, gold hatband, and faceted shattered-mirror reflective brim, split two-tone robe with matte violet on the left half and gleaming mirror-polished chrome silver on the right half, accompanied by a faint translucent ghostly mirror-duplicate silhouette offset behind it",
    shot: "Medium close-up, eye level, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a serene composed hero pose, the illusionist tilts its cube head curiously as its translucent silver-violet ghostly duplicate glides smoothly out to the side like a luminous echo, repeats the exact head tilt a fraction of a second later while subtle rainbow prism glints dance across the shattered-mirror hat brim and chrome robe, then slides smoothly back into alignment behind the wizard.",
    camera:
      "Gentle slow push-in with a tiny smooth truck left and settle back to center, showing layered parallax between the wizard and its ghostly reflection.",
    lighting: "Warm golden candlelight key light balanced with cool iridescent silver-violet prism reflections.",
    audio: "Shimmering crystal glass harmonics, airy ethereal prism whoosh, and a soft echoing bell.",
  },
  {
    id: "shadow",
    label: "Trickster",
    look:
      "matte charcoal-black rounded cube head with glowing bright purple narrowed eyes and a wide mischievous curved grin carved into the face, charcoal-black hooded cloak with ornate gold scrollwork and a gold clasp, topped by a two-horned curled charcoal jester hat with tiny gold bells and purple accents, black gloved hand with gold knuckle rings holding up an ornate purple-and-gold-edged charcoal spade playing card",
    shot: "Medium close-up, eye level, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a sly composed hero pose, the shadow trickster tilts its hooded jester head mischievously as its glowing violet eyes glint brighter and the tiny gold bells on its curled jester hat sway gently; with a swift swirl of dark violet magic wisps, it deftly flicks and spins the ornate purple-and-gold spade playing card upright between its gold-ringed fingers and flashes it toward the viewer in a confident flourish.",
    camera:
      "Smooth subtle push-in landing cleanly on the glowing purple eyes, wicked grin, and poised playing card.",
    lighting: "Warm golden tabletop candlelight paired with moody violet arcane rim lighting.",
    audio: "Crisp playing-card flick and snap, faint delicate jester bell tinkle, and a playful shadowy magic whoosh.",
  },
  {
    id: "phoenix",
    label: "Phoenix",
    look:
      "smooth rounded warm peach-tan cube head with two expressive dark oval eyes and no mouth, layered red-and-orange flame-feather crest rising from a small golden-beaked red cap on top of the head, high-collared red-and-orange feathered cloak with glowing golden edges and bright living orange flames licking upward from both shoulders",
    shot: "Medium close-up, subtle low angle, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a radiant composed hero pose, the phoenix mage lifts slightly with buoyant fiery grace as the living orange-and-gold flames on both feathered shoulders flare taller in warm curling arcs, sending glowing ember sparks and two delicate luminous fire-feathers drifting gently upward past its blazing crest before settling softly into a warm steady hero glow.",
    camera:
      "Gentle upward pedestal combined with a slow smooth push-in following the rising embers, settling cleanly on the centered hero portrait.",
    lighting: "Warm golden candlelight amplified by vivid sunlit orange-gold firelight flickering softly on the cube face.",
    audio: "Warm rushing fire bloom, bright triumphant crystalline chord, and cozy crackling flames.",
  },
  {
    id: "sovereign",
    label: "Sovereign",
    look:
      "smooth rounded warm-tan cube head with two calm dark oval eyes and no mouth, ornate jeweled gold royal crown with tiny ruby and sapphire gems resting directly on top of the cube head, deep royal-purple robe with plush ivory black-spotted ermine collar and cuffs, holding a short carved golden royal scepter upright in one rounded hand",
    shot: "Medium close-up, subtle low angle for regal presence, 50mm macro lens with shallow depth of field.",
    action:
      "Starting in a dignified composed hero pose, the sovereign archmage calmly raises its carved golden scepter a small distance with quiet regal authority; a warm halo of golden royal light blooms gracefully from the scepter's finial and sends tiny jewel sparkles dancing across the ruby-and-gold crown, then the wizard lowers the scepter slightly into a serene commanding stance.",
    camera:
      "Dignified slow smooth push-in, stopping cleanly as the golden crown glints settle.",
    lighting: "Warm golden candlelight key light with a soft royal-gold and subtle violet rim glow.",
    audio: "Noble warm harp arpeggio with a gentle resonant golden chord and delicate jeweled chime.",
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildPrompt(av) {
  return [
    av.shot,
    `The exact chunky 3D collectible-toy cube-headed wizard figurine from the reference image — ${av.look} — ${SHARED_STAGE}`,
    av.action,
    av.camera,
    SHARED_RULES,
    av.lighting,
    `Audio: ${av.audio}`,
  ].join(" ");
}

/** Composite the transparent 192x192 PNG cleanly onto a dark walnut studio square so no alpha fringes leak. */
function buildReferenceJpeg(avId) {
  const srcPng = path.join(AVATARS_DIR, `${avId}.png`);
  const refJpg = path.join(REVIEW_DIR, `${avId}.ref.jpg`);
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=#241811:s=512x512",
    "-i",
    srcPng,
    "-filter_complex",
    "[1:v]scale=440:440:flags=lanczos[fg];[0:v][fg]overlay=(W-w)/2:(H-h)/2",
    "-frames:v",
    "1",
    "-q:v",
    "2",
    refJpg,
  ]);
  return refJpg;
}

async function generateVideo(av) {
  const refJpg = buildReferenceJpeg(av.id);
  const imgB64 = fs.readFileSync(refJpg).toString("base64");
  const prompt = buildPrompt(av);

  let initJson = null;
  let lastErr = "no attempt";
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${API}/interactions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": API_KEY },
      body: JSON.stringify({
        model: MODEL,
        input: [
          { type: "text", text: prompt },
          { type: "image", mime_type: "image/jpeg", data: imgB64 },
        ],
        response_modalities: ["video"],
        background: true,
        response_format: {
          type: "video",
          aspect_ratio: "16:9",
          duration: "4s",
          resolution: "720p",
        },
        generation_config: {
          video_config: {
            task: "reference_to_video",
          },
        },
      }),
    });
    if (res.ok) {
      initJson = await res.json();
      break;
    }
    const text = await res.text();
    lastErr = `POST HTTP ${res.status}: ${text.slice(0, 220)}`;
    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404) {
      throw new Error(lastErr);
    }
    await sleep(Math.min(45_000, 5000 * 2 ** attempt));
  }
  if (!initJson?.id) throw new Error(lastErr);

  const id = initJson.id;
  for (let pollIdx = 0; pollIdx < 90; pollIdx++) {
    await sleep(4000);
    const pollRes = await fetch(`${API}/interactions/${id}`, {
      headers: { "x-goog-api-key": API_KEY },
    });
    if (!pollRes.ok) {
      if (pollRes.status >= 500 || pollRes.status === 429) continue;
      throw new Error(`POLL HTTP ${pollRes.status}: ${(await pollRes.text()).slice(0, 200)}`);
    }
    const data = await pollRes.json();
    if (data.status === "failed" || data.status === "cancelled" || data.error) {
      throw new Error(`Interaction ${data.status}: ${JSON.stringify(data.error ?? data).slice(0, 240)}`);
    }
    if (data.status === "completed") {
      for (const step of data.steps ?? []) {
        if (step.type !== "model_output") continue;
        for (const item of step.content ?? []) {
          if (item.type === "video" && item.data) {
            return Buffer.from(item.data, "base64");
          }
          if (item.type === "video" && item.uri) {
            const dl = await fetch(item.uri, { headers: { "x-goog-api-key": API_KEY } });
            if (!dl.ok) throw new Error(`Download URI HTTP ${dl.status}`);
            return Buffer.from(await dl.arrayBuffer());
          }
        }
      }
      throw new Error("Completed interaction had no video output");
    }
  }
  throw new Error(`Timed out waiting for interaction ${id}`);
}

/**
 * Web-optimize the MP4 (960x540 H.264 faststart + normalized stereo AAC with
 * tiny fade-in/out to prevent clicks), extract a crisp WebP poster from frame 0,
 * and render an 8-frame contact sheet in REVIEW_DIR for visual QA.
 */
function finalizeVideo(rawPath, outMp4, outPoster, outSheet) {
  const dur = Number(
    execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", rawPath],
      { encoding: "utf8" }
    ).trim()
  );
  const fadeOutStart = Math.max(0.2, (Number.isFinite(dur) ? dur : 4.0) - 0.25).toFixed(2);

  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    rawPath,
    "-vf",
    "scale=960:540:flags=lanczos,format=yuv420p",
    "-c:v",
    "libx264",
    "-profile:v",
    "high",
    "-level",
    "4.0",
    "-preset",
    "slow",
    "-crf",
    "22",
    "-af",
    `loudnorm=I=-18:TP=-2:LRA=11,afade=t=in:d=0.08,afade=t=out:st=${fadeOutStart}:d=0.25`,
    "-c:a",
    "aac",
    "-b:a",
    "112k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    outMp4,
  ]);

  // Frame 0 poster (WebP via cwebp) so the showcase renders immediately with zero black flash
  const tmpPosterPng = `${outPoster}.tmp.png`;
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    outMp4,
    "-vf",
    "select=eq(n\\,0)",
    "-vframes",
    "1",
    tmpPosterPng,
  ]);
  execFileSync("cwebp", ["-quiet", "-q", "86", tmpPosterPng, "-o", outPoster]);
  fs.rmSync(tmpPosterPng, { force: true });

  // 4x2 contact sheet (8 evenly spaced frames) for visual review
  execFileSync("ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    outMp4,
    "-vf",
    "fps=2,scale=360:-1,tile=4x2",
    "-frames:v",
    "1",
    outSheet,
  ]);
}

fs.mkdirSync(REVIEW_DIR, { recursive: true });
if (INSTALL) fs.mkdirSync(PUBLIC_VIDEOS_DIR, { recursive: true });

const todo = AVATARS.filter((a) => ONLY.length === 0 || ONLY.includes(a.id));
console.log(
  `Processing ${todo.length} avatar video(s) -> ${REVIEW_DIR}${INSTALL ? " (will install)" : ""}${
    REENCODE_ONLY ? " [re-encode only]" : ""
  }`
);

let failures = 0;

// Run up to 4 concurrent video generations to finish quickly while respecting rate limits
const CONCURRENCY = 4;
const queue = [...todo];
async function worker() {
  while (queue.length > 0) {
    const av = queue.shift();
    const rawPath = path.join(REVIEW_DIR, `${av.id}.raw.mp4`);
    const outMp4 = path.join(REVIEW_DIR, `${av.id}.mp4`);
    const outPoster = path.join(REVIEW_DIR, `${av.id}.webp`);
    const outSheet = path.join(REVIEW_DIR, `${av.id}.sheet.png`);
    const t0 = Date.now();
    try {
      if (!REENCODE_ONLY && (FORCE || !fs.existsSync(rawPath))) {
        console.log(`  [${av.id}] generating via ${MODEL}...`);
        const buf = await generateVideo(av);
        fs.writeFileSync(rawPath, buf);
      } else if (!fs.existsSync(rawPath)) {
        throw new Error(`Missing cached raw file: ${rawPath}`);
      } else {
        console.log(`  [${av.id}] reusing cached raw MP4`);
      }
      finalizeVideo(rawPath, outMp4, outPoster, outSheet);
      const kb = Math.round(fs.statSync(outMp4).size / 1024);
      const pkb = Math.round(fs.statSync(outPoster).size / 1024);
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`  [${av.id}] (${av.label}) OK in ${secs}s -> ${kb} KB mp4, ${pkb} KB webp poster`);
      if (INSTALL) {
        fs.copyFileSync(outMp4, path.join(PUBLIC_VIDEOS_DIR, `${av.id}.mp4`));
        fs.copyFileSync(outPoster, path.join(PUBLIC_VIDEOS_DIR, `${av.id}.webp`));
      }
    } catch (err) {
      failures++;
      console.error(`  [${av.id}] (${av.label}) FAILED: ${err.message}`);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, () => worker()));
console.log(failures ? `Done with ${failures} failure(s).` : "All avatar videos ready.");
process.exit(failures ? 1 : 0);
