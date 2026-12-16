import { CanvasTexture, SRGBColorSpace } from "three";
import { getLetterValue, type SpecialTileType } from "@wordfactory/shared";
import { SIZE, STYLES, UNDERLINE_LETTERS, drawBadgeSymbol, drawFace, roundRect } from "./cubeFaceDraw";

export { drawFace };

const cache = new Map<string, CanvasTexture>();
const sideCache = new Map<string, CanvasTexture>();
const glitchCache = new Map<string, CanvasTexture>();
const staticCache = new Map<string, CanvasTexture>();
const decoyCache = new Map<string, CanvasTexture>();
const disabledCache = new Map<string, CanvasTexture>();
const volatileCache = new Map<string, CanvasTexture>();

/**
 * Draws one of the 5 molded side/bottom faces of a real 6-sided Word Factory die.
 * Matches the ceramic body color and bevel tone so all 6 faces wrap seamlessly on
 * RoundedBoxGeometry, with an engraved letter that stays subtly recessed compared
 * to the active playable top face.
 */
export function drawSideFace(
  g: CanvasRenderingContext2D,
  letter: string,
  special: SpecialTileType
): void {
  const st = STYLES[special] ?? STYLES.none;
  g.clearRect(0, 0, SIZE, SIZE);

  // Ceramic body gradient (slightly warmer/deeper than top face so top reads first)
  const grad = g.createLinearGradient(0, 0, SIZE, SIZE);
  grad.addColorStop(0, st.bg[0]);
  grad.addColorStop(1, st.bg[1]);
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);

  if (special === "WILD") {
    const rg = g.createLinearGradient(0, 0, SIZE, SIZE);
    ["#ffb3e6", "#b3d9ff", "#b8ffd9", "#fff3b0", "#ffb3e6"].forEach((c, i) =>
      rg.addColorStop(i / 4, c)
    );
    g.fillStyle = rg;
    g.globalAlpha = 0.72;
    g.fillRect(0, 0, SIZE, SIZE);
    g.globalAlpha = 1;
  }

  // Slight warm ambient shade so side faces read physically as vertical sides
  g.fillStyle =
    special === "CURSED" ? "rgba(12,2,4,0.16)" : "rgba(70,48,18,0.065)";
  g.fillRect(0, 0, SIZE, SIZE);

  // Sculpted concave circular die dimple (classic physical Word Factory cube dish)
  const dish = g.createRadialGradient(
    SIZE * 0.46,
    SIZE * 0.44,
    SIZE * 0.08,
    SIZE / 2,
    SIZE / 2,
    SIZE * 0.46
  );
  if (special === "CURSED") {
    dish.addColorStop(0, "rgba(255,140,140,0.06)");
    dish.addColorStop(0.75, "rgba(0,0,0,0.12)");
    dish.addColorStop(1, "rgba(0,0,0,0.28)");
  } else {
    dish.addColorStop(0, "rgba(255,255,255,0.18)");
    dish.addColorStop(0.72, "rgba(110,82,42,0.06)");
    dish.addColorStop(1, "rgba(75,52,20,0.18)");
  }
  g.fillStyle = dish;
  g.fillRect(0, 0, SIZE, SIZE);

  // Subtle recessed ring outline around the molded dish
  g.strokeStyle =
    special === "CURSED"
      ? "rgba(255,90,100,0.22)"
      : st.rim
      ? `${st.rim}55`
      : "rgba(96,72,42,0.14)";
  g.lineWidth = 4;
  roundRect(g, 18, 18, SIZE - 36, SIZE - 36, 30);
  g.stroke();

  // Carved die letter on the side face
  const isQu = letter === "QU";
  g.save();
  g.globalAlpha = special === "CURSED" ? 0.88 : 0.78;
  g.fillStyle = st.ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.shadowColor =
    special === "CURSED" ? "rgba(0,0,0,0.5)" : "rgba(255,255,255,0.5)";
  g.shadowOffsetY = 2.5;
  g.shadowBlur = 0;
  g.font = `800 ${isQu ? 108 : 144}px "JetBrains Mono", ui-monospace, monospace`;
  g.fillText(isQu ? "Qu" : letter, SIZE / 2 - (isQu ? 3 : 0), SIZE / 2 + 5);
  g.shadowColor = "transparent";
  g.shadowOffsetY = 0;

  if (UNDERLINE_LETTERS.has(letter)) {
    g.fillRect(SIZE * 0.35, SIZE * 0.78, SIZE * 0.3, 8);
  }
  g.restore();

  // Subtle point pip matching real dice engraving
  if (letter !== "?") {
    const v = getLetterValue(letter);
    g.font = '800 30px "JetBrains Mono", monospace';
    g.textAlign = "right";
    g.textBaseline = "middle";
    g.fillStyle =
      special === "CURSED" ? "rgba(255,190,190,0.65)" : "rgba(48,36,24,0.42)";
    g.fillText(String(v), SIZE - 28, SIZE - 32);
  }
}

