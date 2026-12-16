import {
  CanvasTexture,
  ClampToEdgeWrapping,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from "three";
import { getTrayImage } from "./trayImages";

/**
 * Surface detail for the tray and the cubes. The tray wood, felt, brass, screw and bolt heads are generated pictures
 * (see trayImages.ts); the cube glaze grain and the recessed-letter bump are painted once on a canvas and reused.
 * Every picture also keeps a painted canvas twin as its fallback.
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

function noise1(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function colorTexture(c: HTMLCanvasElement, repeat = false): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = RepeatWrapping;
  } else {
    t.wrapS = t.wrapT = ClampToEdgeWrapping;
  }
  return t;
}

function dataTexture(c: HTMLCanvasElement, repeat = false): CanvasTexture {
  const t = new CanvasTexture(c);
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

export interface SurfaceSet {
  map: Texture;
  bump: Texture;
  rough: Texture;
}

// ---------------------------------------------------------------------------------------------------------------
// Painted tray surfaces. The wood, felt, brass, screw and bolt pictures live in /public/textures (made with
// scripts/generate-gemini-tray-textures.mjs and scripts/make-tray-texture-maps.py) and are decoded by trayImages.ts
// before the arena mounts. The old procedural painters below stay as the fallback: a picture that failed to load
// is replaced by its painted twin, never by a blank face.
// ---------------------------------------------------------------------------------------------------------------
function memo<T>(make: () => T): () => T {
  let v: T | undefined;
  return () => (v ??= make());
}

function loadImageTexture(file: string, fallback: () => TexImageSource, opts: { color: boolean; repeat: boolean }): Texture {
  const t = new Texture(getTrayImage(file) ?? fallback());
  if (opts.color) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = opts.repeat ? RepeatWrapping : ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

type RGB = [number, number, number];

/** Grain running along +U with a few darker growth rings and open pores. */
function paintWood(seed: number, dark: RGB, light: RGB): SurfaceSet {
  const W = 512;
  const H = 512;
  const color = canvas(W, H);
  const height = canvas(W, H);
  const rough = canvas(W, H);
  const cg = color.getContext("2d")!;
  const hg = height.getContext("2d")!;
  const rg = rough.getContext("2d")!;
  const cImg = cg.createImageData(W, H);
  const hImg = hg.createImageData(W, H);
  const rImg = rg.createImageData(W, H);
  const rand = mulberry32(seed);
  const s = seed * 0.37;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const warp = noise1(x * 0.011 + s) * 22 + noise1(x * 0.045 + s * 2) * 3;
      const yy = y + warp;
      const rings =
        Math.sin(yy * 0.17 + noise1(yy * 0.03 + s) * 7) * 0.5 + 0.5;
      const fine = noise1(yy * 0.9 + s * 3) * 0.5 + noise1(yy * 2.3 + s) * 0.5;
      const broad = noise1(yy * 0.012 + s * 5);
      let v = rings * 0.38 + fine * 0.3 + broad * 0.32;
      // streaky fibres: stretch noise along x so grain reads as long lines
      v += (noise2(x * 0.02, y * 0.9 + s) - 0.5) * 0.18;
      v = Math.max(0, Math.min(1, v));
      const i = (y * W + x) * 4;
      cImg.data[i] = dark[0] + (light[0] - dark[0]) * v;
      cImg.data[i + 1] = dark[1] + (light[1] - dark[1]) * v;
      cImg.data[i + 2] = dark[2] + (light[2] - dark[2]) * v;
      cImg.data[i + 3] = 255;
      const hv = 150 + v * 80;
      hImg.data[i] = hImg.data[i + 1] = hImg.data[i + 2] = hv;
      hImg.data[i + 3] = 255;
      const rv = 118 + (1 - v) * 62;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = rv;
      rImg.data[i + 3] = 255;
    }
  }

  // open pores: short dark dashes that follow the grain
  for (let n = 0; n < 1800; n++) {
    const x = Math.floor(rand() * W);
    const y = Math.floor(rand() * H);
    const len = 2 + Math.floor(rand() * 9);
    const depth = 0.18 + rand() * 0.26;
    for (let k = 0; k < len; k++) {
      const px = (x + k) % W;
      const i = (y * W + px) * 4;
      cImg.data[i] *= 1 - depth;
      cImg.data[i + 1] *= 1 - depth;
      cImg.data[i + 2] *= 1 - depth;
      hImg.data[i] = hImg.data[i + 1] = hImg.data[i + 2] = hImg.data[i] * 0.55;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = Math.min(
        255,
        rImg.data[i] + 40
      );
    }
  }

  cg.putImageData(cImg, 0, 0);
  hg.putImageData(hImg, 0, 0);
  rg.putImageData(rImg, 0, 0);
  return {
    map: colorTexture(color, true),
    bump: dataTexture(height, true),
    rough: dataTexture(rough, true),
  };
}

