import type { ActiveStatusEffect } from "@wordfactory/shared";

/**
 * The look of the whole screen while a chaos relic is bending the picture. Each relic adds one CSS filter
 * function, and the ones that are active together are joined into a single filter. Returns undefined when
 * nothing is active, so a calm screen carries no filter at all (a filter would trap fixed children).
 */
const LOOKS: ReadonlyArray<readonly [ActiveStatusEffect["type"], string]> = [
  ["SCREEN_INVERT", "invert(1) hue-rotate(180deg)"],
  ["SCREEN_NOIR", "grayscale(1) contrast(1.2)"],
  ["SCREEN_SEPIA", "sepia(0.95) contrast(1.05)"],
  ["SCREEN_POP", "saturate(2.4) contrast(1.15)"],
  ["SCREEN_HUE", "hue-rotate(var(--awf-hue))"],
  ["SCREEN_BLUR", "blur(2.2px)"],
];

export function screenFilterFor(effects: readonly ActiveStatusEffect[], now: number): string | undefined {
  const parts: string[] = [];
  for (const [type, css] of LOOKS) {
    if (effects.some((e) => e.type === type && e.expiresAt > now)) parts.push(css);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/** True while Rainbow Roll is on: the arena also gets the class that spins the hue. */
export function hasHueRoll(effects: readonly ActiveStatusEffect[], now: number): boolean {
  return effects.some((e) => e.type === "SCREEN_HUE" && e.expiresAt > now);
}
