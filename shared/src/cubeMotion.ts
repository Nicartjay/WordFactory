/**
 * How a cube moves when a spell touches the tray, written as plain maths (no three.js) so the match arena, the
 * spellbook film and the tests all play exactly the same motion.
 *
 * Every spell has a "flavor": a short key that names its choreography. A flavor is picked from the spell's name and
 * picture (Lazy Susan turns like a turntable, Slot Machine spins reels, Plughole drains in a spiral ...). The server
 * stamps the flavor on the cubes it moves (`flightOp`), and each client turns that into a `MotionPlan` per cube.
 *
 * All offsets are in the cube layer's own units (pitch 1) and are relative to the square the cube ends on, so a cube
 * that finishes its motion is exactly where it belongs. Several things vary on every cast (spin direction, which way
 * a wave sweeps, which cube an echo starts from), seeded by the trick's `flightSeq`, so the same card never plays the
 * same film twice in a row.
 */

const TAU = Math.PI * 2;
const PITCH = 1;
const BASE_SIZE = 5;
/** Half the tray frame, in screen units (keep in step with the client's TRAY_HALF). */
const TRAY_HALF = 3.35;
const CUBE_HALF = 0.43;
const MIN_SCALE = 0.001;

const cellScale = (n: number): number => BASE_SIZE / Math.max(1, n);
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const inOut = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const outCubic = (u: number): number => 1 - Math.pow(1 - u, 3);
const outBack = (u: number, c = 1.2): number => {
  const c3 = c + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2);
};
const mod = (a: number, n: number): number => ((a % n) + n) % n;
/** Deterministic per-cube pseudo random in [0,1) (the same formula the scene uses). */
const hash = (i: number, salt = 0): number => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Centre of a square in the cube layer: pitch 1, the tray centred on the origin. */
const cellXZ = (i: number, n: number): [number, number] => {
  const mid = (n - 1) / 2;
  return [((i % n) - mid) * PITCH, (Math.floor(i / n) - mid) * PITCH];
};

// ------------------------------------------------------------------ poses and plans

/** What one motion adds to a cube at one moment. `s*` multiply its scale; `done` means the motion is over. */
export interface Pose {
  ox: number;
  oz: number;
  y: number;
  rx: number;
  ry: number;
  rz: number;
  /** An extra turn about the horizontal axis (rax, 0, raz), applied after the euler angles. */
  roll: number;
  rax: number;
  raz: number;
  sx: number;
  sy: number;
  sz: number;
  /** 0..1 flash of the plan's glow colour on the cube. */
  glow: number;
  /** The cube shows its new letter. False while a cube that is about to change still shows the old one. */
  swapped: boolean;
  /** The cube is not on the table yet (it has not started its entrance). */
  hidden: boolean;
  /** The cube has touched down (a sound can play). */
  touchdown: boolean;
  done: boolean;
}

export const newPose = (): Pose => ({
  ox: 0,
  oz: 0,
  y: 0,
  rx: 0,
  ry: 0,
  rz: 0,
  roll: 0,
  rax: 1,
  raz: 0,
  sx: 1,
  sy: 1,
  sz: 1,
  glow: 0,
  swapped: true,
  hidden: false,
  touchdown: false,
  done: false,
});

function reset(p: Pose): void {
  p.ox = p.oz = p.y = p.rx = p.ry = p.rz = p.roll = 0;
  p.rax = 1;
  p.raz = 0;
  p.sx = p.sy = p.sz = 1;
  p.glow = 0;
  p.swapped = true;
  p.hidden = false;
  p.touchdown = false;
  p.done = false;
}

export interface MotionPlan {
  /** Seconds the cube waits before it starts (so a tray never moves in lock-step). */
  delay: number;
  /** Seconds the motion lasts, counted after the delay. */
  dur: number;
  /** Seconds after the start when the letter changes; -1 when the cube already shows its new letter. */
  swapAt: number;
  /** The cube is out of sight until its turn (an entrance). */
  hideBefore: boolean;
  glowColor: string;
  /** `age` is seconds since the start (after the delay), never negative. */
  eval(age: number, out: Pose): void;
}

/** Runs a plan at `age` seconds after its delay (negative while the cube is still waiting its turn). */
export function runPlan(plan: MotionPlan, age: number, out: Pose): void {
  reset(out);
  if (age >= plan.dur) {
    out.done = true;
    return;
  }
  out.hidden = plan.hideBefore && age < 0;
  out.swapped = plan.swapAt < 0 || age >= plan.swapAt;
  plan.eval(Math.max(0, age), out);
  // a cube is never scaled to nothing: a flat scale makes a singular matrix, and the renderer then draws garbage
  out.sx = Math.max(MIN_SCALE, out.sx);
  out.sy = Math.max(MIN_SCALE, out.sy);
  out.sz = Math.max(MIN_SCALE, out.sz);
}

/** A squash-and-rebound after a landing: `b` runs 0..1 over the settle. */
function settle(p: Pose, b: number, rebound: number, pulse = 0): void {
  p.y += Math.sin(b * Math.PI) * (1 - b) * rebound;
  const squash = b < 0.4 ? Math.sin((b / 0.4) * Math.PI) * 0.15 : 0;
  p.sy *= 1 - squash;
  p.sx *= 1 + squash * 0.5;
  p.sz *= 1 + squash * 0.5;
  if (pulse > 0) {
    const beat = 1 + pulse * Math.sin(b * TAU * 2) * (1 - b);
    p.sx *= beat;
    p.sy *= beat;
    p.sz *= beat;
  }
}

// ------------------------------------------------------------------ specs

export type SpinKind = "roll" | "barrel" | "yaw" | "flipX" | "flipZ" | "diag" | "anti" | "none";
interface Spin {
  kind: SpinKind;
  turns: number;
  /** Fixed direction; left out, it varies per cube and per cast. */
  sign?: 1 | -1;
}

type StaggerMode =
  | "none"
  | "random"
  | "dist"
  | "read"
  | "readRev"
  | "row"
  | "col"
  | "colRev"
  | "center"
  | "edge"
  | "parity"
  | "diag"
  | "oddIdx"
  | "colCenter";
interface Stagger {
  by: StaggerMode;
  span: number;
  /** Sweep the other way on half of the casts. */
  vary?: boolean;
}

interface ArcSpec {
  kind: "arc";
  dur: number;
  h: number;
  hPer?: number;
  hJit?: number;
  spin: Spin;
  stagger?: Stagger;
  glide?: [number, number];
  land?: number;
  rebound?: number;
  /** Sideways bow of the path, in cells. A negative value bows the other way. */
  swerve?: number;
  /** Each cube picks its own side to bow to, instead of every cube bowing the same way. */
  swerveRandom?: boolean;
  /** A pair swapping: the cube that moves "forward" leaps, the other scoots low. */
  paired?: boolean;
  lowH?: number;
  /** Several small hops instead of one leap. */
  hop?: number;
  stretch?: number;
  wobble?: number;
  pulse?: number;
  glow?: string;
  /** The two sides of a fold pass at different heights so the cubes never collide. */
  foldSides?: boolean;
  /** Vowels move differently from consonants (Vowel Vacuum, Vowel Heart, Vowel Moat). */
  vowel?: Partial<Omit<ArcSpec, "kind" | "vowel">>;
}

type BeltRule = "ROW" | "COL" | "STAIRS" | "DIAG" | "REEL" | "SHIFT";
interface BeltSpec {
  kind: "belt";
  rule: BeltRule;
  dur: number;
  /** One extra lap round the tray first (a slot-machine reel). */
  lap?: boolean;
  bob?: number;
  sway?: number;
  hopPerCell?: number;
  rise?: number;
  stagger?: Stagger;
  glow?: string;
}

interface OrbitSpec {
  kind: "orbit";
  dur: number;
  dir: 1 | -1;
  /** Alternate rings turn opposite ways. */
  dirByRing?: boolean;
  /** Extra full turns on top of the move. */
  extra?: number;
  lift?: number;
  hop?: number;
  /** How much the cube turns with the platter (0 stays upright). */
  carry?: number;
  tilt?: number;
  /** Orbit the middle of the pair instead of the middle of the tray (a waltz). */
  centre?: "tray" | "pair";
  pairLift?: boolean;
  sink?: number;
  shrink?: number;
  spinYaw?: number;
  stagger?: Stagger;
  glow?: string;
}

type PoseAnim =
  | "wither"
  | "toss"
  | "boing"
  | "marquee"
  | "flicker"
  | "drop"
  | "rollin"
  | "parade"
  | "rise"
  | "dive"
  | "rain"
  | "slither"
  | "echo"
  | "mirrorspin"
  | "cheer"
  | "twitch"
  | "wave"
  | "portal"
  | "portalrain"
  | "wormhole"
  | "materialize"
  | "cataclysm"
  | "plague"
  | "mutate"
  | "gold"
  | "revert"
  | "reel";