export function getFaceTexture(
  letter: string,
  special: SpecialTileType
): CanvasTexture {
  const key = `${letter}|${special}`;
  let tex = cache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawFace(g, letter, special);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    tex.userData = { letter, special };
    cache.set(key, tex);
  }
  return tex;
}

export function getSideFaceTexture(
  letter: string,
  special: SpecialTileType
): CanvasTexture {
  const key = `${letter}|${special}`;
  let tex = sideCache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawSideFace(g, letter, special);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData = { letter, special };
    sideCache.set(key, tex);
  }
  return tex;
}

/**
 * Draws a glitched RGB chromatic-split & scanline-sliced letter face (zero emojis).
 */
function drawGlitchFace(
  g: CanvasRenderingContext2D,
  letter: string,
  variant: number
): void {
  g.clearRect(0, 0, SIZE, SIZE);

  // Dark electrified ceramic slate base
  const grad = g.createLinearGradient(0, 0, SIZE, SIZE);
  grad.addColorStop(0, variant === 1 ? "#1e1b4b" : "#172554");
  grad.addColorStop(1, variant === 2 ? "#3b0764" : "#0f172a");
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);

  // Electric cyan/magenta border frame
  g.strokeStyle = variant === 1 ? "#f43f5e" : "#22d3ee";
  g.lineWidth = 10;
  roundRect(g, 10, 10, SIZE - 20, SIZE - 20, 24);
  g.stroke();

  const isQu = letter === "QU";
  const fontStr = `800 ${isQu ? 124 : 164}px "JetBrains Mono", ui-monospace, monospace`;
  const text = isQu ? "Qu" : letter;
  const cx = SIZE / 2 - (isQu ? 4 : 0);
  const cy = SIZE / 2 + 8;
  const shift = variant === 0 ? 9 : variant === 1 ? 13 : 7;

  g.font = fontStr;
  g.textAlign = "center";
  g.textBaseline = "middle";

  // Chromatic split: cyan left, magenta right, bright white core
  g.fillStyle = "rgba(34, 211, 238, 0.9)";
  g.fillText(text, cx - shift, cy - 2);
  g.fillStyle = "rgba(244, 63, 94, 0.9)";
  g.fillText(text, cx + shift, cy + 2);
  g.fillStyle = "#f8fafc";
  g.fillText(text, cx, cy);

  // Horizontal glitch slice tear bars
  const slices =
    variant === 0
      ? [
          [42, 22, 16],
          [116, 26, -18],
          [184, 18, 12],
        ]
      : variant === 1
      ? [
          [66, 28, -20],
          [148, 22, 18],
          [202, 14, -12],
        ]
      : [
          [34, 18, -14],
          [98, 24, 16],
          [166, 24, -16],
        ];
  for (const [sy, sh, dx] of slices) {
    g.fillStyle = dx > 0 ? "rgba(34,211,238,0.22)" : "rgba(244,63,94,0.22)";
    g.fillRect(14, sy, SIZE - 28, sh);
    g.fillStyle = "rgba(255,255,255,0.35)";
    g.fillRect(14 + Math.max(0, dx), sy + 2, SIZE - 42, 3);
  }

  // Crisp scanlines
  g.fillStyle = "rgba(2, 6, 23, 0.24)";
  for (let y = 12; y < SIZE - 12; y += 8) {
    g.fillRect(12, y, SIZE - 24, 2);
  }
}

export function getGlitchFaceTexture(
  letter: string,
  variant: number
): CanvasTexture {
  const v = ((variant % 3) + 3) % 3;
  const key = `${letter}|${v}`;
  let tex = glitchCache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawGlitchFace(g, letter, v);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData = { letter, variant: v };
    glitchCache.set(key, tex);
  }
  return tex;
}

