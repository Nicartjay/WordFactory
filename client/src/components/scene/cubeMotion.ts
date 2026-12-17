import { MAX_EXIT_SECONDS } from "@wordfactory/shared";

/**
 * The cube choreography itself (flights, belts, orbits, entrances, exits) lives in the shared package, so the arena,
 * the spellbook film and the tests all play the same maths. This file keeps only what needs a browser.
 */

/** True when the player asked their system for less motion: cubes then just appear on their squares. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** The whole leaving crowd is gone after this many seconds (the slowest cube's delay plus its flight). */
export const EXIT_ALL_S = MAX_EXIT_SECONDS;