interface PoseSpec {
  kind: "pose";
  anim: PoseAnim;
  stagger?: Stagger;
  glow?: string;
}

type ArriveKind = "side" | "sprout" | "rain" | "spin" | "pop";
type ExitKind = "bounce" | "shrink" | "suck" | "launch" | "squeeze";
interface ResizeSpec {
  kind: "resize";
  arrive: ArriveKind | "random";
  exit: ExitKind | "random";
}

type FlavorSpec = ArcSpec | BeltSpec | OrbitSpec | PoseSpec | ResizeSpec;

const NONE: Spin = { kind: "none", turns: 0 };

// ------------------------------------------------------------------ the flavors

export const FLAVORS: Record<string, FlavorSpec> = {
  // ---- cube movers (#101-#114, #126-#129, #151-#158, #176-#181) ----
  LEAPFROG: { kind: "arc", dur: 0.85, h: 2.1, hJit: 0.25, spin: { kind: "roll", turns: 1 }, paired: true, lowH: 0.12, glide: [0.12, 0.88] },
  MERRY: { kind: "belt", rule: "ROW", dur: 1.05, bob: 0.2, sway: 0.05 },
  ELEVATOR: { kind: "belt", rule: "COL", dur: 1.1, rise: 1.15, stagger: { by: "row", span: 0.3, vary: true } },
  ROULETTE: { kind: "arc", dur: 0.95, h: 1.2, hPer: 0.15, spin: { kind: "barrel", turns: 1 }, stagger: { by: "col", span: 0.4, vary: true } },
  CARNIVAL: { kind: "arc", dur: 0.9, h: 1.5, spin: { kind: "flipX", turns: 1 }, stagger: { by: "row", span: 0.4, vary: true }, swerve: 0.35, swerveRandom: true, rebound: 0.45, land: 0.4 },
  TILT_WHIRL: { kind: "orbit", dur: 1.15, dir: 1, lift: 0.35, tilt: 0.5 },
  BACKWARDS: { kind: "orbit", dur: 1.2, dir: -1, lift: 0.5, spinYaw: 1, stagger: { by: "center", span: 0.25 } },
  FUNHOUSE: { kind: "arc", dur: 0.9, h: 0.35, spin: NONE, stretch: 0.5, wobble: 0.3, glide: [0.05, 0.95], glow: "#ffd9ff" },
  CYCLONE: { kind: "orbit", dur: 1.25, dir: 1, lift: 1.1, tilt: 0.3, spinYaw: 1, stagger: { by: "random", span: 0.2 } },
  SNAIL: { kind: "orbit", dur: 1.45, dir: 1, extra: 0.75, lift: 0.12, carry: 0.2, stagger: { by: "read", span: 0.6 } },
  VACUUM: {
    kind: "arc",
    dur: 0.8,
    h: 0.2,
    spin: NONE,
    stagger: { by: "center", span: 0.3 },
    vowel: { h: 1.5, glide: [0.35, 1], stretch: 0.55, glow: "#9be8ff", spin: { kind: "barrel", turns: 1 } },
  },
  CHECKER: { kind: "arc", dur: 0.9, h: 1.0, spin: { kind: "roll", turns: 1 }, stagger: { by: "parity", span: 0.4 } },
  RUNE_ROULETTE: { kind: "pose", anim: "reel", stagger: { by: "diag", span: 0.4 }, glow: "#b48cff" },
  SOUP: { kind: "arc", dur: 1.0, h: 0.7, spin: { kind: "yaw", turns: 1 }, swerve: 1.1, stagger: { by: "read", span: 0.7 } },
  BACKALPHA: { kind: "arc", dur: 1.0, h: 0.7, spin: { kind: "yaw", turns: 1, sign: -1 }, swerve: -1.1, stagger: { by: "readRev", span: 0.7 } },
  GREAT_REVERSAL: { kind: "arc", dur: 1.15, h: 2.4, hPer: 0.15, spin: { kind: "roll", turns: 1 }, stagger: { by: "center", span: 0.3 } },
  LAZY_SUSAN: { kind: "orbit", dur: 1.55, dir: 1, carry: 0.4, lift: 0 },
  FOLD: { kind: "arc", dur: 1.0, h: 1.9, spin: { kind: "diag", turns: 1, sign: 1 }, foldSides: true },
  FOLD_ANTI: { kind: "arc", dur: 1.0, h: 1.9, spin: { kind: "anti", turns: 1, sign: 1 }, foldSides: true },
  SLOT: { kind: "belt", rule: "REEL", dur: 1.7, lap: true, stagger: { by: "col", span: 0.45 }, glow: "#ffd45a" },
  CAKE: { kind: "arc", dur: 1.0, h: 2.2, spin: { kind: "flipX", turns: 1, sign: 1 }, stagger: { by: "row", span: 0.35, vary: true } },
  ROSIE: { kind: "orbit", dur: 1.2, dir: 1, dirByRing: true, hop: 2, lift: 0.4 },
  STAIRS: { kind: "belt", rule: "STAIRS", dur: 1.15, hopPerCell: 0.35, stagger: { by: "row", span: 0.3 } },
  PLOUGH: { kind: "arc", dur: 0.95, h: 1.1, spin: NONE, paired: true, lowH: 0.05, stagger: { by: "row", span: 0.3 } },
  NEAT: { kind: "arc", dur: 0.6, h: 0.5, spin: NONE, glide: [0.05, 0.95], land: 0.2, stagger: { by: "read", span: 0.6 } },
  HEART: {
    kind: "arc",
    dur: 0.8,
    h: 0.25,
    spin: NONE,
    stagger: { by: "center", span: 0.25 },
    vowel: { h: 1.2, pulse: 0.28, glow: "#ff8fb4", land: 0.5 },
  },
  PARTNERS: { kind: "orbit", dur: 1.1, dir: 1, centre: "pair", pairLift: true, lift: 0.6, carry: 0.5 },
  TALL: { kind: "arc", dur: 1.0, h: 1.7, spin: NONE, glide: [0.28, 0.85], stagger: { by: "col", span: 0.5, vary: true } },
  MOAT: {
    kind: "arc",
    dur: 0.85,
    h: 0.3,
    spin: NONE,
    stagger: { by: "center", span: 0.4 },
    vowel: { h: 1.0, glide: [0.1, 0.9], glow: "#7ec0ff", swerve: 0.4 },
  },
  DASH: { kind: "belt", rule: "DIAG", dur: 0.8, stagger: { by: "diag", span: 0.25 }, glow: "#ffffff" },
  DECK: { kind: "arc", dur: 0.9, h: 0.9, spin: NONE, swerve: 0.55, swerveRandom: true, stagger: { by: "oddIdx", span: 0.4 } },
  PLUGHOLE: { kind: "orbit", dur: 1.5, dir: -1, extra: 1, sink: 0.28, shrink: 0.5, spinYaw: 1, stagger: { by: "edge", span: 0.5 } },

  // ---- beat movers (#138-#141, #168-#171, #190-#191) ----
  HOPSCOTCH: { kind: "arc", dur: 0.75, h: 0.85, hop: 2, spin: NONE, swerve: 0.45, glow: "#ffe8a0" },
  CHAIRS: { kind: "belt", rule: "SHIFT", dur: 0.9, rise: 0.3, stagger: { by: "random", span: 0.2 } },
  TWIST: { kind: "orbit", dur: 1.0, dir: 1, lift: 0.5, spinYaw: 1 },
  TWIRL_FEVER: { kind: "orbit", dur: 0.78, dir: 1, extra: 1, lift: 0.6, tilt: 0.35, stagger: { by: "center", span: 0.1 } },
  FLIPFLOP: { kind: "arc", dur: 0.85, h: 0.9, spin: { kind: "flipX", turns: 1 }, stagger: { by: "row", span: 0.25 } },
  RUMBA: { kind: "belt", rule: "ROW", dur: 1.1, sway: 0.22, bob: 0.1 },
  CONGA: { kind: "belt", rule: "COL", dur: 1.1, hopPerCell: 0.4, stagger: { by: "row", span: 0.35 } },
  RIFFLE_HOUR: { kind: "arc", dur: 0.8, h: 0.8, spin: NONE, swerve: 0.5, swerveRandom: true, stagger: { by: "oddIdx", span: 0.35 } },
  ROUNDABOUT: { kind: "orbit", dur: 1.0, dir: 1, dirByRing: true, lift: 0.25, hop: 1 },
  MUTATION: { kind: "pose", anim: "mutate", stagger: { by: "random", span: 0.2 }, glow: "#e060ff" },

  // ---- old AOE relics (#081-#100) ----
  ROAR: { kind: "arc", dur: 1.0, h: 2.2, hPer: 0.1, spin: { kind: "barrel", turns: 2 }, swerve: 0.9, swerveRandom: true, stagger: { by: "center", span: 0.35 }, glow: "#ff9a3c" },
  CATACLYSM: { kind: "pose", anim: "cataclysm", stagger: { by: "random", span: 0.3 }, glow: "#ff9a3c" },
  DIMENSION: { kind: "pose", anim: "materialize", stagger: { by: "center", span: 0.6 }, glow: "#e8f0ff" },
  PLAGUE: { kind: "pose", anim: "plague", glow: "#8dd35f" },
  GOLD: { kind: "pose", anim: "gold", stagger: { by: "random", span: 0.5 }, glow: "#ffd45a" },

  // ---- name boards (#115, #116, #130-#132, #159-#161, #182, #183) ----
  MARQUEE: { kind: "pose", anim: "marquee", stagger: { by: "read", span: 0.9 }, glow: "#ffd45a" },
  IDENTITY: { kind: "pose", anim: "flicker", stagger: { by: "random", span: 0.3 }, glow: "#7ae8ff" },
  NAME_DROP: { kind: "pose", anim: "drop", stagger: { by: "read", span: 0.9 }, glow: "#ffffff" },
  ROLL_CALL: { kind: "pose", anim: "rollin", stagger: { by: "read", span: 0.8 } },
  HALL: { kind: "pose", anim: "rise", stagger: { by: "center", span: 0.8 }, glow: "#ffd45a" },
  BANANA: { kind: "pose", anim: "boing", stagger: { by: "random", span: 0.4 }, glow: "#ffe14a" },
  LOOKING_GLASS: { kind: "pose", anim: "mirrorspin", stagger: { by: "colRev", span: 0.6 }, glow: "#bfe9ff" },
  PARADE: { kind: "pose", anim: "parade", stagger: { by: "read", span: 1.0 } },
  HELLO: { kind: "pose", anim: "wave", stagger: { by: "col", span: 0.9, vary: true }, glow: "#cfe6ff" },
  TWISTER: { kind: "pose", anim: "twitch", stagger: { by: "random", span: 0.45 }, glow: "#ffb066" },

  // ---- letter rewrites (#122-#124, #165-#167, #186, #187) ----
  FAMINE: { kind: "pose", anim: "wither", stagger: { by: "random", span: 0.35 }, glow: "#c8a46a" },
  INVASION: { kind: "pose", anim: "dive", stagger: { by: "random", span: 0.7 }, glow: "#ff4a4a" },
  ECHO: { kind: "pose", anim: "echo", stagger: { by: "dist", span: 0 }, glow: "#7ae8ff" },
  CAESAR: { kind: "pose", anim: "toss", stagger: { by: "random", span: 0.45 }, glow: "#9be37a" },
  DELUGE: { kind: "pose", anim: "rain", stagger: { by: "random", span: 0.9 }, glow: "#6fd0ff" },
  SNAKES: { kind: "pose", anim: "slither", stagger: { by: "random", span: 0.5 }, glow: "#6cdc7a" },
  MIRROR: { kind: "pose", anim: "mirrorspin", stagger: { by: "colCenter", span: 0.5 }, glow: "#ffffff" },
  EVERYONE: { kind: "pose", anim: "cheer", stagger: { by: "random", span: 0.5 }, glow: "#ffe14a" },
  REVERT: { kind: "pose", anim: "revert", stagger: { by: "random", span: 0.25 }, glow: "#ffffff" },

  // ---- runes (#135, #188, #189) ----
  PORTAL_PARTY: { kind: "pose", anim: "portal", stagger: { by: "random", span: 0.5 }, glow: "#9b6bff" },
  PORTAL_RAIN: { kind: "pose", anim: "portalrain", stagger: { by: "random", span: 1.0 }, glow: "#9b6bff" },
  WORMHOLE: { kind: "pose", anim: "wormhole", stagger: { by: "diag", span: 0.6 }, glow: "#7a5cff" },

  // ---- trays that change size (#117-#121, #133, #134, #136, #137, #162-#164, #184, #185) ----
  RESIZE: { kind: "resize", arrive: "side", exit: "bounce" },
  POCKET: { kind: "resize", arrive: "side", exit: "suck" },
  SKY_HIGH: { kind: "resize", arrive: "sprout", exit: "launch" },
  SNUG: { kind: "resize", arrive: "pop", exit: "squeeze" },
  GRAND: { kind: "resize", arrive: "rain", exit: "bounce" },
  SIZE_ROULETTE: { kind: "resize", arrive: "random", exit: "random" },
  SHRINK_RAY: { kind: "resize", arrive: "pop", exit: "shrink" },
  GROWTH: { kind: "resize", arrive: "sprout", exit: "bounce" },
  ACCORDION: { kind: "resize", arrive: "side", exit: "squeeze" },
  SLIM: { kind: "resize", arrive: "pop", exit: "squeeze" },
  LUCKY_SEVEN: { kind: "resize", arrive: "spin", exit: "launch" },
  GROWING_PAINS: { kind: "resize", arrive: "sprout", exit: "bounce" },
  BLINK: { kind: "resize", arrive: "pop", exit: "shrink" },
  SIXES_SEVENS: { kind: "resize", arrive: "spin", exit: "squeeze" },

  // ---- plain fallbacks ----
  SCRAMBLE: { kind: "arc", dur: 0.95, h: 1.6, hPer: 0.1, spin: { kind: "roll", turns: 1 }, stagger: { by: "center", span: 0.25 } },
  TOSS: { kind: "pose", anim: "toss", stagger: { by: "random", span: 0.4 }, glow: "#ffffff" },
  TILT_WHIRL_CCW: { kind: "orbit", dur: 1.15, dir: -1, lift: 0.35, tilt: 0.5 },
};