const proceduralRail = memo(() => paintWood(11, [66, 36, 18], [128, 78, 42]));
const proceduralSlab = memo(() => paintWood(29, [38, 22, 12], [78, 46, 25]));
let walnutFrame: SurfaceSet | null = null;
let walnutSlab: SurfaceSet | null = null;

/** Walnut for the outer frame rails (grain runs along U). */
export function getRailWood(): SurfaceSet {
  walnutFrame ??= {
    map: loadImageTexture("tray-wood-rail.webp", () => proceduralRail().map.image, { color: true, repeat: true }),
    bump: loadImageTexture("tray-wood-rail-bump.webp", () => proceduralRail().bump.image, { color: false, repeat: true }),
    rough: loadImageTexture("tray-wood-rail-rough.webp", () => proceduralRail().rough.image, { color: false, repeat: true }),
  };
  return walnutFrame;
}

/** Deeper, nearly black walnut for the base slab and the grid dividers. */
export function getSlabWood(): SurfaceSet {
  walnutSlab ??= {
    map: loadImageTexture("tray-wood-slab.webp", () => proceduralSlab().map.image, { color: true, repeat: true }),
    bump: loadImageTexture("tray-wood-slab-bump.webp", () => proceduralSlab().bump.image, { color: false, repeat: true }),
    rough: loadImageTexture("tray-wood-slab-rough.webp", () => proceduralSlab().rough.image, { color: false, repeat: true }),
  };
  return walnutSlab;
}

/** Same grain rotated a quarter turn so it follows rails that run along Z. */
export function rotatedCopy<T extends Texture>(tex: T): T {
  const t = tex.clone() as T;
  t.center.set(0.5, 0.5);
  t.rotation = Math.PI / 2;
  t.needsUpdate = true;
  return t;
}

let feltSet: SurfaceSet | null = null;

/** Slate-blue felt picture with a baked edge shadow; the roughness is a flat matte grey. */
export function getFelt(): SurfaceSet {
  feltSet ??= {
    map: loadImageTexture("tray-felt.webp", () => proceduralFelt().map.image, { color: true, repeat: false }),
    bump: loadImageTexture("tray-felt-bump.webp", () => proceduralFelt().bump.image, { color: false, repeat: false }),
    rough: proceduralFeltRough(),
  };
  return feltSet;
}

/** A flat, very matte roughness map (felt has no shine), made once. */
function proceduralFeltRough(): Texture {
  const c = canvas(4, 4);
  const g = c.getContext("2d")!;
  g.fillStyle = "rgb(240,240,240)";
  g.fillRect(0, 0, 4, 4);
  return dataTexture(c);
}

const proceduralFelt = memo(paintFelt);

