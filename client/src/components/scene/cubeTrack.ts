/**
 * A tiny shared board between the cubes and the spell effects, so the two can react to each other:
 *
 *  - every cube that is moving in a spell's choreography publishes where it is (in tray space) and how fast, so the
 *    effects can shed sparks from it, puff where it lands and follow it with an accent;
 *  - a big effect (a breath of fire sweeping across the tray, a shock ring, a whirlpool) publishes its "front", and
 *    every cube the front passes over hops, tilts away and glows in the effect's colour.
 *
 * Plain mutable objects, no React: written and read inside useFrame so nothing allocates per frame.
 */

export interface CubeTrack {
  /** Tray-space position of the cube centre. */
  x: number;
  y: number;
  z: number;
  /** Tray units per second. */
  speed: number;
  /** 0..1 flash of the spell's colour on the cube. */
  glow: number;
  color: string;
  /** Epoch ms of the last frame this cube was moving; a track older than a few frames is stale. */
  stamp: number;
  /** Epoch ms of the last touchdown (0 = never). */
  landedAt: number;
  /** Cube edge in tray units, so trails scale with the cube. */
  size: number;
}

const tracks = new Map<number, CubeTrack>();

/** Called by a cube every frame it moves. */
export function publishTrack(
  idx: number,
  x: number,
  y: number,
  z: number,
  glow: number,
  color: string,
  size: number,
  now: number,
  dt: number,
  landed: boolean
): void {
  let t = tracks.get(idx);
  if (!t) {
    t = { x, y, z, speed: 0, glow: 0, color, stamp: now, landedAt: 0, size };
    tracks.set(idx, t);
  } else if (dt > 0) {
    const dx = x - t.x;
    const dz = z - t.z;
    const dy = y - t.y;
    t.speed = Math.sqrt(dx * dx + dy * dy + dz * dz) / dt;
  }
  t.x = x;
  t.y = y;
  t.z = z;
  t.glow = glow;
  t.color = color;
  t.size = size;
  t.stamp = now;
  if (landed) t.landedAt = now;
}

/** A cube that stopped moving (or is gone). */
export function clearTrack(idx: number): void {
  tracks.delete(idx);
}

export function liveTracks(): ReadonlyMap<number, CubeTrack> {
  return tracks;
}

/** The track of a cube that is moving right now, or undefined. */
export function trackOf(idx: number, now: number): CubeTrack | undefined {
  const t = tracks.get(idx);
  return t && now - t.stamp < 160 ? t : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// The front of a big effect
// ---------------------------------------------------------------------------------------------------------------

export type FrontKind = "sweep" | "ring" | "pull";

export interface EffectFront {
  kind: FrontKind;
  /** Which burst owns the front (so a finished burst can clear only its own). */
  owner: string;
  /** Tray-space centre: the head of a sweep, or the middle a ring grows from. */
  x: number;
  z: number;
  /** Unit heading of a sweep. */
  dx: number;
  dz: number;
  /** Reach of a sweep head, or the radius of a ring/pull. */
  radius: number;
  /** Half the width of the band a ring or pull pushes on. */
  band: number;
  /** 0..1 strength (softer for an echo of my own cast). */
  power: number;
  color: string;
  /** Epoch ms the front is live until. */
  until: number;
}

const FRONT: EffectFront = {
  kind: "sweep",
  owner: "",
  x: 0,
  z: 0,
  dx: 1,
  dz: 0,
  radius: 0,
  band: 0.9,
  power: 0,
  color: "#ffffff",
  until: 0,
};

export function getFront(): EffectFront {
  return FRONT;
}

export function setFront(f: Partial<EffectFront> & { owner: string }): void {
  Object.assign(FRONT, f);
}

export function clearFront(owner: string): void {
  if (FRONT.owner === owner) FRONT.until = 0;
}

export interface FrontPush {
  /** 0..1 how strongly the front is on this cube right now. */
  k: number;
  /** Tray-space push direction (unit) the cube is shoved along. */
  px: number;
  pz: number;
}

const OUT: FrontPush = { k: 0, px: 0, pz: 0 };

/** How much a cube at a tray-space spot feels the front. The returned object is reused: read it at once. */
export function feelFront(x: number, z: number, now: number): FrontPush {
  OUT.k = 0;
  if (FRONT.until <= now || FRONT.power <= 0) return OUT;
  const rx = x - FRONT.x;
  const rz = z - FRONT.z;
  const d = Math.hypot(rx, rz);
  if (FRONT.kind === "sweep") {
    // a head with a long wake: strongest right at the head, still felt a little behind it
    const along = rx * FRONT.dx + rz * FRONT.dz;
    const across = Math.abs(-rx * FRONT.dz + rz * FRONT.dx);
    const reach = FRONT.radius;
    const ahead = along > 0 ? along / (reach * 0.55) : -along / (reach * 1.15);
    const side = across / (reach * 0.9);
    const k = Math.max(0, 1 - Math.hypot(ahead, side));
    OUT.k = k * k * (3 - 2 * k) * FRONT.power;
    OUT.px = FRONT.dx;
    OUT.pz = FRONT.dz;
    return OUT;
  }
  const off = Math.abs(d - FRONT.radius);
  const k = Math.max(0, 1 - off / FRONT.band);
  OUT.k = k * k * (3 - 2 * k) * FRONT.power;
  const sign = FRONT.kind === "pull" ? -1 : 1;
  OUT.px = d > 1e-4 ? (rx / d) * sign : 0;
  OUT.pz = d > 1e-4 ? (rz / d) * sign : 0;
  return OUT;
}