/** Board tricks played without a card flavor (traps, solo mode) borrow the flavor of the card that shows them best. */
export const OP_FLAVOR: Record<string, string> = {
  SWAP_PAIRS: "LEAPFROG",
  ROW_SLIDE: "MERRY",
  COL_SLIDE: "ELEVATOR",
  ROW_SHUFFLE: "ROULETTE",
  COL_SHUFFLE: "CARNIVAL",
  REVERSE: "BACKWARDS",
  MIRROR_LR: "FUNHOUSE",
  ROTATE_CW: "TILT_WHIRL",
  ROTATE_CCW: "TILT_WHIRL_CCW",
  TRANSPOSE: "FOLD",
  ANTI_TRANSPOSE: "FOLD_ANTI",
  SPIRAL: "SNAIL",
  QUADRANT_SPIN: "CYCLONE",
  COL_ROLL_RANDOM: "SLOT",
  SHIFT_ONE: "CHAIRS",
  SORT_ALPHA: "SOUP",
  VOWEL_TOP: "VACUUM",
  VOWEL_CHECKER: "CHECKER",
  SPECIAL_SHUFFLE: "RUNE_ROULETTE",
  LETTERS_ONLY: "TOSS",
  FLIP_UD: "CAKE",
  RINGS_SPIN: "ROSIE",
  STAIRCASE: "STAIRS",
  SNAKE_ROWS: "PLOUGH",
  SORT_ROWS: "NEAT",
  SORT_COLS: "TALL",
  VOWEL_CENTER: "HEART",
  VOWEL_RING: "MOAT",
  PAIR_SWAP: "PARTNERS",
  RIFFLE: "DECK",
  SORT_ALPHA_DESC: "BACKALPHA",
  DIAG_SLIDE: "DASH",
  SPIRAL_REVERSE: "PLUGHOLE",
};

