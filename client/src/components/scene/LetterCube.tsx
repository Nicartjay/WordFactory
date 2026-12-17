import { useFrame } from "@react-three/fiber";
import { memo, useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  FACTORY_DICE_5X5,
  VOWELS,
  newPose,
  planArrival,
  planExit,
  planFlight,
  runPlan,
  type BoardTile,
  type MotionPlan,
} from "@wordfactory/shared";
import {
  getDecoyFaceTexture,
  getDisabledFaceTexture,
  getFaceTexture,
  getGlitchFaceTexture,
  getInkTexture,
  getSideFaceTexture,
  getStaticFaceTexture,
  getVolatileFaceTexture,
} from "./cubeTextures";
import { getEngraveBump, getGlazeGrain } from "./materialTextures";
import { prefersReducedMotion } from "./cubeMotion";
import { clearTrack, feelFront, getFront, publishTrack } from "./cubeTrack";
import { soundEngine } from "../../audio/soundEngine";
import {
  CUBE,
  CUBE_HALF,
  PITCH,
  REST_Y,
  TONE_COLOR,
  cellCenter,
  cellScale,
  damp,
  easeOutCubic,
  hash01,
  type PathTone,
} from "./constants";

/** Cube-wide chaos looks (Jelly Cubes, Disco Fever, Chubby Cubes) that a relic puts on every cube at once. */
export type CubeFx = "JELLY" | "DISCO" | "CHUBBY" | "WAVE" | "SPIN" | "TINY" | "DUCK" | "ROCK" | null;

// Full chunky 1:1:1 beveled 3D die geometry (shared across all 25 dice)
const boxGeo = new RoundedBoxGeometry(CUBE, CUBE, CUBE, 4, 0.12);
const shellGeo = new RoundedBoxGeometry(
  CUBE * 1.12,
  CUBE * 1.12,
  CUBE * 1.12,
  3,
  0.14
);

const SHAKE_MS = 1150;
const SKY_DROP_S = 0.78;
const EXPLODE_S = 0.85;
const SHARD_COUNT = 8;
const SIDE_FACE_INDICES = [0, 1, 3, 4, 5] as const; // +X, -X, -Y, +Z, -Z
const GLITCH_ALPHABET = "ABCDEFGHJKLMNPQRSTVWXYZ";

const BLACK = new Color("#000000");
const WHITE = new Color("#ffffff");
const DISABLED_TINT = new Color("#475569");
const ZEROG_GLOW = new Color("#6366f1");
const GLITCH_CYAN = new Color("#22d3ee");
const GLITCH_MAGENTA = new Color("#f43f5e");
const DISABLED_CRIMSON = new Color("#dc2626");
const SEAL_VIOLET = new Color("#8b5cf6");
const SEAL_TINT = new Color("#7c6aa6");
const VOLATILE_EMBER = new Color("#f97316");
const PHANTOM_GLOW = new Color("#8b6cf0");
const PHANTOM_MIST = new Color("#c4b5fd");
const ROLL_AXIS = new Vector3();
const ROLL_Q = new Quaternion();
const GLOW_COLORS = new Map<string, Color>();
/** The flash colour of a spell's motion, parsed once. */
function glowColorOf(css: string): Color {
  let c = GLOW_COLORS.get(css);
  if (!c) {
    c = new Color(css);
    GLOW_COLORS.set(css, c);
  }
  return c;
}

const SHARD_DIRS = Array.from({ length: SHARD_COUNT }, (_, i) => {
  const angle = (i / SHARD_COUNT) * Math.PI * 2 + 0.35;
  const speed = 1.65 + (i % 3) * 0.65;
  return {
    vx: Math.cos(angle) * speed,
    vy: 3.1 + (i % 2) * 1.35,
    vz: Math.sin(angle) * speed,
    rx: 6 + i * 1.5,
    ry: 5 + i * 1.1,
  };
});

/**
 * Picks 5 realistic adjacent letters for the 5 non-top faces (+X, -X, -Y, +Z, -Z)
 * of a physical 6-sided Word Factory die, derived from FACTORY_DICE_5X5 so every
 * side of the cube shows authentic carved letters during tumbles, sky-drops & Zero Gravity.
 */
function pickSideLetters(
  tileIdx: number,
  topLetter: string,
  shuffleSeq: number
): [string, string, string, string, string] {
  const dieIdx = (tileIdx * 7 + shuffleSeq * 11) % FACTORY_DICE_5X5.length;
  const die = FACTORY_DICE_5X5[dieIdx];
  const pool = [...die];
  const topPos = pool.indexOf(topLetter);
  if (topPos !== -1) {
    pool.splice(topPos, 1);
  } else {
    pool.pop();
  }

  const rot = Math.floor(hash01(tileIdx + shuffleSeq * 13, 31) * pool.length);
  const out: string[] = [];
  const counts = new Map<string, number>();

  for (let s = 0; s < 5; s++) {
    let ch = pool[(s + rot) % pool.length] ?? "E";
    const seen = counts.get(ch) ?? 0;
    if (seen >= 1 || ch === topLetter) {
      const altDie =
        FACTORY_DICE_5X5[(dieIdx + s * 4 + 3) % FACTORY_DICE_5X5.length];
      for (let k = 0; k < altDie.length; k++) {
        const cand = altDie[(k + s + tileIdx) % altDie.length];
        if (cand !== topLetter && (counts.get(cand) ?? 0) === 0) {
          ch = cand;
          break;
        }
      }
    }
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
    out.push(ch);
  }

  return out as [string, string, string, string, string];
}

interface LetterCubeProps {
  tile: BoardTile;
  /** Side length of the tray (5 for a classic board, 2 to 10 while a chaos relic has resized it). */
  size: number;
  /**
   * Set when the tray was just resized: the size it had before (0 for no resize) and the square this cube stood on
   * in that tray (-1 for a cube that did not exist). Survivors slide to their square while they swell or shrink;
   * new cubes come in over the rim from the nearest side and grow.
   */
  fromSize: number;
  fromIndex: number;
  /** A cube that no longer fits the resized tray: it bounces out over the rim and shrinks away. Not playable. */
  leaving?: boolean;
  cubeFx: CubeFx;
  litIndex: number; // 0-based order in path or -1
  tone: PathTone;
  shuffleSeq: number;
  rattling: boolean;
  zeroGravityUntil: number;
  /** While the No Vowel Start curse is on me (epoch ms), every vowel cube is warded shut. */
  sealVowelsUntil: number;
  onPointerStartCube: (index: number) => void;
  onPointerEnterCube: (index: number) => void;
}

