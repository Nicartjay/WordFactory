// Camera framing maths with no three.js import, so HUD code can use it without loading the 3D engine.

export const FOV = 30;
export const TRAY_HALF = 3.35;

/**
 * Camera framing shared by the 3D rig and the HUD, so the HUD can know how much
 * screen the tray takes up (the card flight uses it to stay beside the board).
 */
export function fitCamera(aspect: number): { elev: number; dist: number; tanH: number } {
  const elev =
    ((aspect >= 1.75
      ? 78
      : aspect >= 1.15
      ? 72
      : 58 + Math.max(0, Math.min(1, (aspect - 0.5) / 0.65)) * 14) *
      Math.PI) /
    180;
  const tanV = Math.tan((FOV * Math.PI) / 360);
  const tanH = tanV * aspect;
  const halfW = TRAY_HALF + 0.32;
  const halfH = TRAY_HALF * Math.sin(elev) + 1.05 * Math.cos(elev) + 0.45;
  const dist = Math.max(halfW / tanH, halfH / tanV) * 1.03 + 0.6;
  return { elev, dist, tanH };
}

/** Half the tray's on-screen width in CSS px for a canvas of this size (slightly generous). */
export function trayHalfWidthPx(canvasW: number, canvasH: number): number {
  const { dist, tanH } = fitCamera(canvasW / Math.max(1, canvasH));
  return (canvasW / 2) * ((TRAY_HALF + 0.15) / (dist * tanH)) * 1.04;
}