/** Which flavor each card plays. A card that is not listed plays the plain flavor of its board trick. */
export const CARD_FLAVOR: Record<string, string> = {
  "081": "ROAR",
  "085": "PLAGUE",
  "091": "CATACLYSM",
  "093": "DIMENSION",
  "094": "GOLD",
  "101": "LEAPFROG",
  "102": "MERRY",
  "103": "ELEVATOR",
  "104": "ROULETTE",
  "105": "CARNIVAL",
  "106": "TILT_WHIRL",
  "107": "BACKWARDS",
  "108": "FUNHOUSE",
  "109": "CYCLONE",
  "110": "SNAIL",
  "111": "VACUUM",
  "112": "CHECKER",
  "113": "RUNE_ROULETTE",
  "114": "SOUP",
  "115": "MARQUEE",
  "116": "IDENTITY",
  "117": "POCKET",
  "118": "SKY_HIGH",
  "119": "SNUG",
  "120": "GRAND",
  "121": "SIZE_ROULETTE",
  "122": "FAMINE",
  "123": "INVASION",
  "124": "ECHO",
  "126": "GREAT_REVERSAL",
  "127": "LAZY_SUSAN",
  "128": "FOLD",
  "129": "SLOT",
  "130": "NAME_DROP",
  "131": "ROLL_CALL",
  "132": "HALL",
  "133": "SHRINK_RAY",
  "134": "GROWTH",
  "135": "PORTAL_PARTY",
  "136": "SIZE_ROULETTE",
  "137": "ACCORDION",
  "138": "HOPSCOTCH",
  "139": "CHAIRS",
  "140": "MUTATION",
  "141": "TWIST",
  "151": "CAKE",
  "152": "FOLD_ANTI",
  "153": "ROSIE",
  "154": "STAIRS",
  "155": "PLOUGH",
  "156": "NEAT",
  "157": "HEART",
  "158": "PARTNERS",
  "159": "BANANA",
  "160": "LOOKING_GLASS",
  "161": "PARADE",
  "162": "SLIM",
  "163": "LUCKY_SEVEN",
  "164": "GROWING_PAINS",
  "165": "CAESAR",
  "166": "DELUGE",
  "167": "SNAKES",
  "168": "FLIPFLOP",
  "169": "RUMBA",
  "170": "CONGA",
  "171": "RIFFLE_HOUR",
  "176": "TALL",
  "177": "MOAT",
  "178": "BACKALPHA",
  "179": "DASH",
  "180": "DECK",
  "181": "PLUGHOLE",
  "182": "HELLO",
  "183": "TWISTER",
  "184": "BLINK",
  "185": "SIXES_SEVENS",
  "186": "MIRROR",
  "187": "EVERYONE",
  "188": "PORTAL_RAIN",
  "189": "WORMHOLE",
  "190": "TWIRL_FEVER",
  "191": "ROUNDABOUT",
};

/** The flavor a card plays, or undefined when it has none (the board trick then plays its own plain flavor). */
export function flavorForCard(card: { id: string }): string | undefined {
  return CARD_FLAVOR[card.id];
}

function specFor(flavor: string | undefined): FlavorSpec {
  if (flavor) {
    const direct = FLAVORS[flavor];
    if (direct) return direct;
    const alias = OP_FLAVOR[flavor];
    if (alias && FLAVORS[alias]) return FLAVORS[alias];
  }
  return FLAVORS.SCRAMBLE;
}

// ------------------------------------------------------------------ context and helpers

export interface MotionContext {
  flavor: string;
  /** The square the cube ends on. */
  idx: number;
  /** The square it came from (the same as idx for a cube that stayed put). */
  from: number;
  size: number;
  /** The trick's flight number: changes on every cast, so anything seeded by it varies per cast. */
  seq: number;
  vowel: boolean;
}

function staggerDelay(st: Stagger | undefined, ctx: MotionContext): number {
  if (!st || st.by === "none" || st.span <= 0) return 0;
  const n = ctx.size;
  const total = n * n;
  const i = ctx.idx;
  const r = Math.floor(i / n);
  const c = i % n;
  const mid = (n - 1) / 2;
  const far = Math.hypot(mid, mid) || 1;
  let v = 0;
  switch (st.by) {
    case "random":
      v = hash(i + ctx.seq * 13, 91);
      break;
    case "dist": {
      const [ax, az] = cellXZ(i, n);
      const [bx, bz] = cellXZ(ctx.from, n);
      v = clamp01(Math.hypot(ax - bx, az - bz) / n);
      break;
    }
    case "read":
      v = i / Math.max(1, total - 1);
      break;
    case "readRev":
      v = 1 - i / Math.max(1, total - 1);
      break;
    case "row":
      v = r / Math.max(1, n - 1);
      break;
    case "col":
      v = c / Math.max(1, n - 1);
      break;
    case "colRev":
      v = 1 - c / Math.max(1, n - 1);
      break;
    case "center":
      v = Math.hypot(r - mid, c - mid) / far;
      break;
    case "edge":
      v = 1 - Math.hypot(r - mid, c - mid) / far;
      break;
    case "parity":
      v = (r + c) % 2;
      break;
    case "diag":
      v = (r + c) / Math.max(1, 2 * (n - 1));
      break;
    case "oddIdx":
      v = i % 2;
      break;
    case "colCenter":
      v = Math.abs(c - mid) / Math.max(0.5, mid);
      break;
    default:
      v = 0;
  }
  if (st.vary && hash(ctx.seq, 3) > 0.5) v = 1 - v;
  return st.span * v;
}

/** Applies a spin that has `rem` (1 -> 0) of its turns left. `dx, dz` is the direction the cube travels. */
function spinInto(out: Pose, spin: Spin, rem: number, sign: number, dx: number, dz: number): void {
  if (spin.kind === "none" || spin.turns === 0 || rem <= 0) return;
  const a = spin.turns * TAU * rem * sign;
  const len = Math.hypot(dx, dz);
  switch (spin.kind) {
    case "roll":
      // the angle runs from -a up to 0 while the cube travels, so it rolls along with its motion
      if (len < 1e-6) out.rx -= a;
      else {
        out.rax = dz / len;
        out.raz = -dx / len;
        out.roll -= a;
      }
      break;
    case "barrel":
      if (len < 1e-6) out.rz += a;
      else {
        out.rax = dx / len;
        out.raz = dz / len;
        out.roll += a;
      }
      break;
    case "yaw":
      out.ry += a;
      break;
    case "flipX":
      out.rx += a;
      break;
    case "flipZ":
      out.rz += a;
      break;
    case "diag":
      out.rax = Math.SQRT1_2;
      out.raz = Math.SQRT1_2;
      out.roll += a;
      break;
    case "anti":
      out.rax = Math.SQRT1_2;
      out.raz = -Math.SQRT1_2;
      out.roll += a;
      break;
  }
}

const spinSign = (ctx: MotionContext, spin: Spin): number => spin.sign ?? (hash(ctx.idx + ctx.seq * 7, 80) > 0.5 ? 1 : -1);

const plan = (
  delay: number,
  dur: number,
  swapAt: number,
  glowColor: string,
  evalFn: MotionPlan["eval"],
  hideBefore = false
): MotionPlan => ({ delay, dur, swapAt, hideBefore, glowColor, eval: evalFn });

// ------------------------------------------------------------------ arcs

function arcPlan(ctx: MotionContext, base: ArcSpec): MotionPlan {
  const spec: ArcSpec = ctx.vowel && base.vowel ? { ...base, ...base.vowel } : base;
  const n = ctx.size;
  const [dx0, dz0] = cellXZ(ctx.idx, n);
  const [sx0, sz0] = cellXZ(ctx.from, n);
  const ox0 = sx0 - dx0;
  const oz0 = sz0 - dz0;
  const dist = Math.hypot(ox0, oz0);
  const leader = ctx.idx < ctx.from;
  let h = spec.h + (spec.hPer ?? 0) * Math.min(dist, 7) + (spec.hJit ?? 0.3) * hash(ctx.idx, 71);
  let spin = spec.spin;
  if (spec.paired && !leader) {
    h = spec.lowH ?? 0.15;
    if (spec.lowH !== undefined && spec.lowH < 0.4) spin = NONE;
  }
  if (spec.foldSides) {
    // cubes on either side of the fold line cross at different heights, so they never meet in the air
    const side = (ctx.from % n) - Math.floor(ctx.from / n) >= 0 ? 1 : 0.7;
    h *= side;
  }
  const sign = spinSign(ctx, spin);
  const travel = spec.dur;
  const land = spec.land ?? 0.3;
  const glide = spec.glide ?? [0.1, 0.9];
  const bow = (spec.swerve ?? 0) * (spec.swerveRandom ? (hash(ctx.idx, 73) > 0.5 ? 1 : -1) : 1);
  const len = dist || 1;
  const delay = staggerDelay(spec.stagger, ctx);
  const glow = spec.glow;
  return plan(delay, travel + land, -1, glow ?? "#ffffff", (age, out) => {
    if (age >= travel) {
      out.touchdown = true;
      settle(out, (age - travel) / land, spec.rebound ?? 0.22, spec.pulse ?? 0);
      if (glow) out.glow = (1 - (age - travel) / land) * 0.6;
      return;
    }
    const u = clamp01(age / travel);
    const lift = spec.hop ? Math.abs(Math.sin(Math.PI * spec.hop * u)) : smooth(0, 0.22, u) * (1 - Math.pow(smooth(0.72, 1, u), 2));
    out.y = h * lift;
    const g = smooth(glide[0], glide[1], u);
    out.ox = ox0 * (1 - g);
    out.oz = oz0 * (1 - g);
    if (bow !== 0 && dist > 1e-6) {
      const s = Math.sin(Math.PI * g) * bow;
      out.ox += (-oz0 / len) * s;
      out.oz += (ox0 / len) * s;
    }
    spinInto(out, spin, 1 - inOut(u), sign, -ox0, -oz0);
    const mid = Math.sin(Math.PI * u);
    if (spec.stretch) {
      out.sx *= 1 + spec.stretch * mid;
      out.sy *= 1 - spec.stretch * 0.4 * mid;
      out.sz *= 1 - spec.stretch * 0.25 * mid;
    }
    if (spec.wobble) out.rz += spec.wobble * Math.sin(u * TAU * 2) * mid;
    if (glow) out.glow = mid * 0.7;
  });
}

