/**
 * Page transition controller ("the dice wall").
 *
 * A wall of lettered dice rains down over the screen (cover), the screen underneath changes while it is hidden,
 * then the dice tumble away (reveal). This file is only the tiny state machine, so the store and App can import it
 * without pulling in three.js. The 3D drawing lives in `DiceWallLayer.tsx`, which loads lazily and switches the
 * controller on once it is ready. Until then (or with reduced motion, or without WebGL) every call is a no-op and
 * the app changes screens instantly, exactly as before.
 */
import { isArenaReady } from "./arenaReady";

export type TransitionPhase = "idle" | "covering" | "covered" | "revealing";

/** Which show is running: the dice wall (changing screens) or the spellbook's page storm. */
export type TransitionKind = "dice" | "grimoire";

export interface TransitionSnapshot {
  phase: TransitionPhase;
  /** Letters spelled in gold across the middle of the wall (what is coming next). */
  word: string;
  /** Which layer draws this transition. */
  kind: TransitionKind;
  /** Changes on every phase change; the layer restarts its clock from it. */
  seq: number;
  /** The wall was put up at once (a screen change nobody asked for), so there is no falling animation. */
  instant: boolean;
}

/** A transition never traps the player: if nothing lifts the wall in time it lifts itself. */
const SAFETY_MS = 6000;
/** How long the gold word is held once the wall is complete (so it can be read). */
const MIN_HOLD_MS = 380;

export interface SettleOptions {
  /** Entering the 3D arena for the first time: keep the wall up until the tray has painted. */
  waitForArena?: boolean;
}

const enabledKinds = new Set<TransitionKind>();
let snap: TransitionSnapshot = { phase: "idle", word: "ARCANE", seq: 0, instant: false, kind: "dice" };
let waiters: Array<() => void> = [];
let safety: ReturnType<typeof setTimeout> | null = null;
let tryTimer: ReturnType<typeof setTimeout> | null = null;
let wantReveal = false;
let forceReveal = false;
let settleOpts: SettleOptions = {};
let coveredAt = 0;
const listeners = new Set<() => void>();

function set(phase: TransitionPhase, patch: Partial<TransitionSnapshot> = {}) {
  snap = { ...snap, ...patch, phase, seq: snap.seq + 1 };
  if (phase === "covered") coveredAt = performance.now();
  listeners.forEach((l) => l());
}

function flushWaiters() {
  const w = waiters;
  waiters = [];
  w.forEach((r) => r());
}

function clearTimers() {
  if (safety) clearTimeout(safety);
  if (tryTimer) clearTimeout(tryTimer);
  safety = null;
  tryTimer = null;
}

function tryReveal() {
  tryTimer = null;
  if (!wantReveal || snap.phase !== "covered") return;
  if (!forceReveal) {
    const held = performance.now() - coveredAt;
    if (held < MIN_HOLD_MS) {
      tryTimer = setTimeout(tryReveal, MIN_HOLD_MS - held);
      return;
    }
    if (settleOpts.waitForArena && !isArenaReady()) {
      tryTimer = setTimeout(tryReveal, 60);
      return;
    }
  }
  wantReveal = false;
  forceReveal = false;
  clearTimers();
  set("revealing");
}

function armSafety() {
  if (safety) clearTimeout(safety);
  safety = setTimeout(() => {
    safety = null;
    wantReveal = true;
    forceReveal = true;
    flushWaiters();
    tryReveal();
  }, SAFETY_MS);
}

function begin(phase: "covering" | "covered", word: string, instant: boolean, kind: TransitionKind) {
  // a different show is taking over: whoever was waiting on the old one must not be left hanging
  if (snap.phase !== "idle" && snap.kind !== kind) flushWaiters();
  wantReveal = false;
  forceReveal = false;
  settleOpts = {};
  set(phase, { word, instant, kind });
  armSafety();
}

export const pageTransition = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): TransitionSnapshot {
    return snap;
  },

  /** A layer calls this once its textures and shaders are ready (and motion is allowed). */
  setEnabled(value: boolean, kind: TransitionKind = "dice") {
    if (value) enabledKinds.add(kind);
    else enabledKinds.delete(kind);
    if (!value && snap.phase !== "idle" && snap.kind === kind) {
      clearTimers();
      wantReveal = false;
      flushWaiters();
      set("idle", { instant: false });
    }
  },

  isEnabled(kind: TransitionKind = "dice") {
    return enabledKinds.has(kind);
  },

  /** Drops whatever is showing at once (a screen change arrived that the running show cannot cover). */
  abort() {
    if (snap.phase === "idle") return;
    clearTimers();
    wantReveal = false;
    forceReveal = false;
    flushWaiters();
    set("idle", { instant: false });
  },

  isActive() {
    return snap.phase !== "idle";
  },

  /** Drops the wall over the current screen. Resolves once it is fully covered (immediately when disabled). */
  cover(word: string, kind: TransitionKind = "dice"): Promise<void> {
    if (!enabledKinds.has(kind)) return Promise.resolve();
    if (snap.phase !== "idle" && snap.kind !== kind) {
      // never join another show's cover: drop it and start this one clean
      clearTimers();
      wantReveal = false;
      forceReveal = false;
      flushWaiters();
      set("idle", { instant: false });
    }
    if (snap.phase === "covered") {
      wantReveal = false;
      return Promise.resolve();
    }
    if (snap.phase === "covering") return new Promise((resolve) => waiters.push(resolve));
    if (snap.phase === "revealing") {
      // a new screen change arrived while the last wall was still leaving: put it back at once
      begin("covered", word, true, kind);
      return Promise.resolve();
    }
    const done = new Promise<void>((resolve) => waiters.push(resolve));
    begin("covering", word, false, kind);
    return done;
  },

  /** For a screen change nobody asked for (the host started the match): the wall is simply there. */
  instantCover(word: string) {
    if (!enabledKinds.has("dice")) return;
    if (snap.phase !== "idle" && snap.kind !== "dice") this.abort();
    if (snap.phase !== "idle" && snap.phase !== "revealing") return;
    begin("covered", word, true, "dice");
  },

  /** The screen underneath is now the final one: lift the wall as soon as it has been held long enough. */
  settle(opts: SettleOptions = {}) {
    if (snap.phase === "idle") return;
    settleOpts = opts;
    wantReveal = true;
    if (snap.phase === "covered" && !tryTimer) tryReveal();
  },

  /** Layer: every die has landed. */
  coverDone() {
    if (snap.phase !== "covering") return;
    set("covered");
    flushWaiters();
    if (wantReveal) tryReveal();
  },

  /** Layer: every die has left. */
  revealDone() {
    if (snap.phase !== "revealing") return;
    clearTimers();
    set("idle", { instant: false });
  },
};

/** Playback speed of the wall (1 = normal). Only tests turn it down, to look at single frames. */
export const wallTiming = { scale: 1 };

/** What the wall spells, by where the player is heading. */
export const WALL_WORDS = {
  title: "ARCANE",
  lobby: "GATHER",
  arena: "FIGHT",
} as const;
