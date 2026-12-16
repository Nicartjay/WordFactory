import { Color } from "three";

export const PITCH = 1.0;
export const CUBE = 0.86;
export const CUBE_HALF = CUBE / 2;
/** Resting height of the chunky 1:1:1 cube center above the tray felt */
export const REST_Y = CUBE_HALF + 0.02;
export const TOP_Y = REST_Y + CUBE_HALF;
/** Height of the path beam: just above a lit (lifted) cube's top face */
export const TOP_Y_BEAM = TOP_Y + 0.26;

export function tilePos(index: number): [number, number, number] {
  const row = Math.floor(index / 5);
  const col = index % 5;
  return [(col - 2) * PITCH, REST_Y, (row - 2) * PITCH];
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
