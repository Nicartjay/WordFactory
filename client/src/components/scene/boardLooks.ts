import type { PlayerStatusEffectType } from "@wordfactory/shared";
import type { TrayFx } from "./FactoryTray";
import type { CubeFx } from "./LetterCube";

/** What a set of active spell effects does to the tray, the cubes and the light, read the same way everywhere. */
export interface BoardLooks {
  flip180: boolean;
  mirrorX: boolean;
  gyroSpin: boolean;
  carousel90: boolean;
  /** Epoch ms until which Zero Gravity lifts the cubes (0 when it is off). */
  zeroGravityUntil: number;
  zeroGravity: boolean;
  fogActive: boolean;
  /** Epoch ms until which an Eclipse is passing over the tray (0 when there is none). */
  eclipseUntil: number;
  bloodMoon: boolean;
  /** Epoch ms until which No Vowel Start keeps the vowels sealed (0 when it is off). */
  sealVowelsUntil: number;
  trayFx: TrayFx;
  cubeFx: CubeFx;
}

export function boardLooks(
  effects: readonly { type: PlayerStatusEffectType; expiresAt: number }[] | undefined,
  now: number
): BoardLooks {
  const live = (type: PlayerStatusEffectType) => Boolean(effects?.some((e) => e.type === type && e.expiresAt > now));
  const until = (type: PlayerStatusEffectType) => effects?.find((e) => e.type === type && e.expiresAt > now)?.expiresAt ?? 0;
  const zeroGravityUntil = until("ZERO_GRAVITY");

  return {
    flip180: live("FLIP_180"),
    mirrorX: live("MIRROR_X"),
    gyroSpin: live("GYRO_SPIN"),
    carousel90: live("CAROUSEL_90"),
    zeroGravityUntil,
    zeroGravity: zeroGravityUntil > now,
    fogActive: live("FOG_SCREEN"),
    eclipseUntil: until("ECLIPSE"),
    bloodMoon: live("BLOOD_MOON"),
    sealVowelsUntil: until("VOWEL_BAN"),
    trayFx: {
      tipsy: live("TIPSY_TRAY"),
      seas: live("ROLLING_SEAS"),
      pulse: live("TRAY_PULSE"),
      trampoline: live("TRAMPOLINE"),
      mirrorY: live("MIRROR_Y"),
      lean: live("TRAY_LEAN"),
      rumble: live("TRAY_RUMBLE"),
    },
    cubeFx: live("JELLY_CUBES")
      ? "JELLY"
      : live("DISCO_CUBES")
      ? "DISCO"
      : live("CHUBBY_CUBES")
      ? "CHUBBY"
      : live("CUBES_TINY")
      ? "TINY"
      : live("CUBE_WAVE")
      ? "WAVE"
      : live("CUBE_SPIN")
      ? "SPIN"
      : live("CUBES_DUCK")
      ? "DUCK"
      : live("CUBES_ROCK")
      ? "ROCK"
      : null,
  };
}