// ------------------------------------------------------------------ belts (cubes ride round the tray)

function beltPlan(ctx: MotionContext, spec: BeltSpec): MotionPlan {
  const n = ctx.size;
  const r = Math.floor(ctx.idx / n);
  const c = ctx.idx % n;
  const fr = Math.floor(ctx.from / n);
  const fc = ctx.from % n;
  let dirx = 0;
  let dirz = 0;
  let sx = 0;
  let sz = 0;
  switch (spec.rule) {
    case "ROW":
      dirx = r % 2 === 0 ? 1 : -1;
      sx = mod((c - fc) * dirx, n);
      break;
    case "COL":
      dirz = c % 2 === 0 ? 1 : -1;
      sz = mod((r - fr) * dirz, n);
      break;
    case "STAIRS":
      dirx = 1;
      sx = mod(c - fc, n);
      break;
    case "DIAG":
      dirx = 1;
      dirz = 1;
      sx = mod(c - fc, n);
      sz = mod(r - fr, n);
      break;
    case "REEL":
      dirz = 1;
      sz = mod(r - fr, n);
      break;
    case "SHIFT":
      dirx = 1;
      sx = mod(c - fc, n);
      break;
  }
  const lap = spec.lap ? n : 0;
  const travX = dirx * (sx + (dirx !== 0 ? lap : 0));
  const travZ = dirz * (sz + (dirz !== 0 ? lap : 0));
  const cells = sx + sz + lap;
  const delay = staggerDelay(spec.stagger, ctx);
  const travel = spec.dur;
  const land = 0.28;
  const glow = spec.glow;
  return plan(delay, travel + land, -1, glow ?? "#ffffff", (age, out) => {
    if (age >= travel) {
      out.touchdown = true;
      settle(out, (age - travel) / land, 0.14);
      return;
    }
    const u = clamp01(age / travel);
    const e = spec.lap ? outBack(u, 0.9) : inOut(u);
    let seam = 1;
    if (spec.rule === "SHIFT") {
      out.ox = (fc - c) * PITCH * (1 - e);
      out.oz = (fr - r) * PITCH * (1 - e);
      const jump = Math.hypot(fc - c, fr - r) > 1.5 ? 1.3 : 0;
      out.y += jump * Math.sin(Math.PI * u);
    } else if (dirx !== 0) {
      const w = mod(fc + travX * e + 0.5, n) - 0.5;
      out.ox = (w - c) * PITCH;
      seam *= smooth(0, 0.35, Math.min(w + 0.5, n - 0.5 - w));
    }
    if (spec.rule !== "SHIFT" && dirz !== 0) {
      const w = mod(fr + travZ * e + 0.5, n) - 0.5;
      out.oz = (w - r) * PITCH;
      seam *= smooth(0, 0.35, Math.min(w + 0.5, n - 0.5 - w));
    }
    // a cube that wraps round the tray's edge shrinks away on one side and swells back on the other; never to nothing
    seam = Math.max(0.02, seam);
    out.sx *= seam;
    out.sy *= seam;
    out.sz *= seam;
    const mid = Math.sin(Math.PI * u);
    if (spec.bob) out.y += spec.bob * Math.sin(u * TAU * 1.5 + c * 1.1) * mid;
    if (spec.sway) {
      const w = spec.sway * Math.sin(u * TAU * 2 + ctx.idx) * mid;
      if (dirx !== 0) out.oz += w;
      else out.ox += w;
      out.rz += w * 1.4;
    }
    if (spec.hopPerCell) out.y += spec.hopPerCell * Math.abs(Math.sin(Math.PI * Math.max(1, cells) * u)) * (cells > 0 ? 1 : 0.5);
    if (spec.rise) out.y += spec.rise * smooth(0, 0.2, u) * (1 - smooth(0.8, 1, u));
    if (glow) out.glow = mid * 0.5;
  });
}

// ------------------------------------------------------------------ orbits (turntables, spirals, waltzes)

function orbitPlan(ctx: MotionContext, spec: OrbitSpec): MotionPlan {
  const n = ctx.size;
  const [dx, dz] = cellXZ(ctx.idx, n);
  const [sx, sz] = cellXZ(ctx.from, n);
  const r = Math.floor(ctx.idx / n);
  const c = ctx.idx % n;
  const ring = Math.min(r, c, n - 1 - r, n - 1 - c);
  const dir = spec.dirByRing && ring % 2 === 1 ? -spec.dir : spec.dir;
  const pair = spec.centre === "pair";
  const cx = pair ? (sx + dx) / 2 : 0;
  const cz = pair ? (sz + dz) / 2 : 0;
  const rs = Math.hypot(sx - cx, sz - cz);
  const rd = Math.hypot(dx - cx, dz - cz);
  const as = Math.atan2(sz - cz, sx - cx);
  const ad = Math.atan2(dz - cz, dx - cx);
  const moved = ctx.from !== ctx.idx;
  let delta = 0;
  if (moved && pair) delta = dir * Math.PI;
  else if (moved && rs > 1e-6 && rd > 1e-6) delta = dir > 0 ? mod(ad - as, TAU) : -mod(as - ad, TAU);
  delta += dir * TAU * (spec.extra ?? 0);
  const delay = staggerDelay(spec.stagger, ctx);
  const travel = spec.dur;
  const land = 0.26;
  const lift = spec.pairLift && ctx.idx > ctx.from ? 0 : (spec.lift ?? 0) + 0.15 * hash(ctx.idx, 71);
  const glow = spec.glow;
  return plan(delay, travel + land, -1, glow ?? "#ffffff", (age, out) => {
    if (age >= travel) {
      out.touchdown = true;
      settle(out, (age - travel) / land, 0.16);
      return;
    }
    const u = clamp01(age / travel);
    const e = inOut(u);
    const ang = as + delta * e;
    const rad = rs + (rd - rs) * e;
    if (moved || spec.extra) {
      out.ox = cx + rad * Math.cos(ang) - dx;
      out.oz = cz + rad * Math.sin(ang) - dz;
    }
    const mid = Math.sin(Math.PI * u);
    out.y += (spec.hop ? Math.abs(Math.sin(Math.PI * spec.hop * u)) : mid) * lift;
    if (spec.sink) out.y -= spec.sink * mid;
    if (spec.shrink) {
      const s = 1 - spec.shrink * mid;
      out.sx *= s;
      out.sy *= s;
      out.sz *= s;
    }
    // about the vertical axis a positive turn on screen (clockwise) is a negative angle
    out.ry += -(delta * e) * (spec.carry ?? 0) * (1 - smooth(0.55, 1, u)) + (spec.spinYaw ?? 0) * TAU * (1 - e) * dir;
    if (spec.tilt) {
      out.rx += spec.tilt * mid * Math.sin(ang);
      out.rz += -spec.tilt * mid * Math.cos(ang);
    }
    if (glow) out.glow = mid * 0.5;
  });
}

// ------------------------------------------------------------------ in-place and entrance animations

