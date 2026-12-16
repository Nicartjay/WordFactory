import { Color } from "three";

export const PITCH = 1.0;
export const CUBE = 0.86;
export const CUBE_HALF = CUBE / 2;
/** Resting height of the chunky 1:1:1 cube center above the tray felt */
export const REST_Y = CUBE_HALF + 0.02;
export const TOP_Y = REST_Y + CUBE_HALF;
/** Height of the path beam: just above a lit (lifted) cube's top face */
export const TOP_Y_BEAM = TOP_Y + 0.26;

/** The classic tray is 5 x 5; every other size is squeezed or stretched to fill the same frame. */
export const BASE_SIZE = 5;

/** Side length of the tray a board of `count` cubes makes (25 -> 5, 100 -> 10, 4 -> 2). */
export function traySide(count: number): number {
  return Math.max(1, Math.round(Math.sqrt(count)));
}

/** How much a cube is scaled so an N x N tray fills the 5 x 5 frame: 10x10 cubes are half size, 2x2 cubes 2.5x. */
export function cellScale(n: number): number {
  return BASE_SIZE / Math.max(1, n);
}

/**
 * Where a cube sits inside the scaled cube layer: pitch 1, centred on the tray. The cube layer is scaled by
 * `cellScale(n)`, so every cube, beam and pad inside it is drawn at the right size and place for any tray.
 */
export function cellCenter(index: number, n: number): [number, number, number] {
  const row = Math.floor(index / n);
  const col = index % n;
  const mid = (n - 1) / 2;
  return [(col - mid) * PITCH, REST_Y, (row - mid) * PITCH];
}

/** The tray size the scene is drawing right now, so effects outside the cube layer can find a cube without a prop. */
let activeTraySize = BASE_SIZE;
export function setActiveTraySize(n: number): void {
  activeTraySize = Math.max(1, Math.round(n));
}
export function getActiveTraySize(): number {
  return activeTraySize;
}

/**
 * Where a cube is in tray space (the frame is always about 5.5 across): used by spell effects that live outside
 * the cube layer. For a 5 x 5 tray this is exactly the old layout.
 */
export function tilePos(index: number, n: number = activeTraySize): [number, number, number] {
  const k = cellScale(n);
  const [x, , z] = cellCenter(index, n);
  return [x * k, REST_Y, z * k];
}

export type PathTone = "prefix" | "valid" | "oracle" | "bad";

export const TONE_COLOR: Record<PathTone, Color> = {
  prefix: new Color("#ffb22e"),
  valid: new Color("#22d68a"),
  oracle: new Color("#38d8ff"),
  bad: new Color("#ff5a5f"),
};

export const damp = (
  current: number,
  target: number,
  lambda: number,
  dt: number
): number => current + (target - current) * (1 - Math.exp(-lambda * dt));

/** Deterministic per-cube pseudo random in [0,1) */
export function hash01(i: number, salt = 0): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export { FOV, TRAY_HALF, fitCamera, trayHalfWidthPx } from "./trayLayout";

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