/** The old painted felt: fibre noise, slow mottling and baked edge occlusion (fallback). */
function paintFelt(): SurfaceSet {
  const W = 512;
  const H = 512;
  const color = canvas(W, H);
  const height = canvas(W, H);
  const rough = canvas(W, H);
  const cg = color.getContext("2d")!;
  const hg = height.getContext("2d")!;
  const rg = rough.getContext("2d")!;
  const cImg = cg.createImageData(W, H);
  const hImg = hg.createImageData(W, H);
  const rImg = rg.createImageData(W, H);
  const rand = mulberry32(77);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const mott = noise2(x * 0.018, y * 0.018) * 0.6 + noise2(x * 0.07, y * 0.07) * 0.4;
      const fibre = rand();
      // edge occlusion: darker toward the rails so the floor reads as recessed
      const ex = Math.min(x, W - 1 - x) / (W * 0.12);
      const ey = Math.min(y, H - 1 - y) / (H * 0.12);
      const edge = Math.min(1, Math.min(ex, ey));
      const ao = 0.55 + 0.45 * edge * edge * (3 - 2 * edge);
      const v = (0.72 + mott * 0.22 + (fibre - 0.5) * 0.2) * ao;
      const i = (y * W + x) * 4;
      cImg.data[i] = 58 * v * 1.15;
      cImg.data[i + 1] = 72 * v * 1.15;
      cImg.data[i + 2] = 92 * v * 1.15;
      cImg.data[i + 3] = 255;
      const hv = 120 + fibre * 110;
      hImg.data[i] = hImg.data[i + 1] = hImg.data[i + 2] = hv;
      hImg.data[i + 3] = 255;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = 235 + fibre * 20;
      rImg.data[i + 3] = 255;
    }
  }
  cg.putImageData(cImg, 0, 0);
  hg.putImageData(hImg, 0, 0);
  rg.putImageData(rImg, 0, 0);
  return {
    map: colorTexture(color),
    bump: dataTexture(height),
    rough: dataTexture(rough),
  };
}

let brushed: { map: Texture; rough: Texture; bump: Texture } | null = null;

/** Brushed antique brass for the trim, studs and fixings. */
export function getBrushedMetal(): { map: Texture; rough: Texture; bump: Texture } {
  brushed ??= {
    map: loadImageTexture("tray-brass.webp", paintBrassColor, { color: true, repeat: true }),
    bump: loadImageTexture("tray-brass-bump.webp", () => proceduralBrushed().bump.image, { color: false, repeat: true }),
    rough: loadImageTexture("tray-brass-rough.webp", () => proceduralBrushed().rough.image, { color: false, repeat: true }),
  };
  return brushed;
}

function paintBrassColor(): HTMLCanvasElement {
  const c = canvas(8, 8);
  const g = c.getContext("2d")!;
  g.fillStyle = "#d6b054";
  g.fillRect(0, 0, 8, 8);
  return c;
}

let screwTex: Texture | null = null;
let hexNutTex: Texture | null = null;

function paintDisc(sides: number): () => HTMLCanvasElement {
  return () => {
    const c = canvas(64, 64);
    const g = c.getContext("2d")!;
    g.fillStyle = "#c9a24a";
    g.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const x = 32 + Math.cos(a) * 31;
      const y = 32 + Math.sin(a) * 31;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    return c;
  };
}

/** Round slotted brass screw head, top view, transparent corners. */
export function getScrewTexture(): Texture {
  screwTex ??= loadImageTexture("tray-screw.webp", paintDisc(48), { color: true, repeat: false });
  return screwTex;
}

/** Hexagonal brass bolt head, top view; its two corners touch the left and right edges. */
export function getHexNutTexture(): Texture {
  hexNutTex ??= loadImageTexture("tray-hexnut.webp", paintDisc(6), { color: true, repeat: false });
  return hexNutTex;
}

const proceduralBrushed = memo(paintBrushed);