function posePlan(ctx: MotionContext, spec: PoseSpec): MotionPlan {
  const n = ctx.size;
  const i = ctx.idx;
  const k = cellScale(n);
  const [bx, bz] = cellXZ(i, n);
  const row = Math.floor(i / n);
  const col = i % n;
  const sign = hash(i + ctx.seq * 7, 80) > 0.5 ? 1 : -1;
  const phi = hash(i + ctx.seq * 5, 81) * Math.PI;
  let delay = staggerDelay(spec.stagger, ctx);
  const glowColor = spec.glow ?? "#ffffff";
  const squashDown = (out: Pose, b: number, amt = 0.16) => {
    const q = Math.sin(clamp01(b) * Math.PI) * amt;
    out.sy *= 1 - q;
    out.sx *= 1 + q * 0.5;
    out.sz *= 1 + q * 0.5;
  };
  const rollAbout = (out: Pose, ang: number, ax: number, az: number) => {
    out.rax = ax;
    out.raz = az;
    out.roll += ang;
  };

  switch (spec.anim) {
    case "wither": {
      const dur = 1.5;
      return plan(delay, dur, 0.62, glowColor, (a, out) => {
        const u = a / dur;
        const s = u < 0.45 ? 1 - 0.55 * smooth(0, 0.45, u) : 0.45 + 0.55 * outBack(smooth(0.45, 1, u), 1.6);
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.y += (s - 1) * CUBE_HALF;
        const shake = u < 0.5 ? 0.04 : 0;
        out.ox += Math.sin(a * 60 + i) * shake;
        out.oz += Math.cos(a * 53 + i * 2) * shake;
        out.rz += 0.25 * Math.sin(Math.PI * u) * sign;
        out.glow = 0.35 * Math.sin(Math.PI * u);
      });
    }
    case "toss": {
      const dur = 0.95;
      return plan(delay, dur, 0.4, glowColor, (a, out) => {
        const u = a / dur;
        out.y += 1.4 * Math.sin(Math.PI * u);
        rollAbout(out, TAU * (1 - inOut(u)) * sign, Math.cos(phi), Math.sin(phi));
        if (u > 0.85) squashDown(out, (u - 0.85) / 0.15);
        out.glow = 0.45 * Math.sin(Math.PI * u);
        if (u > 0.9) out.touchdown = true;
      });
    }
    case "boing": {
      const dur = 1.25;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        const w = Math.exp(-3 * u) * Math.sin(u * TAU * 3.2);
        out.sy *= 1 + 0.38 * w;
        out.sx *= 1 - 0.2 * w;
        out.sz *= 1 - 0.2 * w;
        out.y += Math.abs(Math.sin(u * TAU * 1.6)) * 0.55 * (1 - u);
        out.glow = 0.55 * (1 - u);
      });
    }
    case "marquee": {
      const dur = 1.0;
      return plan(delay, dur, 0.5, glowColor, (a, out) => {
        const u = a / dur;
        out.y += 0.55 * Math.sin(Math.PI * u);
        rollAbout(out, TAU * (1 - inOut(u)), 1, 0);
        out.glow = 0.9 * Math.sin(Math.PI * u);
      });
    }
    case "flicker": {
      const dur = 1.3;
      return plan(delay, dur, 0.78, glowColor, (a, out) => {
        const u = a / dur;
        const calm = 1 - smooth(0.7, 1, u);
        out.ry += Math.sin(a * 48 + i) * 0.35 * calm;
        out.ox += Math.sin(a * 41 + i * 3) * 0.04 * calm;
        const p = 1 + 0.06 * Math.sin(a * 38) * calm;
        out.sx *= p;
        out.sy *= p;
        out.sz *= p;
        out.glow = Math.floor(a * 22) % 2 === 0 ? 0.65 * calm : 0.1;
      });
    }
    case "drop": {
      const dur = 0.85;
      const high = 9;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        if (u < 0.62) {
          const p = u / 0.62;
          out.y += high * (1 - p * p);
          const rem = 1 - p;
          out.rx += Math.PI * 2 * rem * sign;
          out.ry += Math.PI * rem;
          out.sy *= 1 + 0.15 * p;
        } else {
          const b = (u - 0.62) / 0.38;
          out.touchdown = true;
          out.y += Math.abs(Math.sin(b * Math.PI * 2)) * (1 - b) * 0.4;
          squashDown(out, b / 0.4, 0.18);
          out.glow = 0.8 * (1 - b);
        }
      }, true);
    }
    case "rollin": {
      const dur = 0.95;
      const x0 = -(TRAY_HALF + 1.6) / k - bx;
      const turns = Math.max(1, Math.round(Math.abs(x0) / 3));
      return plan(delay, dur + 0.25, -1, glowColor, (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          settle(out, (a - dur) / 0.25, 0.1);
          return;
        }
        const u = a / dur;
        const e = outCubic(u);
        out.ox += x0 * (1 - e);
        out.y += 0.75 * Math.sin(Math.PI * Math.min(1, u * 1.1));
        rollAbout(out, -TAU * turns * (1 - e), 0, -1);
        const grow = smooth(0, 0.12, u);
        out.sx *= grow;
        out.sy *= grow;
        out.sz *= grow;
      }, true);
    }
    case "parade": {
      const dur = 1.1;
      const x0 = -(TRAY_HALF + 1.6) / k - bx;
      const steps = Math.max(2, Math.round(Math.abs(x0)));
      return plan(delay, dur + 0.25, -1, glowColor, (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          settle(out, (a - dur) / 0.25, 0.1);
          return;
        }
        const u = a / dur;
        out.ox += x0 * (1 - inOut(u));
        out.y += 0.4 * Math.abs(Math.sin(Math.PI * steps * u)) * (1 - u * 0.4);
        out.rz += 0.18 * Math.sin(Math.PI * steps * u * 2);
        const grow = smooth(0, 0.1, u);
        out.sx *= grow;
        out.sy *= grow;
        out.sz *= grow;
      }, true);
    }
    case "rise": {
      const dur = 0.95;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        out.y += -0.95 * (1 - outBack(u, 1.8));
        const s = 0.55 + 0.45 * outCubic(u);
        out.sx *= s;
        out.sz *= s;
        out.glow = 0.7 * Math.sin(Math.PI * Math.min(1, u * 1.1));
        if (u > 0.8) out.touchdown = true;
      });
    }
    case "dive": {
      const dur = 0.72;
      const side = hash(i + ctx.seq * 3, 82) > 0.5 ? 1 : -1;
      return plan(delay, dur + 0.3, -1, glowColor, (a, out) => {
        if (a >= dur) {
          const b = (a - dur) / 0.3;
          out.touchdown = true;
          settle(out, b, 0.16);
          out.glow = 0.9 * (1 - b);
          return;
        }
        const u = a / dur;
        const p = u * u;
        out.y += 8 * (1 - p);
        out.ox += side * 5 * (1 - p);
        out.oz += -4 * (1 - p);
        out.rz += 0.7 * (1 - u) * side;
        out.sy *= 1.2 - 0.2 * u;
      }, true);
    }
    case "rain": {
      const dur = 0.75;
      return plan(delay, dur + 0.3, -1, glowColor, (a, out) => {
        if (a >= dur) {
          const b = (a - dur) / 0.3;
          out.touchdown = true;
          settle(out, b, 0.12);
          out.glow = 0.7 * (1 - b);
          return;
        }
        const u = a / dur;
        out.y += 8 * (1 - u * u);
        out.sy *= 1.25 - 0.25 * u;
        out.sx *= 0.92 + 0.08 * u;
        out.sz *= 0.92 + 0.08 * u;
      }, true);
    }
    case "slither": {
      const dur = 1.15;
      const x0 = (row % 2 === 0 ? -1 : 1) * ((TRAY_HALF + 1.4) / k) - bx;
      return plan(delay, dur + 0.2, -1, glowColor, (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          settle(out, (a - dur) / 0.2, 0.06);
          return;
        }
        const u = a / dur;
        out.ox += x0 * (1 - smooth(0, 1, u));
        out.oz += 0.42 * Math.sin(u * TAU * 2.2) * (1 - u);
        out.ry += 0.6 * Math.cos(u * TAU * 2.2) * (1 - u);
        out.y += 0.1 * Math.abs(Math.sin(u * TAU * 2.2));
        out.glow = 0.3 * Math.sin(Math.PI * u);
        const grow = smooth(0, 0.1, u);
        out.sx *= grow;
        out.sy *= grow;
        out.sz *= grow;
      }, true);
    }
    case "echo": {
      // ripples spread from one cube chosen anew on every cast
      const total = n * n;
      const src = Math.floor(hash(ctx.seq, 9) * total);
      const [ex, ez] = cellXZ(src, n);
      delay = Math.hypot(bx - ex, bz - ez) * 0.11;
      const dur = 1.5;
      return plan(delay, dur, 0.28, glowColor, (a, out) => {
        const u = a / dur;
        const w = Math.sin(u * TAU * 3) * Math.pow(1 - u, 1.2);
        const s = 1 + 0.28 * w;
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.y += Math.abs(w) * 0.22;
        out.glow = 0.55 * Math.abs(w);
      });
    }
    case "mirrorspin": {
      const dur = 1.0;
      return plan(delay, dur, 0.5, glowColor, (a, out) => {
        const u = a / dur;
        out.ry += TAU * (1 - inOut(u)) * sign;
        out.y += 0.35 * Math.sin(Math.PI * u);
        out.glow = 0.7 * Math.sin(Math.PI * u);
      });
    }
    case "cheer": {
      const dur = 0.95;
      return plan(delay, dur, 0.38, glowColor, (a, out) => {
        const u = a / dur;
        if (u < 0.12) squashDown(out, u / 0.12, 0.2);
        out.y += 1.05 * Math.sin(Math.PI * smooth(0.1, 0.9, u));
        if (u > 0.88) squashDown(out, (u - 0.88) / 0.12, 0.2);
        out.glow = 0.6 * Math.sin(Math.PI * u);
        if (u > 0.9) out.touchdown = true;
      });
    }
    case "twitch": {
      const dur = 1.0;
      return plan(delay, dur, 0.45, glowColor, (a, out) => {
        const u = a / dur;
        const env = Math.sin(Math.PI * u);
        out.ox += Math.sin(a * 55 + i * 3) * 0.06 * env;
        out.oz += Math.cos(a * 47 + i) * 0.05 * env;
        out.rz += Math.sin(a * 70) * 0.25 * env;
        out.ry += TAU * (1 - inOut(u)) * sign;
        out.glow = 0.4 * env;
      });
    }
    case "wave": {
      const dur = 1.15;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        const env = Math.sin(Math.PI * u);
        out.rz += Math.sin(u * TAU * 2.5) * 0.5 * (1 - u);
        out.y += 0.4 * env;
        out.glow = 0.35 * env;
      });
    }
    case "portal": {
      const dur = 1.2;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        const mid = Math.sin(Math.PI * u);
        const s = 1 - 0.8 * Math.pow(mid, 0.8);
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ry += TAU * 2 * (1 - inOut(u));
        out.y += -0.15 * mid + (s - 1) * CUBE_HALF;
        out.glow = 0.9 * mid;
      });
    }
    case "portalrain": {
      const dur = 1.0;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        out.y += -0.5 * Math.sin(Math.PI * Math.min(1, u * 1.2));
        out.ry += TAU * (1 - inOut(u));
        if (u > 0.7) squashDown(out, (u - 0.7) / 0.3, 0.14);
        out.glow = 0.8 * Math.sin(Math.PI * Math.min(1, u * 1.3));
      });
    }
    case "wormhole": {
      const dur = 1.4;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        const env = Math.sin(Math.PI * u);
        const sy = 1 + 0.7 * Math.sin(u * TAU * 2) * env;
        out.sy *= sy;
        out.sx *= 1 / Math.sqrt(sy);
        out.sz *= 1 / Math.sqrt(sy);
        out.ry += TAU * 3 * (1 - inOut(u));
        out.y += 0.4 * env + (sy - 1) * CUBE_HALF;
        out.glow = 0.7 * env;
      });
    }
    case "materialize": {
      const dur = 1.0;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        const s = Math.max(0.001, outBack(u, 1.9));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ry += TAU * 2 * (1 - outCubic(u));
        out.y += (s - 1) * CUBE_HALF;
        out.glow = 0.85 * (1 - u);
        if (u > 0.9) out.touchdown = true;
      }, true);
    }
    case "cataclysm": {
      const dur = 1.15;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        out.y += 2.1 * Math.pow(Math.sin(Math.PI * u), 0.8);
        rollAbout(out, TAU * 2 * (1 - inOut(u)) * sign, Math.cos(phi), Math.sin(phi));
        out.ry += Math.PI * (1 - u) * sign;
        if (u > 0.88) {
          squashDown(out, (u - 0.88) / 0.12, 0.2);
          out.touchdown = true;
        }
        out.glow = 0.6 * Math.sin(Math.PI * u);
      });
    }
    case "plague": {
      const dur = 1.3;
      return plan(delay, dur, 0.55, glowColor, (a, out) => {
        const u = a / dur;
        const env = Math.sin(Math.PI * u);
        const s = 1 + 0.25 * Math.sin(u * TAU * 2) * env;
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ox += Math.sin(a * 44 + i) * 0.035 * env;
        out.rz += 0.15 * Math.sin(u * TAU * 3) * env;
        out.y += 0.12 * env;
        out.glow = 0.55 * env;
      });
    }
    case "mutate": {
      const dur = 1.1;
      return plan(delay, dur, 0.5, glowColor, (a, out) => {
        const u = a / dur;
        const env = Math.sin(Math.PI * u);
        out.sx *= 1 + 0.25 * Math.sin(u * TAU * 3) * env;
        out.sy *= 1 - 0.2 * Math.sin(u * TAU * 3) * env;
        out.sz *= 1 + 0.25 * Math.cos(u * TAU * 3) * env;
        out.y += 0.4 * env;
        out.ry += 0.5 * Math.sin(u * TAU * 2) * env;
        out.glow = 0.7 * env;
      });
    }
    case "gold": {
      const dur = 1.0;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        out.y += Math.abs(Math.sin(Math.PI * 2 * u)) * 0.6 * (1 - u * 0.5);
        if (u > 0.45) squashDown(out, (u - 0.45) / 0.15, 0.1);
        out.glow = 0.85 * (1 - u);
      });
    }
    case "revert": {
      const dur = 0.7;
      return plan(delay, dur, 0.3, glowColor, (a, out) => {
        const u = a / dur;
        out.y += 0.5 * Math.sin(Math.PI * u);
        rollAbout(out, TAU * (1 - inOut(u)), 1, 0);
        out.glow = 0.35 * Math.sin(Math.PI * u);
      });
    }
    case "reel": {
      const dur = 1.2;
      return plan(delay, dur, -1, glowColor, (a, out) => {
        const u = a / dur;
        out.ry += TAU * 2 * (1 - inOut(u)) * sign;
        out.y += 0.3 * Math.sin(Math.PI * u);
        out.glow = 0.6 * Math.sin(Math.PI * u);
      });
    }
  }
  return plan(0, 0.4, -1, glowColor, () => {});
}

