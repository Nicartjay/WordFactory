import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  type MeshStandardMaterial,
  SRGBColorSpace,
} from "three";
import type { PlayerStatusEffectType } from "@wordfactory/shared";

/**
 * Board-wide card effects, drawn ON the tray so everyone can read what a spell is doing to the board:
 *  - an aura of light around the felt, coloured by the spells working on you (debuffs first),
 *  - a row of five gems on the front rail for the "5+ letter" rules, lighting one per cube of the word you trace.
 * Per-cube effects (the vowel seal, frost, ink ...) live on the cubes themselves.
 */

export interface BoardEffect {
  type: PlayerStatusEffectType;
  expiresAt: number;
}

interface AuraTone {
  color: string;
  /** pulses per second */
  speed: number;
  /** 0..1 */
  power: number;
  /** debuffs are drawn first and win the main colour */
  debuff: boolean;
  rainbow?: boolean;
}

const AURA: Partial<Record<PlayerStatusEffectType, AuraTone>> = {
  SILENCED: { color: "#a855f7", speed: 0.9, power: 0.85, debuff: true },
  VOWEL_BAN: { color: "#8b5cf6", speed: 1.1, power: 0.85, debuff: true },
  SHORT_WORD_HEX: { color: "#ef4444", speed: 1.3, power: 0.85, debuff: true },
  HEAVY_TAX: { color: "#d97706", speed: 0.8, power: 0.7, debuff: true },
  WORD_LEECH: { color: "#16a34a", speed: 1.0, power: 0.75, debuff: true },
  SCORE_CAP_10: { color: "#94a3b8", speed: 0.7, power: 0.7, debuff: true },
  HIDE_PREVIEW: { color: "#22d3ee", speed: 1.6, power: 0.6, debuff: true },
  CARD_ROT: { color: "#84cc16", speed: 0.6, power: 0.7, debuff: true },
  DIM_LANTERN: { color: "#64748b", speed: 0.5, power: 0.55, debuff: true },
  ECLIPSE: { color: "#fb923c", speed: 0.6, power: 0.6, debuff: true },
  DOUBLE_SCORE: { color: "#fbbf24", speed: 1.1, power: 0.85, debuff: false },
  MIDAS_NEXT: { color: "#f59e0b", speed: 1.4, power: 0.9, debuff: false },
  TWIN_ECHO: { color: "#fde68a", speed: 1.2, power: 0.8, debuff: false },
  LONGWORD_BONUS: { color: "#fcd34d", speed: 0.9, power: 0.7, debuff: false },
  HYPER_FRENZY: { color: "#ec4899", speed: 2.4, power: 1, debuff: false },
  GAMBLE_RUSH: { color: "#facc15", speed: 2.0, power: 0.85, debuff: false },
  WILD_RAIN: { color: "#ffffff", speed: 0.8, power: 0.85, debuff: false, rainbow: true },
  CHAIN_CATALYST: { color: "#38bdf8", speed: 1.2, power: 0.75, debuff: false },
  QUANTUM_LEAP: { color: "#22d3ee", speed: 1.5, power: 0.75, debuff: false },
  COMBO_ANCHOR: { color: "#34d399", speed: 0.8, power: 0.7, debuff: false },
  ALLOW_TWO_LETTER: { color: "#a3e635", speed: 0.9, power: 0.6, debuff: false },
  SIREN_DECREE: { color: "#fb7185", speed: 1.0, power: 0.8, debuff: false },
  FINAL_BARRIER: { color: "#e2e8f0", speed: 0.8, power: 0.75, debuff: false },
  GRACE_SHIELD: { color: "#cbd5e1", speed: 0.7, power: 0.6, debuff: false },
  // Chaos Relics: the tray glows in the colour of the trick that is being played on it
  LETTERS_REWRITTEN: { color: "#f472b6", speed: 1.6, power: 0.8, debuff: true },
  BOARD_RESIZED: { color: "#38bdf8", speed: 1.9, power: 0.85, debuff: true },
  LETTER_HOP: { color: "#fb923c", speed: 2.2, power: 0.7, debuff: true },
  LETTER_MUTATE: { color: "#a3e635", speed: 2.0, power: 0.7, debuff: true },
  BOARD_TWIRL: { color: "#22d3ee", speed: 1.8, power: 0.7, debuff: true },
  MUSICAL_CHAIRS: { color: "#facc15", speed: 1.7, power: 0.7, debuff: true },
  TIPSY_TRAY: { color: "#fbbf24", speed: 0.9, power: 0.55, debuff: true },
  ROLLING_SEAS: { color: "#60a5fa", speed: 0.8, power: 0.6, debuff: true },
  TRAY_PULSE: { color: "#f87171", speed: 2.4, power: 0.7, debuff: true },
  TRAMPOLINE: { color: "#4ade80", speed: 2.0, power: 0.6, debuff: true },
  MIRROR_Y: { color: "#c4b5fd", speed: 1.0, power: 0.6, debuff: true },
  JELLY_CUBES: { color: "#f0abfc", speed: 1.4, power: 0.55, debuff: true },
  DISCO_CUBES: { color: "#ffffff", speed: 1.2, power: 0.8, debuff: true, rainbow: true },
  CHUBBY_CUBES: { color: "#fcd34d", speed: 1.1, power: 0.55, debuff: true },
  SCREEN_INVERT: { color: "#e2e8f0", speed: 1.0, power: 0.5, debuff: true },
  // second wave (#151-#200)
  TRAY_FLIPFLOP: { color: "#a78bfa", speed: 1.9, power: 0.7, debuff: true },
  ROW_RUMBA: { color: "#fb923c", speed: 2.0, power: 0.7, debuff: true },
  CONGA_LINE: { color: "#fbbf24", speed: 2.0, power: 0.7, debuff: true },
  ROUNDABOUT: { color: "#2dd4bf", speed: 1.7, power: 0.7, debuff: true },
  RIFFLE_HOUR: { color: "#f472b6", speed: 1.8, power: 0.7, debuff: true },
  CUBE_WAVE: { color: "#38bdf8", speed: 1.3, power: 0.55, debuff: true },
  CUBE_SPIN: { color: "#c084fc", speed: 1.5, power: 0.55, debuff: true },
  CUBES_TINY: { color: "#93c5fd", speed: 1.1, power: 0.5, debuff: true },
  CUBES_DUCK: { color: "#94a3b8", speed: 1.0, power: 0.5, debuff: true },
  CUBES_ROCK: { color: "#fcd34d", speed: 1.4, power: 0.55, debuff: true },
  TRAY_LEAN: { color: "#7dd3fc", speed: 0.7, power: 0.5, debuff: true },
  TRAY_RUMBLE: { color: "#f87171", speed: 2.6, power: 0.7, debuff: true },
  SCREEN_HUE: { color: "#ffffff", speed: 1.2, power: 0.7, debuff: true, rainbow: true },
  SCREEN_SEPIA: { color: "#d6a35a", speed: 0.8, power: 0.45, debuff: true },
  SCREEN_NOIR: { color: "#cbd5e1", speed: 0.8, power: 0.45, debuff: true },
  SCREEN_POP: { color: "#f43f5e", speed: 1.6, power: 0.6, debuff: true },
  SCREEN_BLUR: { color: "#bae6fd", speed: 0.9, power: 0.45, debuff: true },
};