/** The old lathe-line painter (fallback). */
function paintBrushed(): { rough: CanvasTexture; bump: CanvasTexture } {
  const W = 256;
  const H = 256;
  const rough = canvas(W, H);
  const bump = canvas(W, H);
  const rg = rough.getContext("2d")!;
  const bg = bump.getContext("2d")!;
  const rImg = rg.createImageData(W, H);
  const bImg = bg.createImageData(W, H);
  const rand = mulberry32(5);
  const rows = new Float32Array(H);
  for (let y = 0; y < H; y++) rows[y] = rand();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = rows[y] * 0.7 + rand() * 0.3;
      rImg.data[i] = rImg.data[i + 1] = rImg.data[i + 2] = 80 + r * 80;
      rImg.data[i + 3] = 255;
      bImg.data[i] = bImg.data[i + 1] = bImg.data[i + 2] = 110 + r * 120;
      bImg.data[i + 3] = 255;
    }
  }
  rg.putImageData(rImg, 0, 0);
  bg.putImageData(bImg, 0, 0);
  return { rough: dataTexture(rough, true), bump: dataTexture(bump, true) };
}

const GRAIN = 256;

function paintGrain(g: CanvasRenderingContext2D, base: number): void {
  const img = g.createImageData(GRAIN, GRAIN);
  const rand = mulberry32(1337);
  for (let y = 0; y < GRAIN; y++) {
    for (let x = 0; x < GRAIN; x++) {
      const low = noise2(x * 0.05, y * 0.05) - 0.5;
      const v = base + (rand() - 0.5) * 26 + low * 22;
      const i = (y * GRAIN + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

let sideGrain: CanvasTexture | null = null;

/** Glaze orange-peel for the five plain faces of every cube. */
export function getGlazeGrain(): CanvasTexture {
  if (sideGrain) return sideGrain;
  const c = canvas(GRAIN, GRAIN);
  paintGrain(c.getContext("2d")!, 190);
  sideGrain = dataTexture(c);
  return sideGrain;
}

const engraveCache = new Map<string, CanvasTexture>();

function paintEngrave(g: CanvasRenderingContext2D, letter: string): void {
  paintGrain(g, 196);
  const isQu = letter === "QU";
  const glyph = isQu ? "Qu" : letter;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.font = `800 ${isQu ? 128 : 168}px "JetBrains Mono", ui-monospace, monospace`;
  const cx = GRAIN / 2 - (isQu ? 4 : 0);
  const cy = GRAIN / 2 + 8;
  // stepped strokes give the carved letter a sloped wall instead of a hard cut
  g.strokeStyle = "#a8a8a8";
  g.lineWidth = 12;
  g.strokeText(glyph, cx, cy);
  g.strokeStyle = "#868686";
  g.lineWidth = 7;
  g.strokeText(glyph, cx, cy);
  g.fillStyle = "#585858";
  g.fillText(glyph, cx, cy);
  // raised bezel line just inside the face edge
  g.strokeStyle = "#e0e0e0";
  g.lineWidth = 5;
  g.strokeRect(10, 10, GRAIN - 20, GRAIN - 20);
}

/** Height map: glaze grain plus the letter pressed into the top face. */
export function getEngraveBump(letter: string): CanvasTexture {
  const key = letter === "?" ? "?" : letter;
  let tex = engraveCache.get(key);
  if (!tex) {
    const c = canvas(GRAIN, GRAIN);
    paintEngrave(c.getContext("2d")!, key);
    tex = dataTexture(c);
    tex.userData = { letter: key };
    engraveCache.set(key, tex);
  }
  return tex;
}

/** Called once web fonts finish loading so the engraving uses the real face. */
export function redrawEngravings(): void {
  for (const tex of engraveCache.values()) {
    const { letter } = tex.userData as { letter: string };
    const g = (tex.image as HTMLCanvasElement).getContext("2d")!;
    paintEngrave(g, letter);
    tex.needsUpdate = true;
  }
}

if (typeof document !== "undefined" && document.fonts?.ready) {
  void document.fonts.ready.then(redrawEngravings).catch(() => undefined);
}