// ------------------------------------------------------------------ public planners

/** The motion of a cube a spell moved or changed in place. Null when this flavor is not a cube motion. */
export function planFlight(ctx: MotionContext): MotionPlan | null {
  const spec = specFor(ctx.flavor);
  switch (spec.kind) {
    case "arc":
      return arcPlan(ctx, spec);
    case "belt":
      return beltPlan(ctx, spec);
    case "orbit":
      return orbitPlan(ctx, spec);
    case "pose":
      return posePlan(ctx, spec);
    default:
      return null;
  }
}

const ARRIVALS: ArriveKind[] = ["side", "sprout", "rain", "spin", "pop"];
const EXITS: ExitKind[] = ["bounce", "shrink", "suck", "launch", "squeeze"];

export interface ResizeContext {
  flavor: string | undefined;
  /** The square it stands on in the new tray. */
  idx: number;
  size: number;
  seq: number;
  fromSize: number;
  /** The square it stood on in the old tray (-1 for a cube that did not exist before). */
  fromIndex: number;
}

function resizeSpec(flavor: string | undefined): ResizeSpec {
  const spec = specFor(flavor);
  return spec.kind === "resize" ? spec : (FLAVORS.RESIZE as ResizeSpec);
}

/** A cube in a tray that was just resized: survivors slide to their square, new cubes come in. */
export function planArrival(ctx: ResizeContext): MotionPlan {
  const spec = resizeSpec(ctx.flavor);
  const kind: ArriveKind = spec.arrive === "random" ? ARRIVALS[Math.floor(hash(ctx.seq, 13) * ARRIVALS.length)] : spec.arrive;
  const { idx, size } = ctx;
  const k = cellScale(size);
  const [bx, bz] = cellXZ(idx, size);
  const row = Math.floor(idx / size);
  const col = idx % size;
  const mid = (size - 1) / 2;

  if (ctx.fromIndex >= 0) {
    // the same cube: it slides from where it stood on screen, swelling or shrinking to the new cell size
    const ratio = cellScale(ctx.fromSize) / k;
    const [fx, fz] = cellXZ(ctx.fromIndex, ctx.fromSize);
    const x0 = fx * ratio - bx;
    const z0 = fz * ratio - bz;
    const delay = hash(idx, 73) * 0.1;
    const dur = 0.95;
    const land = 0.26;
    return plan(delay, dur + land, -1, "#ffffff", (a, out) => {
      if (a >= dur) {
        out.touchdown = true;
        settle(out, (a - dur) / land, 0.1 / k, kind === "sprout" ? 0.12 : 0);
        return;
      }
      const u = a / dur;
      const e = inOut(u);
      const m = ratio + (1 - ratio) * e;
      out.ox = x0 * (1 - e);
      out.oz = z0 * (1 - e);
      out.sx = out.sy = out.sz = m;
      out.y = Math.sin(Math.PI * u) * 0.45 + CUBE_HALF * (m - 1);
      if (kind === "spin") out.ry = TAU * (1 - e);
    });
  }

  // a cube that did not exist before
  const ring = Math.max(Math.abs(row - mid), Math.abs(col - mid));
  const randomDelay = hash(idx + ctx.seq * 5, 74);
  switch (kind) {
    case "sprout": {
      const dur = 0.95;
      const delay = (ring / Math.max(1, mid)) * 0.55 + randomDelay * 0.15;
      return plan(delay, dur + 0.1, -1, "#ffe9a8", (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          return;
        }
        const u = a / dur;
        out.y += -0.95 * (1 - outBack(u, 1.9));
        const s = 0.5 + 0.5 * outCubic(u);
        out.sx *= s;
        out.sz *= s;
        out.glow = 0.5 * Math.sin(Math.PI * Math.min(1, u * 1.2));
      }, true);
    }
    case "rain": {
      const dur = 0.8;
      const delay = (row / Math.max(1, size - 1)) * 0.7 + randomDelay * 0.2;
      return plan(delay, dur + 0.3, -1, "#cfe6ff", (a, out) => {
        if (a >= dur) {
          const b = (a - dur) / 0.3;
          out.touchdown = true;
          settle(out, b, 0.14);
          return;
        }
        const u = a / dur;
        out.y += 9 * (1 - u * u);
        out.sy *= 1.2 - 0.2 * u;
        out.ry += Math.PI * (1 - u);
      }, true);
    }
    case "spin": {
      const dur = 0.9;
      return plan(randomDelay * 0.55, dur + 0.2, -1, "#ffe9a8", (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          settle(out, (a - dur) / 0.2, 0.1);
          return;
        }
        const u = a / dur;
        const s = Math.max(0.001, outBack(u, 1.7));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ry += TAU * 2 * (1 - outCubic(u));
        out.y += (s - 1) * CUBE_HALF;
        out.glow = 0.5 * (1 - u);
      }, true);
    }
    case "pop": {
      const dur = 0.5;
      return plan(randomDelay * 0.35, dur + 0.1, -1, "#ffffff", (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          return;
        }
        const u = a / dur;
        const s = Math.max(0.001, outBack(u, 2.4));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.y += (s - 1) * CUBE_HALF;
        out.glow = 0.4 * (1 - u);
      }, true);
    }
    default: {
      // side: the cube waits beyond the nearest edge of the tray, down on the table, and rolls in over the rim
      const dur = 1.0;
      const land = 0.26;
      const reach = (TRAY_HALF + 2.3) / k;
      const toLeft = col;
      const toRight = size - 1 - col;
      const toTop = row;
      const toBottom = size - 1 - row;
      const nearest = Math.min(toLeft, toRight, toTop, toBottom);
      let x0 = 0;
      let z0 = 0;
      if (nearest === toLeft) x0 = -reach - bx;
      else if (nearest === toRight) x0 = reach - bx;
      else if (nearest === toTop) z0 = -reach - bz;
      else z0 = reach - bz;
      const delay = nearest * 0.055 + randomDelay * 0.14;
      return plan(delay, dur + land, -1, "#ffffff", (a, out) => {
        if (a >= dur) {
          out.touchdown = true;
          settle(out, (a - dur) / land, 0.1 / k);
          return;
        }
        const u = a / dur;
        const slide = smooth(0, 0.85, u);
        const m = 0.3 + 0.7 * outCubic(u);
        out.ox = x0 * (1 - slide);
        out.oz = z0 * (1 - slide);
        out.sx = out.sy = out.sz = m;
        const table = (-0.42 / k) * (1 - smooth(0, 0.3, u));
        out.y = table + (0.9 / k) * Math.sin(Math.PI * u) + CUBE_HALF * (m - 1);
        const roll = (1 - inOut(u)) * TAU * 0.75;
        if (Math.abs(x0) > Math.abs(z0)) rollAbout2(out, x0 > 0 ? roll : -roll, 0, -1);
        else rollAbout2(out, z0 > 0 ? roll : -roll, 1, 0);
      }, true);
    }
  }
}