const SIDE = 5.5; // INNER of the tray
const FRAME_Y = 0.345;
const FRAME_LEN = SIDE - 0.12;

let edgeGlow: CanvasTexture | null = null;
/** A white glow that hugs the four edges of a square and fades to nothing in the middle (tinted by the material). */
function getEdgeGlow(): CanvasTexture {
  if (edgeGlow) return edgeGlow;
  const S = 256;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  g.globalCompositeOperation = "lighter";
  const band = S * 0.2;
  const sides: Array<[number, number, number, number, number, number, number, number]> = [
    [0, 0, 0, band, 0, 0, S, band],
    [0, S, 0, S - band, 0, S - band, S, band],
    [0, 0, band, 0, 0, 0, band, S],
    [S, 0, S - band, 0, S - band, 0, band, S],
  ];
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of sides) {
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(rx, ry, rw, rh);
  }
  edgeGlow = new CanvasTexture(c);
  edgeGlow.colorSpace = SRGBColorSpace;
  return edgeGlow;
}

const TMP = new Color();

/** A pulsing frame of light inside the brass trim plus a soft glow rising from the felt's edges. */
export function BoardAura({ effects }: { effects: BoardEffect[] }) {
  const glowRef = useRef<Mesh>(null);
  const glowMat = useRef<MeshBasicMaterial>(null);
  const frameMats = useRef<(MeshBasicMaterial | null)[]>([]);
  const frameGroup = useRef<Group>(null);
  const tex = useMemo(() => getEdgeGlow(), []);

  const sorted = useMemo(() => {
    const list = effects.filter((e) => AURA[e.type]);
    list.sort((a, b) => Number(AURA[b.type]!.debuff) - Number(AURA[a.type]!.debuff));
    return list;
  }, [effects]);

  // fade in and out with the effects, so the aura never pops
  const level = useRef(0);

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime;
    const now = Date.now();
    const live = sorted.filter((e) => e.expiresAt > now);
    level.current += ((live.length ? 1 : 0) - level.current) * (1 - Math.exp(-(live.length ? 6 : 4) * dt));
    const on = level.current > 0.01;
    if (frameGroup.current) frameGroup.current.visible = on;
    if (glowRef.current) glowRef.current.visible = on;
    if (!on || live.length === 0) return;

    const main = AURA[live[0].type]!;
    const pulse = 0.5 + 0.5 * Math.sin(t * main.speed * Math.PI * 2);
    // the last second of an effect flickers, so you can see it running out
    const left = (live[0].expiresAt - now) / 1000;
    const fade = left < 1.2 ? 0.4 + 0.6 * Math.abs(Math.sin(t * 14)) : 1;

    const colorOf = (e: BoardEffect, shift = 0) => {
      const tone = AURA[e.type]!;
      if (tone.rainbow) return TMP.setHSL((t * 0.25 + shift) % 1, 0.9, 0.62);
      return TMP.set(tone.color);
    };

    if (glowMat.current) {
      glowMat.current.color.copy(colorOf(live[0]));
      glowMat.current.opacity = level.current * fade * main.power * (0.34 + 0.3 * pulse);
    }
    for (let i = 0; i < 4; i++) {
      const m = frameMats.current[i];
      if (!m) continue;
      const e = live[i % live.length];
      const tone = AURA[e.type]!;
      const p = 0.5 + 0.5 * Math.sin(t * tone.speed * Math.PI * 2 - i * 0.9);
      m.color.copy(colorOf(e, i * 0.12));
      m.opacity = level.current * fade * tone.power * (0.5 + 0.5 * p);
    }
  });

  return (
    <>
      <mesh ref={glowRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.016, 0]} visible={false} raycast={() => null}>
        <planeGeometry args={[SIDE, SIDE]} />
        <meshBasicMaterial
          ref={glowMat}
          map={tex}
          transparent
          opacity={0}
          depthWrite={false}
          blending={AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <group ref={frameGroup} visible={false}>
        {(
          [
            [0, -SIDE / 2 + 0.07, FRAME_LEN, 0.05],
            [0, SIDE / 2 - 0.07, FRAME_LEN, 0.05],
            [-SIDE / 2 + 0.07, 0, 0.05, FRAME_LEN],
            [SIDE / 2 - 0.07, 0, 0.05, FRAME_LEN],
          ] as const
        ).map(([x, z, w, d], i) => (
          <mesh key={i} position={[x, FRAME_Y, z]} raycast={() => null}>
            <boxGeometry args={[w, 0.03, d]} />
            <meshBasicMaterial
              ref={(m) => {
                frameMats.current[i] = m;
              }}
              transparent
              opacity={0}
              depthWrite={false}
              blending={AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>
    </>
  );
}

const GEM_X = [-1, -0.5, 0, 0.5, 1];
const OFF = new Color("#2a1a10");
const HEX_AMBER = new Color("#f59e0b");
const HEX_GREEN = new Color("#22d68a");
const SIREN_GOLD = new Color("#fbbf24");

/**
 * Five gems set into the front rail for the "words must be five letters" rules.
 * The Short-Word Hex shows amber while the word is too short and green once it reaches five; the Siren's Decree shows gold.
 */
export function LengthGems({ effects, pathLength }: { effects: BoardEffect[]; pathLength: number }) {
  const mats = useRef<(MeshStandardMaterial | null)[]>([]);
  const group = useRef<Group>(null);
  const len = useRef(pathLength);
  len.current = pathLength;
  const vis = useRef(0);

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime;
    const now = Date.now();
    const hex = effects.some((e) => e.type === "SHORT_WORD_HEX" && e.expiresAt > now);
    const siren = !hex && effects.some((e) => e.type === "SIREN_DECREE" && e.expiresAt > now);
    vis.current += ((hex || siren ? 1 : 0) - vis.current) * (1 - Math.exp(-8 * dt));
    if (group.current) {
      group.current.visible = vis.current > 0.02;
      group.current.scale.setScalar(0.4 + 0.6 * vis.current);
    }
    if (vis.current <= 0.02) return;
    const n = len.current;
    const done = n >= 5;
    for (let i = 0; i < 5; i++) {
      const m = mats.current[i];
      if (!m) continue;
      const lit = i < n;
      if (!lit) {
        m.color.copy(OFF);
        m.emissive.copy(hex ? HEX_AMBER : SIREN_GOLD);
        m.emissiveIntensity = 0.05 + 0.05 * Math.sin(t * 2 + i);
      } else {
        const col = hex ? (done ? HEX_GREEN : HEX_AMBER) : SIREN_GOLD;
        m.color.copy(col);
        m.emissive.copy(col);
        m.emissiveIntensity = 0.9 + (done ? 0.5 * Math.sin(t * 9 - i * 0.7) : 0);
      }
    }
  });

  return (
    <group ref={group} visible={false} position={[0, 0.372, 3.025]}>
      {GEM_X.map((x, i) => (
        <mesh key={x} position={[x, 0, 0]} scale={[1, 0.62, 1]} raycast={() => null}>
          <sphereGeometry args={[0.066, 16, 12]} />
          <meshStandardMaterial
            ref={(m) => {
              mats.current[i] = m;
            }}
            color="#2a1a10"
            roughness={0.15}
            metalness={0.1}
            emissive="#f59e0b"
            emissiveIntensity={0.05}
          />
        </mesh>
      ))}
    </group>
  );
}

/** Effect list that only changes when an effect is added, removed or renewed. */
export function useBoardEffects(
  effects: readonly { type: PlayerStatusEffectType; expiresAt: number }[] | undefined,
): BoardEffect[] {
  const key = effects?.map((e) => `${e.type}:${e.expiresAt}`).join("|") ?? "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (effects ?? []).map((e) => ({ type: e.type, expiresAt: e.expiresAt })), [key]);
}

/** Frees the shared glow texture when the whole arena goes away. */
export function useDisposeAuraTexture() {
  useEffect(
    () => () => {
      edgeGlow?.dispose();
      edgeGlow = null;
    },
    [],
  );
}