/** Tiny deterministic noise so a cached static or decoy face always looks the same. */
function faceNoise(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * STATIC: the real letter, smeared by interference, with speckle noise and bright crackle lines.
 * Cycled quickly by the cube so the face seems to buzz. Still the true letter, still playable.
 */
function drawStaticFace(g: CanvasRenderingContext2D, letter: string, variant: number): void {
  drawFace(g, letter, "none");
  const rnd = faceNoise(variant * 97 + letter.charCodeAt(0));

  // Interference smear: the letter doubled and shifted so it blurs
  const isQu = letter === "QU";
  g.save();
  g.font = `800 ${isQu ? 124 : 164}px "JetBrains Mono", ui-monospace, monospace`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "rgba(250, 204, 21, 0.28)";
  const dx = (variant % 2 === 0 ? 1 : -1) * (7 + variant * 2);
  g.fillText(isQu ? "Qu" : letter, SIZE / 2 + dx, SIZE / 2 + 8);
  g.fillStyle = "rgba(56, 189, 248, 0.22)";
  g.fillText(isQu ? "Qu" : letter, SIZE / 2 - dx, SIZE / 2 + 12);
  g.restore();

  // Speckle noise
  for (let i = 0; i < 260; i++) {
    const x = rnd() * SIZE;
    const y = rnd() * SIZE;
    g.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.55)" : "rgba(15,23,42,0.5)";
    g.fillRect(x, y, 2 + rnd() * 3, 2);
  }

  // Bright forked crackle lines
  g.strokeStyle = "rgba(254, 240, 138, 0.95)";
  g.lineWidth = 3;
  g.lineCap = "round";
  for (let b = 0; b < 3; b++) {
    let x = rnd() * SIZE;
    let y = 0;
    g.beginPath();
    g.moveTo(x, y);
    while (y < SIZE) {
      y += 16 + rnd() * 26;
      x += (rnd() - 0.5) * 62;
      g.lineTo(Math.max(6, Math.min(SIZE - 6, x)), Math.min(SIZE, y));
    }
    g.stroke();
  }

  // Rolling scan band
  g.fillStyle = "rgba(255, 255, 255, 0.16)";
  g.fillRect(0, (variant * 61) % (SIZE - 36), SIZE, 28);

  g.strokeStyle = "#facc15";
  g.lineWidth = 8;
  roundRect(g, 10, 10, SIZE - 20, SIZE - 20, 24);
  g.stroke();
}

export function getStaticFaceTexture(letter: string, variant: number): CanvasTexture {
  const v = ((variant % 4) + 4) % 4;
  const key = `${letter}|${v}`;
  let tex = staticCache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawStaticFace(g, letter, v);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData = { letter, variant: v };
    staticCache.set(key, tex);
  }
  return tex;
}

/**
 * DECOY: a steady, believable face showing a WRONG letter under a violet phantom veil.
 * The real letter is what scores; the face only lies about it.
 */
function drawDecoyFace(g: CanvasRenderingContext2D, fakeLetter: string, special: SpecialTileType): void {
  drawFace(g, fakeLetter, special);
  g.fillStyle = "rgba(124, 58, 237, 0.2)";
  g.fillRect(0, 0, SIZE, SIZE);
  g.strokeStyle = "rgba(167, 139, 250, 0.9)";
  g.lineWidth = 7;
  g.setLineDash([22, 14]);
  roundRect(g, 12, 12, SIZE - 24, SIZE - 24, 24);
  g.stroke();
  g.setLineDash([]);
  // Faint ghost rim in the corners so it reads as "not quite solid"
  const grad = g.createRadialGradient(SIZE / 2, SIZE / 2, SIZE * 0.25, SIZE / 2, SIZE / 2, SIZE * 0.75);
  grad.addColorStop(0, "rgba(167,139,250,0)");
  grad.addColorStop(1, "rgba(76,29,149,0.38)");
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);
}

export function getDecoyFaceTexture(fakeLetter: string, special: SpecialTileType): CanvasTexture {
  const key = `${fakeLetter}|${special}`;
  let tex = decoyCache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawDecoyFace(g, fakeLetter, special);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    tex.userData = { letter: fakeLetter, special };
    decoyCache.set(key, tex);
  }
  return tex;
}

/**
 * Draws a charred, disabled cube face with crimson lock framing (zero emojis).
 */
function drawDisabledFace(g: CanvasRenderingContext2D, letter: string): void {
  g.clearRect(0, 0, SIZE, SIZE);
  const grad = g.createLinearGradient(0, 0, SIZE, SIZE);
  grad.addColorStop(0, "#334155");
  grad.addColorStop(1, "#1e293b");
  g.fillStyle = grad;
  g.fillRect(0, 0, SIZE, SIZE);

  // Subtle diagonal lock stripes
  g.save();
  g.strokeStyle = "rgba(239, 68, 68, 0.14)";
  g.lineWidth = 10;
  for (let x = -SIZE; x < SIZE * 2; x += 32) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + SIZE, SIZE);
    g.stroke();
  }
  g.restore();

  // Crimson lock frame
  g.strokeStyle = "#dc2626";
  g.lineWidth = 12;
  roundRect(g, 10, 10, SIZE - 20, SIZE - 20, 24);
  g.stroke();

  // Muted locked letter underneath
  const isQu = letter === "QU";
  g.fillStyle = "rgba(148, 163, 184, 0.36)";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = `800 ${isQu ? 120 : 158}px "JetBrains Mono", ui-monospace, monospace`;
  g.fillText(isQu ? "Qu" : letter, SIZE / 2 - (isQu ? 4 : 0), SIZE / 2 + 8);
}

