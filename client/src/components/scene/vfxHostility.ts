import type { VfxBurst } from "../../store/gameStore";

/**
 * How a spell burst should read to the person watching it.
 *
 *  - "hostile":  it is an attack and it hits me. Full flash, bolts, jolt.
 *  - "echo":     I cast an attack at somebody else, so my tray only shows a softer projection of it.
 *  - "selfcast": the caster is the only target (a self-buff). It must never look like an attack,
 *                so harsh effects are swapped for a gentle charge-up and nothing flashes or shakes.
 *
 * A spell is an attack ("hostile") when at least one of its targets is not the caster.
 * The game store fills `isHostile` on every burst from the `game:event`:
 *   isHostile = event.targetIds.some((id) => id !== event.actorId)
 * A burst without the field (older callers) keeps the old behaviour and counts as an attack.
 */
export type HostileAwareBurst = VfxBurst & { isHostile?: boolean };
export type BurstTone = "hostile" | "echo" | "selfcast";

export function burstTone(burst: VfxBurst): BurstTone {
  if ((burst as HostileAwareBurst).isHostile === false) return "selfcast";
  return burst.isOutgoing ? "echo" : "hostile";
}

/** Effects whose look is an attack: a self-cast of these is replaced by the gentle charge-up. */
export const HARSH_VFX = new Set<string>(["LIGHTNING", "METEOR", "EXPLOSION", "GLITCH", "QUAKE"]);

/**
 * True when a burst should jolt the tray (quake rumble, meteor impact): only an attack that hits me,
 * never a self-cast and never my own outgoing echo.
 */
export function isJoltBurst(burst: VfxBurst): boolean {
  return (burst.vfxType === "QUAKE" || burst.vfxType === "METEOR") && burstTone(burst) === "hostile";
}