function LetterCubeImpl({
  tile,
  size,
  fromSize,
  fromIndex,
  leaving = false,
  cubeFx,
  litIndex,
  tone,
  shuffleSeq,
  rattling,
  zeroGravityUntil,
  sealVowelsUntil,
  onPointerStartCube,
  onPointerEnterCube,
}: LetterCubeProps) {
  const group = useRef<Group>(null);
  const pickRef = useRef<Mesh>(null);
  const mat = useRef<MeshPhysicalMaterial>(null);
  const iceMat = useRef<MeshStandardMaterial>(null);
  const inkRef = useRef<Mesh>(null);
  const volatileRingRef = useRef<Mesh>(null);
  const craterGroupRef = useRef<Group>(null);
  const craterRingRef = useRef<Mesh>(null);
  const craterFillMatRef = useRef<MeshBasicMaterial>(null);
  const explosionGroupRef = useRef<Group>(null);
  const shardRefs = useRef<(Mesh | null)[]>([]);
  const blastRingRef = useRef<Mesh>(null);
  const blastRingMatRef = useRef<MeshBasicMaterial>(null);
  const landRingRef = useRef<Mesh>(null);
  const landRingMatRef = useRef<MeshBasicMaterial>(null);
  const sealGroupRef = useRef<Group>(null);
  const sealMatRef = useRef<MeshBasicMaterial>(null);
  const phantomShellRef = useRef<Mesh>(null);
  const phantomShellMatRef = useRef<MeshBasicMaterial>(null);
  const phantomEchoRef = useRef<Mesh>(null);
  const phantomEchoMatRef = useRef<MeshBasicMaterial>(null);

  const idx = tile.index;
  const isVowel = (VOWELS as readonly string[]).includes(tile.letter);
  const [bx, , bz] = cellCenter(idx, size);
  /** Tray space is the cube layer's units times this: what the spell effects outside the cube layer use. */
  const trayK = cellScale(size);
  const skyDropSeq = tile.skyDropSeq ?? 0;

  const liveStatus =
    tile.status && tile.status.expiresAt > Date.now() ? tile.status : null;
  const statusType = liveStatus?.type ?? null;
  const statusExpiresAt = liveStatus?.expiresAt ?? 0;

  const frozen = statusType === "FROZEN";
  const stone = statusType === "PETRIFIED";
  const inked = statusType === "INKED";
  const jitter = statusType === "STATIC";
  const glitched = statusType === "GLITCHED";
  const decoy = statusType === "DECOY";
  const disabled = statusType === "DISABLED";
  const volatile = statusType === "VOLATILE" || tile.special === "EMBER";
  const blasted = statusType === "BLASTED";

  const shownLetter =
    statusType === "DECOY" && liveStatus?.decoyLetter
      ? liveStatus.decoyLetter
      : tile.letter;

  const st = useRef({
    scale: 1,
    shakeStart: -1,
    seenSeq: shuffleSeq,
    seenSkyDrop: skyDropSeq,
    skyDropStart: -1,
    landPlayed: false,
    chub: 0,
    wasBlasted: blasted,
    explodeStart: -1,
    lit: -1,
    pop: 0,
    zgMix: 0,
    zgSteadiness: 1,
    disabledDrop: 0,
    seal: 0,
    sealStart: -1,
    lastGlitchBucket: -1,
    lastStaticBucket: -1,
    // spell motion: the choreography of a spell (a flight, a belt ride, an entrance, an exit ...) and the phantom fade
    seenFlight: tile.flightSeq ?? 0,
    plan: null as MotionPlan | null,
    planKind: "" as "" | "flight" | "arrival" | "exit",
    planStart: -1,
    planFresh: false,
    motionLanded: false,
    tracked: false,
    /** The face this cube showed before an in-place change, kept on screen until the spell's animation swaps it. */
    hold: null as { letter: string; special: BoardTile["special"] } | null,
    shownLetter: tile.letter,
    shownSpecial: tile.special,
    phantom: 0,
    pose: newPose(),
  });

  // one-time set-up: a cube that mounts because the tray was resized (or because it is leaving) starts its motion at once
  const motionInit = useRef(false);
  if (!motionInit.current) {
    motionInit.current = true;
    if (!prefersReducedMotion()) {
      const seq = tile.flightSeq ?? 0;
      if (leaving) {
        st.current.plan = planExit({ flavor: tile.flightOp, idx, size, seq });
        st.current.planKind = "exit";
        st.current.planStart = -2;
      } else if (fromSize > 0) {
        st.current.plan = planArrival({ flavor: tile.flightOp, idx, size, seq, fromSize, fromIndex });
        st.current.planKind = "arrival";
        st.current.planFresh = fromIndex < 0;
        st.current.planStart = -2;
      }
    }
  }

  if (st.current.seenSeq !== shuffleSeq) {
    st.current.seenSeq = shuffleSeq;
    st.current.shakeStart = -2;
  }
  // a spell moved or changed this cube: it plays that spell's own choreography (a flight over the tray, a ride on a belt,
  // an orbit, a hop on the spot ...). That replaces the in-place tumble and the sky drop for this cube.
  const flightSeq = tile.flightSeq ?? 0;
  let choreographed = false;
  if (st.current.seenFlight !== flightSeq) {
    st.current.seenFlight = flightSeq;
    if (flightSeq > 0 && !prefersReducedMotion()) {
      // a cube a board trick left where it was stands still, and one it moved flies: neither tumbles in place
      st.current.shakeStart = -1;
      const flavor = tile.flightOp ?? (tile.flightFrom !== undefined ? "SCRAMBLE" : undefined);
      if (!leaving && flavor !== undefined) {
        const plan = planFlight({ flavor, idx, from: tile.flightFrom ?? idx, size, seq: flightSeq, vowel: isVowel });
        if (plan) {
          st.current.plan = plan;
          st.current.planKind = "flight";
          st.current.planStart = -2;
          st.current.motionLanded = false;
          choreographed = true;
          // a cube whose letter changes on the spot keeps showing its old face until the animation swaps it
          const changed = st.current.shownLetter !== shownLetter || st.current.shownSpecial !== tile.special;
          st.current.hold = plan.swapAt >= 0 && changed ? { letter: st.current.shownLetter, special: st.current.shownSpecial } : null;
        }
      }
    }
  }
  st.current.shownLetter = shownLetter;
  st.current.shownSpecial = tile.special;
  if (st.current.seenSkyDrop !== skyDropSeq) {
    st.current.seenSkyDrop = skyDropSeq;
    if (!choreographed) {
      st.current.skyDropStart = -2;
      st.current.landPlayed = false;
    }
  }
  if (!st.current.wasBlasted && blasted) {
    st.current.explodeStart = -2;
  }
  st.current.wasBlasted = blasted;
  st.current.lit = litIndex;

  const baseTex = useMemo(() => {
    if (disabled) return getDisabledFaceTexture(shownLetter);
    if (decoy) return getDecoyFaceTexture(shownLetter, tile.special);
    if (volatile) return getVolatileFaceTexture(shownLetter, tile.special);
    return getFaceTexture(shownLetter, tile.special);
  }, [shownLetter, tile.special, disabled, volatile, decoy]);

  const engraveTex = useMemo(
    () => getEngraveBump(shownLetter === "?" ? "?" : shownLetter),
    [shownLetter]
  );

  const sideLetters = useMemo(
    () => pickSideLetters(idx, shownLetter, shuffleSeq + skyDropSeq),
    [idx, shownLetter, shuffleSeq, skyDropSeq]
  );
  const sideMats = useMemo(
    () =>
      sideLetters.map(
        (letter) =>
          new MeshPhysicalMaterial({
            map: getSideFaceTexture(letter, tile.special),
            bumpMap: getGlazeGrain(),
            bumpScale: 0.55,
            roughness: 0.46,
            metalness: 0.02,
            clearcoat: 0.45,
            clearcoatRoughness: 0.28,
            envMapIntensity: 0.9,
          })
      ),
    [sideLetters, tile.special]
  );
  useEffect(
    () => () => {
      for (const sm of sideMats) sm.dispose();
    },
    [sideMats]
  );

  // Ensure material map resets cleanly whenever status/letter changes
  useEffect(() => {
    if (mat.current && !glitched && !jitter && !st.current.hold) {
      mat.current.map = baseTex;
      mat.current.needsUpdate = true;
    }
  }, [baseTex, glitched, jitter]);

  // Phantom Letters: the cube turns see-through and ghostly. Opacity is animated per frame in useFrame.
  useEffect(() => {
    const mats = [...sideMats, ...(mat.current ? [mat.current] : [])];
    const set = (on: boolean) => {
      for (const m of mats) {
        m.opacity = 1;
        if (m.transparent !== on) {
          m.transparent = on;
          m.needsUpdate = true;
        }
      }
    };
    set(decoy);
    return () => set(false);
  }, [decoy, sideMats]);

  const inkTex = useMemo(() => getInkTexture(), []);
  // a cube that unmounts mid-motion must not leave its track behind
  useEffect(() => () => clearTrack(idx), [idx]);
  const litColor = useMemo(() => TONE_COLOR[tone], [tone]);

  useFrame((state, dtRaw) => {
    const g = group.current;
    if (!g) return;
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime;
    const s = st.current;

    if (s.shakeStart === -2) s.shakeStart = t + hash01(idx, 1) * 0.28;
    if (s.skyDropStart === -2) s.skyDropStart = t;
    if (s.explodeStart === -2) s.explodeStart = t;
    if (s.planStart === -2) s.planStart = t + (s.plan?.delay ?? 0);

    // ── Local 3D cube shatter explosion burst ──
    if (explosionGroupRef.current) {
      if (s.explodeStart >= 0) {
        const age = t - s.explodeStart;
        if (age >= EXPLODE_S) {
          s.explodeStart = -1;
          explosionGroupRef.current.visible = false;
        } else {
          const p = age / EXPLODE_S;
          const inv = 1 - p;
          explosionGroupRef.current.visible = true;
          for (let i = 0; i < SHARD_COUNT; i++) {
            const shard = shardRefs.current[i];
            if (!shard) continue;
            const d = SHARD_DIRS[i];
            shard.position.set(
              d.vx * age,
              Math.max(0.08, REST_Y + d.vy * age - 6.8 * age * age),
              d.vz * age
            );
            shard.rotation.set(d.rx * age, d.ry * age, i);
            shard.scale.setScalar(Math.max(0.001, inv * 0.24));
          }
          if (blastRingRef.current && blastRingMatRef.current) {
            blastRingRef.current.scale.setScalar(0.35 + p * 1.45);
            blastRingMatRef.current.opacity = inv * 0.92;
          }
        }
      } else {
        explosionGroupRef.current.visible = false;
      }
    }

    // ── Blasted empty 5-second smoking crater indicator ──
    if (craterGroupRef.current) {
      craterGroupRef.current.visible = blasted;
      if (blasted) {
        const remaining = Math.max(0, statusExpiresAt - Date.now());
        const progress = Math.min(1, 1 - remaining / 5000);
        if (craterRingRef.current) {
          craterRingRef.current.rotation.z = t * 1.6 + idx;
          const pulse = 0.85 + Math.sin(t * 7 + idx) * 0.08;
          craterRingRef.current.scale.setScalar(pulse);
        }
        if (craterFillMatRef.current) {
          // Brightens from ember orange to bright gold-cyan right before sky-drop!
          craterFillMatRef.current.color.set(
            progress > 0.78 ? "#38bdf8" : "#f97316"
          );
          craterFillMatRef.current.opacity = 0.35 + progress * 0.55;
        }
      }
    }

    // Hide physical cube while socket is a blasted crater, and once a leaving cube has bounced out of the tray
    g.visible = !blasted && !(leaving && !s.plan);
    if (blasted || !g.visible) return;

    // ── Multi-bounce full 3D cube tumble & continuous lid rattle ──
    let y = REST_Y;
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let ox = 0;
    let oz = 0;
    let sx = 1;
    let sy = 1;
    let sz = 1;

    if (s.shakeStart >= 0) {
      const u = (t - s.shakeStart) / (SHAKE_MS / 1000);
      if (u >= 1) {
        s.shakeStart = -1;
      } else if (u >= 0) {
        const e = easeOutCubic(u);
        const bounce =
          Math.abs(Math.sin(u * Math.PI * (2 + hash01(idx, 2) * 1.5))) *
          (1 - u) *
          (0.75 + hash01(idx, 3) * 0.7);
        y += bounce;
        const k = 1 - e;
        rx =
          Math.PI *
          2 *
          Math.round(1 + hash01(idx, 4) * 2) *
          k *
          (hash01(idx, 5) > 0.5 ? 1 : -1);
        ry = Math.PI * 2 * Math.round(hash01(idx, 6) * 2) * k;
        rz =
          Math.PI *
          2 *
          Math.round(1 + hash01(idx, 7) * 2) *
          k *
          (hash01(idx, 8) > 0.5 ? 1 : -1);
        ox = Math.sin(u * 17 + idx) * 0.07 * k;
        oz = Math.cos(u * 15 + idx * 1.7) * 0.07 * k;
      }
    }

    // ── Falling from the sky refill animation (after 5s BLASTED crater!) ──
    if (s.skyDropStart >= 0) {
      const u = (t - s.skyDropStart) / SKY_DROP_S;
      if (u >= 1) {
        s.skyDropStart = -1;
        if (landRingRef.current) landRingRef.current.visible = false;
      } else if (u < 0.62) {
        // Accelerating free-fall from high sky with 6-sided midair spin!
        const p = u / 0.62;
        y = REST_Y + 9.4 * (1 - p * p);
        const rem = 1 - p;
        rx += Math.PI * 2 * rem * (idx % 2 === 0 ? 1 : -1);
        rz += Math.PI * 1.5 * rem * (idx % 3 === 0 ? -1 : 1);
        ry += Math.PI * 2 * rem;
        if (landRingRef.current) landRingRef.current.visible = false;
      } else {
        // Tactile slam bounce + squash-and-stretch + landing impact dust ring!
        if (!s.landPlayed) {
          s.landPlayed = true;
          // a 10x10 tray lands a hundred cubes at once: only some of them make a sound
          if (size <= 5 || idx % Math.ceil((size * size) / 12) === 0) soundEngine.playCubeLand();
        }
        const b = (u - 0.62) / 0.38;
        const rebound = Math.abs(Math.sin(b * Math.PI * 2)) * (1 - b) * 0.44;
        y = REST_Y + rebound;
        const squash = b < 0.25 ? 1 - Math.sin((b / 0.25) * Math.PI) * 0.16 : 1;
        sy = squash;
        sx = 1 + (1 - squash) * 0.55;
        sz = sx;
        if (landRingRef.current && landRingMatRef.current) {
          landRingRef.current.visible = true;
          landRingRef.current.scale.setScalar(0.45 + b * 1.15);
          landRingMatRef.current.opacity = (1 - b) * 0.85;
        }
      }
    } else if (landRingRef.current) {
      landRingRef.current.visible = false;
    }

    // ── Spell choreography: a flight, a belt ride, an orbit, an entrance, an exit or a hop on the spot, whatever the
    //    spell is named for. Before its turn (the stagger) the cube waits on the square it came from, so the old tray is
    //    seen exactly as it was. ──
    const pose = s.pose;
    let moving = false;
    let landedNow = false;
    let glow = 0;
    if (s.plan && s.planStart !== -1) {
      runPlan(s.plan, t - s.planStart, pose);
      if (pose.done) {
        const exited = s.planKind === "exit";
        s.plan = null;
        s.planStart = -1;
        s.planKind = "";
        if (s.hold) {
          s.hold = null;
          if (mat.current) {
            mat.current.map = baseTex;
            mat.current.needsUpdate = true;
          }
        }
        if (exited) {
          g.visible = false;
          return;
        }
      } else if (pose.hidden) {
        g.visible = false;
        return;
      } else {
        moving = true;
        if (s.hold && mat.current) {
          if (pose.swapped) {
            s.hold = null;
            mat.current.map = baseTex;
            mat.current.needsUpdate = true;
          } else {
            const heldTex = getFaceTexture(s.hold.letter, s.hold.special);
            if (mat.current.map !== heldTex) {
              mat.current.map = heldTex;
              mat.current.needsUpdate = true;
            }
          }
        }
        if (pose.touchdown && !s.motionLanded) {
          s.motionLanded = true;
          landedNow = true;
          const sounds = s.planKind !== "arrival" || s.planFresh;
          if (sounds && (size <= 5 || idx % Math.ceil((size * size) / 12) === 0)) soundEngine.playCubeLand();
        }
      }
    }
    if (moving) {
      y += pose.y;
      ox += pose.ox;
      oz += pose.oz;
      rx += pose.rx;
      ry += pose.ry;
      rz += pose.rz;
      sx *= pose.sx;
      sy *= pose.sy;
      sz *= pose.sz;
      glow = pose.glow;
    }

    // ── Phantom Letters: the cube floats a hand above the tray, drifts in a slow ring, sways and fades in and out ──
    s.phantom = damp(s.phantom, decoy ? 1 : 0, decoy ? 3 : 6, dt);
    const ph = s.phantom;
    if (ph > 0.002) {
      const calm = prefersReducedMotion() ? 0 : 1;
      y += ph * (0.16 + Math.sin(t * 1.6 + idx * 1.3) * 0.08 * calm);
      ox += ph * Math.sin(t * 0.85 + idx * 2.3) * 0.075 * calm;
      oz += ph * Math.cos(t * 0.72 + idx * 1.7) * 0.075 * calm;
      ry += ph * Math.sin(t * 0.7 + idx) * 0.3 * calm;
      rz += ph * Math.sin(t * 1.1 + idx * 1.9) * 0.07 * calm;
      rx += ph * Math.cos(t * 0.9 + idx * 0.8) * 0.06 * calm;
      // now and then it phases almost out of sight, then comes back
      const cycle = (t * 0.42 + idx * 0.37) % 1;
      const phaseOut = cycle > 0.8 ? Math.sin(((cycle - 0.8) / 0.2) * Math.PI) : 0;
      const opacity = 0.78 + Math.sin(t * 2.3 + idx * 1.7) * 0.1 - phaseOut * 0.5;
      const mix = 1 - ph * (1 - opacity);
      if (mat.current) mat.current.opacity = mix;
      for (const sm of sideMats) sm.opacity = mix;
      if (phantomShellRef.current && phantomShellMatRef.current) {
        phantomShellRef.current.visible = true;
        phantomShellRef.current.scale.setScalar(1 + Math.sin(t * 2.1 + idx) * 0.035 + phaseOut * 0.08);
        phantomShellMatRef.current.opacity = ph * (0.13 + Math.sin(t * 3 + idx * 2) * 0.05 + phaseOut * 0.1);
      }
      if (phantomEchoRef.current && phantomEchoMatRef.current) {
        // a pale afterimage that trails a little behind the cube and drifts the other way
        phantomEchoRef.current.visible = true;
        phantomEchoRef.current.position.set(Math.sin(t * 1.3 + idx) * 0.12, 0.1 + Math.sin(t * 1.9 + idx * 2) * 0.07, Math.cos(t * 1.1 + idx * 1.4) * 0.12);
        phantomEchoRef.current.rotation.y = Math.sin(t * 0.8 + idx) * 0.4;
        phantomEchoMatRef.current.opacity = ph * (0.15 + phaseOut * 0.25);
      }
    } else {
      if (phantomShellRef.current) phantomShellRef.current.visible = false;
      if (phantomEchoRef.current) phantomEchoRef.current.visible = false;
    }

    if (rattling) {
      const f = 26 + hash01(idx, 9) * 10;
      y += Math.abs(Math.sin(t * f + idx)) * 0.2;
      rx += Math.sin(t * f * 0.8 + idx) * 0.28;
      rz += Math.cos(t * f * 0.9 + idx * 2) * 0.28;
      ry += Math.sin(t * f * 0.6 + idx * 3) * 0.22;
      ox += Math.sin(t * 31 + idx) * 0.05;
      oz += Math.cos(t * 29 + idx * 2) * 0.05;
    }

    // ── Disabled cube physically sinks flush into the tray ──
    s.disabledDrop = damp(s.disabledDrop, disabled ? 1 : 0, 12, dt);
    y -= s.disabledDrop * 0.24;

    // ── No Vowel Start: every vowel is warded shut. The cubes thud down one after another, shudder, then sit sunken
    //    under a violet seal until the curse ends and they spring back up. ──
    const sealing = isVowel && sealVowelsUntil > Date.now();
    if (sealing && s.sealStart < 0) s.sealStart = t + hash01(idx, 61) * 0.45;
    if (!sealing) s.sealStart = -1;
    const sealOn = sealing && t >= s.sealStart;
    s.seal = damp(s.seal, sealOn ? 1 : 0, sealOn ? 11 : 7, dt);
    if (s.seal > 0.01) {
      const age = t - s.sealStart;
      y -= s.seal * 0.17;
      if (sealOn && age < 0.5) {
        // the landing shudder
        const k = 1 - age / 0.5;
        ox += Math.sin(t * 66 + idx) * 0.035 * k;
        oz += Math.cos(t * 59 + idx * 2) * 0.035 * k;
        y += Math.max(0, Math.sin(age * 22)) * 0.1 * k;
      } else if (!sealing) {
        // lifted: a small hop as the ward breaks
        y += Math.sin(Math.min(1, s.seal) * Math.PI) * 0.06;
      }
    }
    if (sealGroupRef.current && sealMatRef.current) {
      const on = s.seal > 0.02;
      sealGroupRef.current.visible = on;
      if (on) {
        sealGroupRef.current.rotation.y = t * 0.7 + idx;
        sealGroupRef.current.scale.setScalar(0.7 + 0.3 * s.seal + (sealOn ? 0.06 * Math.sin(t * 3.1 + idx) : 0));
        sealMatRef.current.opacity = s.seal * (0.78 + 0.18 * Math.sin(t * 4.2 + idx));
      }
    }

    // ── Zero Gravity AOE: smooth lift-off, staggered floating, & 3-axis semi-rotation ──
    const zgActive = zeroGravityUntil > Date.now();
    s.zgMix = damp(s.zgMix, zgActive ? 1 : 0, zgActive ? 3.2 : 5.2, dt);
    s.zgSteadiness = damp(s.zgSteadiness, s.lit >= 0 ? 0.24 : 1, 10, dt);

    if (s.zgMix > 0.002 && s.skyDropStart < 0) {
      const altSeed = hash01(idx, 21);
      const bobFreq = 1.35 + hash01(idx, 22) * 0.55;
      const pitchFreq = 0.92 + hash01(idx, 23) * 0.45;
      const rollFreq = 0.82 + hash01(idx, 24) * 0.45;
      const yawFreq = 0.62 + hash01(idx, 25) * 0.35;

      const floatY =
        0.66 + altSeed * 0.3 + Math.sin(t * bobFreq + idx * 1.15) * 0.22;
      const rotAmp = s.zgMix * s.zgSteadiness;

      y += s.zgMix * floatY;
      rx += rotAmp * Math.sin(t * pitchFreq + idx * 1.7) * 0.56;
      rz += rotAmp * Math.cos(t * rollFreq + idx * 2.3) * 0.56;
      ry += rotAmp * Math.sin(t * yawFreq + idx * 3.1) * 0.66;
      ox += s.zgMix * Math.sin(t * 0.75 + idx * 1.9) * 0.045;
      oz += s.zgMix * Math.cos(t * 0.68 + idx * 2.7) * 0.045;
    }

    // ── Glitching cube: digital jitter + rapidly flickering corrupted face texture ──
    if (glitched) {
      const bucket = Math.floor(t * 9.5 + idx * 1.37);
      if (bucket !== s.lastGlitchBucket && mat.current) {
        s.lastGlitchBucket = bucket;
        const showTrueFlash = bucket % 5 === 0;
        const fakeIdx = Math.floor(hash01(bucket + idx * 17, 41) * GLITCH_ALPHABET.length);
        const glitchGlyph = showTrueFlash ? tile.letter : GLITCH_ALPHABET[fakeIdx];
        mat.current.map = getGlitchFaceTexture(glitchGlyph, bucket % 3);
        mat.current.needsUpdate = true;
      }
      const snap = Math.floor(t * 18 + idx * 3);
      ox += (hash01(snap, 51) - 0.5) * 0.07;
      oz += (hash01(snap, 52) - 0.5) * 0.07;
      ry += (hash01(snap, 53) - 0.5) * 0.16;
      y += Math.max(0, Math.sin(t * 16 + idx * 4.1)) * 0.08;
    } else if (s.lastGlitchBucket !== -1 && mat.current) {
      s.lastGlitchBucket = -1;
      mat.current.map = baseTex;
      mat.current.needsUpdate = true;
    }

    if (jitter) {
      // Crackling face: cycle through smeared, speckled static frames of the REAL letter
      const staticBucket = Math.floor(t * 14 + idx * 0.9);
      if (staticBucket !== s.lastStaticBucket && mat.current) {
        s.lastStaticBucket = staticBucket;
        mat.current.map = getStaticFaceTexture(tile.letter, staticBucket % 4);
        mat.current.needsUpdate = true;
      }
      const hop = Math.max(0, Math.sin(t * 22 + idx * 5.3));
      y += hop * 0.16;
      ox += (hash01(Math.floor(t * 22) + idx, 11) - 0.5) * 0.09;
      oz += (hash01(Math.floor(t * 22) + idx, 12) - 0.5) * 0.09;
      rz += (hash01(Math.floor(t * 22) + idx, 13) - 0.5) * 0.25;
    } else if (s.lastStaticBucket !== -1 && mat.current) {
      s.lastStaticBucket = -1;
      mat.current.map = baseTex;
      mat.current.needsUpdate = true;
    }

    // ── Volatile armed explosive cube thermal tremble ──
    if (volatile && !disabled) {
      const pulse = Math.sin(t * 13 + idx * 2.1);
      ox += pulse * 0.015;
      oz += Math.cos(t * 11 + idx * 1.7) * 0.015;
      if (volatileRingRef.current) {
        volatileRingRef.current.rotation.z = -t * 2.2 + idx;
        volatileRingRef.current.scale.setScalar(1 + pulse * 0.07);
      }
    }

    // ── Lit spring hop ──
    const lifted = s.lit >= 0 ? 0.2 : 0;
    s.pop = damp(s.pop, lifted, 18, dt);
    const targetScale = s.lit >= 0 ? 1.06 : 1;
    s.scale = damp(s.scale, targetScale, 18, dt);

    // ── Chaos looks that touch every cube ──
    s.chub = damp(s.chub, cubeFx === "CHUBBY" ? 1 : 0, 5, dt);
    if (s.chub > 0.001) {
      const swell = 1 + 0.3 * s.chub;
      sx *= swell;
      sy *= swell;
      sz *= swell;
      y += 0.13 * s.chub;
    }
    if (cubeFx === "TINY") {
      sx *= 0.5;
      sy *= 0.5;
      sz *= 0.5;
      y -= 0.11;
    } else if (cubeFx === "WAVE") {
      // A crest rolls diagonally across the tray and every cube it passes hops
      const crest = Math.sin(t * 3.2 - (idx % size) * 0.7 - Math.floor(idx / size) * 0.7);
      y += Math.pow(Math.max(0, crest), 3) * 0.55;
    } else if (cubeFx === "SPIN") {
      ry += t * 3.4 + idx * 0.4;
    } else if (cubeFx === "DUCK") {
      // Each cube sinks into the tray and pops back up, one after another
      const phase = (t * 0.9 + idx * 0.37) % 2;
      const hidden = phase < 0.9 ? Math.sin((phase / 0.9) * Math.PI) : 0;
      y -= hidden * 0.62;
      const s2 = 1 - hidden * 0.35;
      sx *= s2;
      sz *= s2;
    } else if (cubeFx === "ROCK") {
      rx += Math.sin(t * 4.4 + idx * 1.7) * 0.32;
      rz += Math.cos(t * 3.7 + idx * 2.3) * 0.32;
    }
    if (cubeFx === "JELLY") {
      const w = Math.sin(t * 9 + idx * 1.3);
      sx *= 1 + w * 0.1;
      sy *= 1 - w * 0.13;
      sz *= 1 + Math.cos(t * 8.2 + idx) * 0.1;
      rx += Math.sin(t * 6.4 + idx * 0.7) * 0.07;
      rz += Math.cos(t * 5.9 + idx * 1.1) * 0.07;
    }

    // ── A big spell effect passing over the tray (a breath of fire, a shock ring, a whirlpool) reaches the cube it
    //    touches: it hops, leans away from the force and flashes the effect's colour ──
    let frontGlow = 0;
    if (!leaving && !blasted) {
      const nowMs = Date.now();
      const push = feelFront((bx + ox) * trayK, (bz + oz) * trayK, nowMs);
      if (push.k > 0.015) {
        const j = 0.6 + hash01(idx, 33) * 0.8;
        y += push.k * 0.36 * j;
        ox += push.px * push.k * 0.16;
        oz += push.pz * push.k * 0.16;
        rz -= push.px * push.k * 0.45 * j;
        rx += push.pz * push.k * 0.45 * j;
        frontGlow = push.k;
      }
      // a cube that is moving in a spell's choreography tells the effects where it is, so they can follow it
      if (moving) {
        publishTrack(idx, (bx + ox) * trayK, (y + s.pop) * trayK, (bz + oz) * trayK, glow, s.plan?.glowColor ?? "#ffffff", CUBE * trayK, nowMs, dt, landedNow);
        s.tracked = true;
      } else if (s.tracked) {
        clearTrack(idx);
        s.tracked = false;
      }
    }

    g.position.set(bx + ox, y + s.pop, bz + oz);
    g.rotation.set(rx, ry, rz);
    if (moving && pose.roll !== 0) {
      // a roll about a horizontal axis (a cube rolling along its path, a barrel roll): applied on top of the euler turns
      ROLL_AXIS.set(pose.rax, 0, pose.raz);
      if (ROLL_AXIS.lengthSq() > 1e-8) {
        ROLL_Q.setFromAxisAngle(ROLL_AXIS.normalize(), pose.roll);
        g.quaternion.premultiply(ROLL_Q);
      }
    }
    g.scale.set(s.scale * sx, s.scale * sy, s.scale * sz);

    if (pickRef.current) {
      pickRef.current.position.y = REST_Y + CUBE_HALF + 0.02 + s.zgMix * 0.8;
    }

    // ── Emissive pulse synchronized across top face & all 5 engraved side faces ──
    const m = mat.current;
    if (m) {
      if (disabled) {
        m.color.copy(WHITE);
        m.emissive.copy(DISABLED_CRIMSON);
        m.emissiveIntensity = 0.2 + Math.sin(t * 3.2 + idx) * 0.08;
      } else if (s.lit >= 0) {
        m.color.copy(WHITE);
        const pulse = 0.5 + Math.sin(t * 6 - s.lit * 0.6) * 0.12;
        m.emissive.copy(litColor);
        m.emissiveIntensity = pulse;
      } else if (s.seal > 0.04) {
        m.color.copy(WHITE);
        m.emissive.copy(SEAL_VIOLET);
        m.emissiveIntensity = s.seal * (0.2 + Math.sin(t * 2.6 + idx) * 0.07);
      } else if (glitched) {
        m.color.copy(WHITE);
        m.emissive.copy(Math.floor(t * 11 + idx) % 2 === 0 ? GLITCH_CYAN : GLITCH_MAGENTA);
        m.emissiveIntensity = 0.34;
      } else if (jitter) {
        m.color.copy(WHITE);
        m.emissive.set(Math.floor(t * 14 + idx) % 2 === 0 ? "#facc15" : "#e0f2fe");
        m.emissiveIntensity = 0.3 + Math.max(0, Math.sin(t * 31 + idx * 2.1)) * 0.22;
      } else if (decoy) {
        m.color.copy(WHITE);
        m.emissive.copy(PHANTOM_GLOW);
        m.emissiveIntensity = 0.3 + Math.sin(t * 2.6 + idx) * 0.1;
      } else if (volatile) {
        m.color.copy(WHITE);
        m.emissive.copy(VOLATILE_EMBER);
        m.emissiveIntensity = 0.28 + Math.sin(t * 6.5 + idx) * 0.16;
      } else if (tile.special === "CURSED") {
        m.color.copy(WHITE);
        m.emissive.set("#7a0f1a");
        m.emissiveIntensity = 0.35 + Math.sin(t * 2.3 + idx) * 0.15;
      } else if (tile.special === "VOLT") {
        m.color.copy(WHITE);
        m.emissive.set("#ffd426");
        m.emissiveIntensity = 0.18 + Math.max(0, Math.sin(t * 9 + idx)) * 0.3;
      } else if (tile.special === "WILD") {
        m.color.copy(WHITE);
        m.emissive.setHSL((t * 0.15 + idx * 0.07) % 1, 0.9, 0.55);
        m.emissiveIntensity = 0.22;
      } else if (tile.special === "PORTAL") {
        m.color.copy(WHITE);
        m.emissive.set("#7c4dff");
        m.emissiveIntensity = 0.18 + Math.sin(t * 2 + idx) * 0.08;
      } else if (s.zgMix > 0.04) {
        m.color.copy(WHITE);
        m.emissive.copy(ZEROG_GLOW);
        m.emissiveIntensity =
          (0.11 + Math.sin(t * 2.4 + idx * 0.9) * 0.04) * s.zgMix;
      } else {
        m.color.copy(WHITE);
        m.emissive.copy(BLACK);
        m.emissiveIntensity = 0;
      }

      // Disco Fever: every plain cube cycles through the rainbow
      if (cubeFx === "DISCO" && s.lit < 0 && !disabled && s.seal < 0.04) {
        m.color.copy(WHITE);
        m.emissive.setHSL((t * 0.45 + idx * 0.083) % 1, 0.95, 0.52);
        m.emissiveIntensity = 0.34 + Math.sin(t * 8 + idx) * 0.1;
      }

      // a spell's motion flashes the cube in its own colour while it moves
      if (glow > 0.02 && s.plan && !disabled) {
        m.emissive.lerp(glowColorOf(s.plan.glowColor), Math.min(1, glow * 1.5));
        m.emissiveIntensity = Math.max(m.emissiveIntensity, glow * 0.85);
      }

      // the colour of the big effect that is passing over this cube
      if (frontGlow > 0.02 && !disabled) {
        m.emissive.lerp(glowColorOf(getFront().color), Math.min(1, frontGlow * 1.3));
        m.emissiveIntensity = Math.max(m.emissiveIntensity, frontGlow * 0.9);
      }

      // a warded cube is also dulled, as if a violet glaze had settled over the ceramic
      if (s.seal > 0.01 && !disabled && s.lit < 0) m.color.lerp(SEAL_TINT, s.seal * 0.55);
      const sideIntensity = m.emissiveIntensity * 0.78;
      for (const sm of sideMats) {
        sm.color.copy(disabled ? DISABLED_TINT : WHITE);
        if (s.seal > 0.01 && !disabled) sm.color.lerp(SEAL_TINT, s.seal * 0.55);
        sm.emissive.copy(m.emissive);
        sm.emissiveIntensity = sideIntensity;
      }
    }

    if (iceMat.current) {
      iceMat.current.opacity = 0.5 + Math.sin(t * 3 + idx) * 0.06;
    }
    if (inkRef.current) {
      inkRef.current.rotation.z = hash01(idx, 20) * 6.28;
    }
  });

  return (
    <>
      <group ref={group} position={[bx, REST_Y, bz]}>
        {/* Authentic 6-sided RoundedBoxGeometry: carved letters on ALL 6 faces */}
        <mesh geometry={boxGeo} castShadow={!decoy} receiveShadow raycast={() => null}>
          {SIDE_FACE_INDICES.map((faceIndex, i) => (
            <primitive
              key={faceIndex}
              object={sideMats[i]}
              attach={`material-${faceIndex}`}
            />
          ))}
          <meshPhysicalMaterial
            attach="material-2"
            ref={mat}
            map={baseTex}
            bumpMap={engraveTex}
            bumpScale={1.6}
            roughness={0.4}
            metalness={0.02}
            clearcoat={0.6}
            clearcoatRoughness={0.22}
            envMapIntensity={1.05}
          />
        </mesh>

        {/* Phantom Letters: a violet mist shell and a pale afterimage that float around the cube */}
        {decoy && (
          <>
            <mesh ref={phantomShellRef} geometry={shellGeo} visible={false} raycast={() => null}>
              <meshBasicMaterial
                ref={phantomShellMatRef}
                color={PHANTOM_MIST}
                transparent
                opacity={0}
                blending={AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            <mesh ref={phantomEchoRef} geometry={boxGeo} visible={false} raycast={() => null}>
              <meshBasicMaterial
                ref={phantomEchoMatRef}
                map={baseTex}
                color={PHANTOM_MIST}
                transparent
                opacity={0}
                blending={AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          </>
        )}

        {/* Disabled glowing crimson X-seal barrier across sunken cube */}
        {disabled && (
          <group position={[0, CUBE_HALF + 0.03, 0]}>
            <mesh rotation={[0, Math.PI / 4, 0]} raycast={() => null}>
              <boxGeometry args={[CUBE * 0.92, 0.045, 0.11]} />
              <meshStandardMaterial
                color="#ef4444"
                emissive="#ef4444"
                emissiveIntensity={1.2}
                roughness={0.2}
                toneMapped={false}
              />
            </mesh>
            <mesh rotation={[0, -Math.PI / 4, 0]} raycast={() => null}>
              <boxGeometry args={[CUBE * 0.92, 0.045, 0.11]} />
              <meshStandardMaterial
                color="#ef4444"
                emissive="#ef4444"
                emissiveIntensity={1.2}
                roughness={0.2}
                toneMapped={false}
              />
            </mesh>
          </group>
        )}

        {/* No Vowel Start ward: a violet no-entry seal laid on the sunken cube (vowels only) */}
        {isVowel && (
          <group ref={sealGroupRef} position={[0, CUBE_HALF + 0.03, 0]} visible={false}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
              <ringGeometry args={[0.27, 0.35, 28]} />
              <meshBasicMaterial
                ref={sealMatRef}
                color="#a78bfa"
                transparent
                opacity={0}
                side={DoubleSide}
                toneMapped={false}
                depthWrite={false}
              />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, Math.PI / 4]} raycast={() => null}>
              <planeGeometry args={[0.6, 0.07]} />
              <meshBasicMaterial color="#a78bfa" transparent opacity={0.85} side={DoubleSide} toneMapped={false} depthWrite={false} />
            </mesh>
          </group>
        )}

        {/* Volatile armed explosive fiery hazard reticle */}
        {volatile && !disabled && (
          <mesh
            ref={volatileRingRef}
            position={[0, CUBE_HALF + 0.022, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={() => null}
          >
            <ringGeometry args={[0.37, 0.44, 8]} />
            <meshBasicMaterial
              color="#fb923c"
              transparent
              opacity={0.85}
              side={DoubleSide}
              toneMapped={false}
              depthWrite={false}
            />
          </mesh>
        )}

        {/* Translucent ice cube shell */}
        {frozen && (
          <mesh geometry={shellGeo} raycast={() => null}>
            <meshStandardMaterial
              ref={iceMat}
              color="#a8ecff"
              emissive="#2aa5d8"
              emissiveIntensity={0.35}
              roughness={0.08}
              metalness={0.1}
              transparent
              opacity={0.55}
            />
          </mesh>
        )}

        {/* Matte petrified stone shell */}
        {stone && (
          <mesh geometry={shellGeo} castShadow raycast={() => null}>
            <meshStandardMaterial
              color="#8d8a86"
              roughness={0.95}
              metalness={0}
              transparent
              opacity={0.94}
            />
          </mesh>
        )}

        {/* Glossy obsidian ink splat */}
        {inked && (
          <mesh
            ref={inkRef}
            position={[0, CUBE_HALF + 0.012, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={() => null}
          >
            <planeGeometry args={[CUBE * 1.02, CUBE * 1.02]} />
            <meshStandardMaterial
              map={inkTex}
              transparent
              roughness={0.15}
              metalness={0.2}
              depthWrite={false}
            />
          </mesh>
        )}
      </group>

      {/* Blasted empty crater glowing countdown ring inside dark tray well (5s until sky-drop!) */}
      <group ref={craterGroupRef} position={[bx, 0.035, bz]} visible={false}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
          <circleGeometry args={[0.38, 20]} />
          <meshBasicMaterial color="#110b08" transparent opacity={0.82} />
        </mesh>
        <mesh ref={craterRingRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]} raycast={() => null}>
          <ringGeometry args={[0.28, 0.37, 8]} />
          <meshBasicMaterial
            ref={craterFillMatRef}
            color="#f97316"
            transparent
            opacity={0.75}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Local 3D explosion debris shards & blast ring when this cube detonates */}
      <group ref={explosionGroupRef} position={[bx, 0, bz]} visible={false}>
        {SHARD_DIRS.map((_, i) => (
          <mesh
            key={i}
            ref={(el) => {
              shardRefs.current[i] = el;
            }}
            raycast={() => null}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial
              color={i % 2 === 0 ? "#fb923c" : "#fde047"}
              toneMapped={false}
            />
          </mesh>
        ))}
        <mesh
          ref={blastRingRef}
          position={[0, 0.14, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          raycast={() => null}
        >
          <ringGeometry args={[0.35, 0.56, 20]} />
          <meshBasicMaterial
            ref={blastRingMatRef}
            color="#f97316"
            transparent
            opacity={0}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Sky-drop landing impact ring */}
      <mesh
        ref={landRingRef}
        position={[bx, 0.08, bz]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
        raycast={() => null}
      >
        <ringGeometry args={[0.36, 0.5, 20]} />
        <meshBasicMaterial
          ref={landRingMatRef}
          color="#fcd34d"
          transparent
          opacity={0}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Flat invisible pick plane so diagonal swipes never snag neighboring cube sides */}
      {!leaving && (
      <mesh
        ref={pickRef}
        position={[bx, REST_Y + CUBE_HALF + 0.02, bz]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerDown={(e) => {
          e.stopPropagation();
          onPointerStartCube(idx);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          onPointerEnterCube(idx);
        }}
      >
        <planeGeometry args={[PITCH * 0.8, PITCH * 0.8]} />
        <meshBasicMaterial
          transparent
          opacity={0}
          depthWrite={false}
          colorWrite={false}
        />
      </mesh>
      )}
    </>
  );
}

export const LetterCube = memo(LetterCubeImpl);