export function getDisabledFaceTexture(letter: string): CanvasTexture {
  let tex = disabledCache.get(letter);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawDisabledFace(g, letter);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    tex.userData = { letter };
    disabledCache.set(letter, tex);
  }
  return tex;
}

/**
 * Draws an explosive Volatile cube face with glowing magma cracks & crisp hazard pip (zero emojis).
 */
function drawVolatileFace(
  g: CanvasRenderingContext2D,
  letter: string,
  special: SpecialTileType
): void {
  drawFace(g, letter, special);

  // Molten amber-red fissure cracks around perimeter
  g.save();
  g.strokeStyle = "#f97316";
  g.lineWidth = 10;
  roundRect(g, 9, 9, SIZE - 18, SIZE - 18, 26);
  g.stroke();

  g.strokeStyle = "rgba(239, 68, 68, 0.78)";
  g.lineWidth = 4.5;
  g.lineCap = "round";
  const cracks: [number, number, number, number, number, number][] = [
    [16, 62, 48, 82, 72, 68],
    [SIZE - 16, 74, SIZE - 52, 92, SIZE - 68, 114],
    [22, SIZE - 58, 56, SIZE - 76, 80, SIZE - 62],
    [SIZE - 26, SIZE - 42, SIZE - 62, SIZE - 64, SIZE - 84, SIZE - 48],
  ];
  for (const [x1, y1, x2, y2, x3, y3] of cracks) {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.stroke();
  }

  // Crisp top-right "TNT" diamond hazard badge (zero emoji)
  g.fillStyle = "#dc2626";
  roundRect(g, SIZE - 78, 14, 64, 38, 10);
  g.fill();
  g.fillStyle = "#fef08a";
  g.font = '800 22px "JetBrains Mono", monospace';
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("BOMB", SIZE - 46, 34);
  g.restore();
}

export function getVolatileFaceTexture(
  letter: string,
  special: SpecialTileType
): CanvasTexture {
  const key = `${letter}|${special}`;
  let tex = volatileCache.get(key);
  if (!tex) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d")!;
    drawVolatileFace(g, letter, special);
    tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    tex.userData = { letter, special };
    volatileCache.set(key, tex);
  }
  return tex;
}

/** Glossy obsidian ink splat texture (transparent background) for Ink Blot Hex. */
let inkTex: CanvasTexture | null = null;
export function getInkTexture(): CanvasTexture {
  if (inkTex) return inkTex;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#07060d";
  g.beginPath();
  const blobs: [number, number, number][] = [
    [128, 128, 96],
    [70, 100, 46],
    [190, 90, 42],
    [180, 190, 50],
    [80, 186, 44],
    [128, 40, 30],
    [214, 150, 24],
    [40, 150, 24],
  ];
  for (const [x, y, r] of blobs) {
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, Math.PI * 2);
  }
  g.fill();
  g.fillStyle = "rgba(120,110,170,.35)";
  g.beginPath();
  g.ellipse(100, 90, 34, 16, -0.6, 0, Math.PI * 2);
  g.fill();
  inkTex = new CanvasTexture(c);
  inkTex.colorSpace = SRGBColorSpace;
  return inkTex;
}

export function redrawAllFaces(): void {
  for (const tex of cache.values()) {
    const { letter, special } = tex.userData as {
      letter: string;
      special: SpecialTileType;
    };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    drawFace(g, letter, special);
    tex.needsUpdate = true;
  }
  for (const tex of sideCache.values()) {
    const { letter, special } = tex.userData as {
      letter: string;
      special: SpecialTileType;
    };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    drawSideFace(g, letter, special);
    tex.needsUpdate = true;
  }
  for (const tex of glitchCache.values()) {
    const { letter, variant } = tex.userData as {
      letter: string;
      variant: number;
    };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    drawGlitchFace(g, letter, variant);
    tex.needsUpdate = true;
  }
  for (const tex of disabledCache.values()) {
    const { letter } = tex.userData as { letter: string };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    drawDisabledFace(g, letter);
    tex.needsUpdate = true;
  }
  for (const tex of volatileCache.values()) {
    const { letter, special } = tex.userData as {
      letter: string;
      special: SpecialTileType;
    };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    drawVolatileFace(g, letter, special);
    tex.needsUpdate = true;
  }
}

if (typeof document !== "undefined" && document.fonts?.load) {
  void document.fonts
    .load('800 100px "JetBrains Mono"')
    .then(redrawAllFaces)
    .catch(() => undefined);
  void document.fonts.ready.then(redrawAllFaces).catch(() => undefined);
}