function rollAbout2(out: Pose, ang: number, ax: number, az: number): void {
  out.rax = ax;
  out.raz = az;
  out.roll += ang;
}

/** The slowest a leaving cube can take, delay included: the scene stops drawing the leaving cubes after this. */
export const MAX_EXIT_SECONDS = 2.8;

export interface ExitContext {
  flavor: string | undefined;
  /** The square it stood on in the old tray. */
  idx: number;
  /** The old tray's size. */
  size: number;
  seq: number;
}

/** A cube a shrinking tray no longer has room for. */
export function planExit(ctx: ExitContext): MotionPlan {
  const spec = resizeSpec(ctx.flavor);
  const kind: ExitKind = spec.exit === "random" ? EXITS[Math.floor(hash(ctx.seq, 17) * EXITS.length)] : spec.exit;
  const { idx, size } = ctx;
  const k = cellScale(size);
  const [bx, bz] = cellXZ(idx, size);
  const row = Math.floor(idx / size);
  const col = idx % size;
  const mid = (size - 1) / 2;
  const vx = col - mid;
  const vz = row - mid;
  const len = Math.hypot(vx, vz) || 1;
  const depth = Math.min(row, col, size - 1 - row, size - 1 - col);
  const sign = hash(idx, 78) > 0.5 ? 1 : -1;
  const rand = hash(idx + ctx.seq * 5, 76);

  switch (kind) {
    case "shrink": {
      const dur = 1.0;
      return plan(rand * 0.35, dur, -1, "#8fe8ff", (a, out) => {
        const u = a / dur;
        const s = Math.max(0.001, 1 - smooth(0.1, 0.85, u));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ry += TAU * 1.5 * u * sign;
        out.y += 0.5 * Math.sin(Math.PI * Math.min(1, u * 1.5)) * (1 - u) + (s - 1) * CUBE_HALF;
        out.glow = 0.8 * Math.sin(Math.PI * u);
      });
    }
    case "suck": {
      const dur = 1.1;
      const edge = 1 - Math.hypot(row - mid, col - mid) / (Math.hypot(mid, mid) || 1);
      return plan(edge * 0.35 + rand * 0.1, dur, -1, "#c9b8ff", (a, out) => {
        const u = a / dur;
        const e = u * u;
        out.ox = -bx * e;
        out.oz = -bz * e;
        const s = Math.max(0.001, 1 - smooth(0.3, 1, u));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.ry += TAU * u * sign;
        out.y += 0.3 * Math.sin(Math.PI * u) + (s - 1) * CUBE_HALF;
        out.glow = 0.5 * Math.sin(Math.PI * u);
      });
    }
    case "launch": {
      const dur = 1.3;
      return plan(rand * 0.3, dur, -1, "#ffe9a8", (a, out) => {
        const u = a / dur;
        out.y += 14 * Math.pow(u, 2.2);
        out.ox += (vx / len) * 2.5 * u;
        out.oz += (vz / len) * 2.5 * u;
        out.rx += TAU * 1.2 * u * sign;
        out.rz += TAU * 0.8 * u;
        const s = Math.max(0.001, 1 - smooth(0.7, 1, u));
        out.sx *= s;
        out.sy *= s;
        out.sz *= s;
        out.glow = 0.4 * u;
      });
    }
    case "squeeze": {
      const dur = 1.1;
      const reach = (TRAY_HALF + 1.8) / k;
      return plan(depth * 0.04 + rand * 0.12, dur, -1, "#ffffff", (a, out) => {
        const u = a / dur;
        const flat = smooth(0, 0.35, u);
        out.sy *= 1 - 0.88 * flat;
        out.sx *= 1 + 0.35 * flat;
        out.sz *= 1 + 0.35 * flat;
        out.y += -0.43 * 0.88 * flat;
        const slide = smooth(0.25, 1, u);
        out.ox = ((vx / len) * reach - bx) * slide;
        out.oz = ((vz / len) * reach - bz) * slide;
        const s = Math.max(0.001, 1 - smooth(0.8, 1, u));
        out.sx *= s;
        out.sz *= s;
      });
    }
    default: {
      // bounce: out over the rim, tumbling, down onto the table, shrinking away
      const dur = 1.6;
      const reach = (TRAY_HALF + 2.0 + hash(idx, 75) * 1.8) / k;
      const dx = (vx / len) * reach - bx;
      const dz = (vz / len) * reach - bz;
      const amp = (1.3 + hash(idx, 77) * 0.6) / k;
      return plan(depth * 0.05 + hash(idx, 76) * 0.12, dur, -1, "#ffffff", (a, out) => {
        const u = a / dur;
        const prog = 1 - Math.pow(1 - u, 1.7);
        out.ox = dx * prog;
        out.oz = dz * prog;
        const m = Math.max(0.001, 1 - smooth(0.8, 1, u));
        out.sx = out.sy = out.sz = m;
        const bounce = Math.abs(Math.sin(u * Math.PI * 3)) * amp * Math.pow(1 - u, 0.7);
        const table = (-0.42 / k) * smooth(0.34, 0.5, u);
        out.y = bounce + table + CUBE_HALF * (m - 1);
        out.rx = u * TAU * 1.5 * sign;
        out.rz = u * TAU * 0.8;
      });
    }
  }
}
