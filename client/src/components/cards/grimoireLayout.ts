/**
 * Where the closed grimoire lies on the desk. The book and the page-storm transition both use this,
 * so the storm can land its leather cover exactly on top of the real one.
 */
export const GRIMOIRE_TOP = 54;
export const GRIMOIRE_BOTTOM = 78; // room under the book for the name sticker and the hint

export interface GrimoireBox {
  single: boolean;
  pw: number;
  ph: number;
  /** centre of the closed cover, in viewport px */
  cx: number;
  cy: number;
}

export function grimoireBox(w: number, h: number): GrimoireBox {
  const single = w < 760 || w / h < 0.9;
  const availH = Math.max(220, h - GRIMOIRE_TOP - GRIMOIRE_BOTTOM - 12);
  const availW = w - (single ? 24 + 22 : 120);
  const pw = single ? Math.min(availW, 520) : Math.min(availW / 2, availH / 1.3, 560);
  const ph = single ? Math.min(availH, pw * 1.55) : Math.min(availH, pw * 1.3);
  return { single, pw, ph, cx: w / 2, cy: GRIMOIRE_TOP + (h - GRIMOIRE_TOP - GRIMOIRE_BOTTOM) / 2 };
}
