import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { VfxBurst } from "../../store/gameStore";
import { REST_Y, TOP_Y, easeOutCubic, getActiveTraySize, hash01, tilePos } from "./constants";
import { SHEET_LOOK, SHEET_REACH, burstArtFor, type BurstSheetName, type CardBurstArt, type SheetReach } from "@wordfactory/shared";
import { clearFront, getFront, liveTracks, type FrontKind } from "./cubeTrack";
import { prefersReducedMotion } from "./cubeMotion";
import { Flipbook, preloadSheets, type SheetName } from "./Flipbook";
import { HARSH_VFX, burstTone } from "./vfxHostility";

/**
 * Signature 3D spell geometry that lives INSIDE the tray group, so bolts, meteors and
 * blasts rotate / mirror with the board and always land on the right cubes.
 *
 * One <pointLight> stays mounted for the whole session (intensity 0 when idle) so firing
 * a spell never changes the scene light count and never triggers a shader recompile hitch.
 */

const DUMMY = new THREE.Object3D();
const UP = new THREE.Vector3(0, 1, 0);

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

// Shared, never-disposed unit geometries
const SHOCK_GEO = new THREE.PlaneGeometry(1.4, 1.4);
const CIRCLE_GEO = new THREE.CircleGeometry(0.5, 24);
const SPHERE_GEO = new THREE.SphereGeometry(0.5, 18, 14);
const OCTA_GEO = new THREE.OctahedronGeometry(1, 0);
const BOX_GEO = new THREE.BoxGeometry(1, 1, 1);

type Disposable = { dispose: () => void };

function glowMat(color: string, opacity = 0, side: THREE.Side = THREE.FrontSide) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side,
  });
}

function solidMat(color: string, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 1,
    toneMapped: false,
  });
}

let softTexCache: THREE.CanvasTexture | null = null;
/** Soft radial falloff used by every glow, fireball and smoke puff so nothing has a hard disc edge. */
function softTexture(): THREE.CanvasTexture {
  if (softTexCache) return softTexCache;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.22, "rgba(255,255,255,0.7)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.2)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  softTexCache = tex;
  return tex;
}

/**
 * Painted, transparent effect sprites (client/public/vfx, made with Nano Banana 3).
 * A texture starts with no image, which samples as fully transparent, so an
 * effect fired before its file arrives shows nothing instead of a white quad.
 */
type PaintedName =
  | "fire" | "smoke" | "sparks" | "flare" | "lightning" | "ice"
  | "frostmist" | "shockwave" | "rune" | "rays" | "void" | "glitch";

const paintedCache = new Map<PaintedName, THREE.Texture>();
function painted(name: PaintedName): THREE.Texture {
  let tex = paintedCache.get(name);
  if (!tex) {
    tex = new THREE.Texture();
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    paintedCache.set(name, tex);
    if (typeof Image !== "undefined") {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        tex!.image = img;
        tex!.needsUpdate = true;
      };
      img.src = `/vfx/${name}.webp`;
    }
  }
  return tex;
}
if (typeof window !== "undefined") {
  for (const n of ["fire", "smoke", "sparks", "flare", "frostmist", "rune", "void", "shockwave"] as PaintedName[]) painted(n);
}

const WHITE = new THREE.Color("#ffffff");

/** Ground shockwave: the painted ring, tinted lightly, normal-blended so it never blows out to white on the cream cubes. */
function shockMat(color: string) {
  return new THREE.MeshBasicMaterial({
    map: painted("shockwave"),
    color: new THREE.Color(color).lerp(WHITE, 0.6),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
}

function spriteMat(color: string, additive: boolean, opacity = 0, art?: PaintedName) {
  // A painted sprite carries its own colours, so the tint only nudges it
  const tint = art ? new THREE.Color(color).lerp(WHITE, 0.7) : new THREE.Color(color);
  return new THREE.SpriteMaterial({
    map: art ? painted(art) : softTexture(),
    color: tint,
    transparent: true,
    opacity,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    depthWrite: false,
    toneMapped: false,
  });
}

/** Deterministic PRNG (mulberry32) seeded from a string so every client sees the same bolt shapes. */
function seeded(str: string, salt = 0) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Struck tiles from the server, or `fallback` seeded-random tiles when none were reported. */
function pickTiles(burst: VfxBurst, max: number, fallback = 3): number[] {
  // The tray may be anything from 2x2 to 10x10 while a chaos relic is on it
  const count = getActiveTraySize() ** 2;
  const fromServer = Array.from(
    new Set(
      (burst.affectedTiles ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < count)
    )
  ).slice(0, max);
  if (fromServer.length > 0) return fromServer;
  const r = seeded(burst.id, 7);
  const pool = Array.from({ length: count }, (_, i) => i);
  const out: number[] = [];
  while (out.length < Math.min(fallback, max)) {
    out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  }
  return out;
}

function tileXZ(idx: number) {
  const [x, , z] = tilePos(idx);
  return { x, z };
}

function jagged(
  r: () => number,
  from: THREE.Vector3,
  to: THREE.Vector3,
  segs: number,
  amp: number
): THREE.Vector3[] {
  const pts = [from.clone()];
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    const p = from.clone().lerp(to, t);
    const a = amp * (1 - t * 0.7);
    p.x += (r() - 0.5) * 2 * a;
    p.z += (r() - 0.5) * 2 * a;
    p.y += (r() - 0.5) * a * 0.35;
    pts.push(p);
  }
  pts.push(to.clone());
  return pts;
}

function tube(points: THREE.Vector3[], radius: number) {
  const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0);
  return new THREE.TubeGeometry(curve, Math.max(10, points.length * 4), radius, 5, false);
}

function mergeAndFree(geos: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return merged ?? new THREE.BufferGeometry();
}

function useDispose(items: Disposable[]) {
  useEffect(
    () => () => {
      items.forEach((d) => d.dispose());
    },
    [items]
  );
}

interface EffectProps {
  burst: VfxBurst;
  /** 1 when the spell hit me, <1 when I cast it (projected echo of the attack). */
  power: number;
}

const ageOf = (burst: VfxBurst) => (Date.now() - burst.createdAt) / 1000;

// =====================================================================================
// LIGHTNING: 3 jagged branching bolts from y=9.5 + a horizontal arc between struck cubes
// =====================================================================================
function LightningEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const boltGroups = useRef<(THREE.Group | null)[]>([]);
  const variantGroups = useRef<(THREE.Group | null)[]>([]);
  const arcVariants = useRef<(THREE.Group | null)[]>([]);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const flashes = useRef<(THREE.Sprite | null)[]>([]);

  const built = useMemo(() => {
    const tiles = pickTiles(burst, 3, 3);
    const r = seeded(burst.id, 1);
    const glowColors = ["#38e8ff", "#ffd45a", "#7dd3fc"];
    const disposables: Disposable[] = [];

    const bolts = tiles.map((idx, i) => {
      const { x, z } = tileXZ(idx);
      const target = new THREE.Vector3(x, TOP_Y + 0.02, z);
      const variants = [0, 1].map(() => {
        const from = new THREE.Vector3(x + (r() - 0.5) * 1.6, 9.5, z + (r() - 0.5) * 1.6);
        const main = jagged(r, from, target, 10, 0.5);
        const coreGeos = [tube(main, 0.016)];
        const glowGeos = [tube(main, 0.048)];
        const haloGeos = [tube(main, 0.13)];
        for (const k of [3, 6]) {
          const s = main[k];
          const e = new THREE.Vector3(
            s.x + (r() - 0.5) * 2.6,
            s.y - 2.2 - r() * 1.6,
            s.z + (r() - 0.5) * 2.6
          );
          const br = jagged(r, s, e, 5, 0.3);
          coreGeos.push(tube(br, 0.01));
          glowGeos.push(tube(br, 0.03));
          haloGeos.push(tube(br, 0.075));
        }
        const v = {
          core: mergeAndFree(coreGeos),
          glow: mergeAndFree(glowGeos),
          halo: mergeAndFree(haloGeos),
        };
        disposables.push(v.core, v.glow, v.halo);
        return v;
      });
      const coreMat = solidMat("#ffffff", 0);
      const glowM = glowMat(glowColors[i % glowColors.length]);
      const haloM = glowMat(glowColors[i % glowColors.length]);
      const ringMat = shockMat(glowColors[i % glowColors.length]);
      const flashMat = spriteMat("#dff6ff", true, 0, "flare");
      disposables.push(coreMat, glowM, haloM, ringMat, flashMat);
      return { x, z, variants, coreMat, glowM, haloM, ringMat, flashMat };
    });

    // Horizontal electric arc hopping between the struck cubes
    const arcMatCore = solidMat("#ffffff", 0);
    const arcMatGlow = glowMat("#38e8ff");
    disposables.push(arcMatCore, arcMatGlow);
    const arcVariantGeos = [0, 1].map(() => {
      const hops: THREE.Vector3[] = [];
      const tops = tiles.map((idx) => {
        const { x, z } = tileXZ(idx);
        return new THREE.Vector3(x, TOP_Y + 0.4, z);
      });
      for (let h = 0; h < tops.length - 1; h++) {
        const seg = jagged(r, tops[h], tops[h + 1], 7, 0.2);
        hops.push(...(h === 0 ? seg : seg.slice(1)));
      }
      if (hops.length < 2) return null;
      const v = { core: tube(hops, 0.026), glow: tube(hops, 0.085) };
      disposables.push(v.core, v.glow);
      return v;
    });

    return { bolts, arcVariantGeos, arcMatCore, arcMatGlow, disposables };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 1.3;
    if (!g.visible) return;

    built.bolts.forEach((b, i) => {
      const local = age - i * 0.09;
      const grp = boltGroups.current[i];
      if (grp) {
        const life = 0.62;
        const on = local >= 0 && local < life && Math.floor(local * 38) % 6 !== 4;
        grp.visible = on;
        if (on) {
          const v = Math.floor(local * 26) % 2;
          const a = variantGroups.current[i * 2];
          const c = variantGroups.current[i * 2 + 1];
          if (a) a.visible = v === 0;
          if (c) c.visible = v === 1;
          const fade = 1 - local / life;
          b.coreMat.opacity = (0.6 + 0.4 * fade) * power;
          b.glowM.opacity = 0.5 * (0.4 + 0.6 * fade) * power;
          b.haloM.opacity = 0.13 * (0.4 + 0.6 * fade) * power;
        }
      }
      const ring = rings.current[i];
      const flash = flashes.current[i];
      const rl = local;
      if (ring) {
        ring.visible = rl >= 0 && rl < 0.5;
        if (ring.visible) {
          ring.scale.setScalar(0.7 + easeOutCubic(rl / 0.5) * 2.3);
          b.ringMat.opacity = (1 - rl / 0.5) * 0.6 * power;
        }
      }
      if (flash) {
        flash.visible = rl >= 0 && rl < 0.28 && Math.floor(rl * 40) % 5 !== 3;
        if (flash.visible) {
          flash.scale.setScalar(1.4 + (rl / 0.28) * 1.4);
          b.flashMat.opacity = (1 - rl / 0.28) * power;
        }
      }
    });

    const arcOn = age >= 0.14 && age < 0.62 && Math.floor(age * 34) % 5 !== 2;
    built.arcVariantGeos.forEach((v, vi) => {
      const grp = arcVariants.current[vi];
      if (!grp) return;
      grp.visible = arcOn && v !== null && Math.floor(age * 22) % 2 === vi;
    });
    const arcFade = 1 - clamp01((age - 0.14) / 0.48);
    built.arcMatCore.opacity = (0.5 + 0.5 * arcFade) * power;
    built.arcMatGlow.opacity = 0.5 * arcFade * power;
  });

  return (
    <group ref={root} visible={false}>
      {built.bolts.map((b, i) => (
        <group
          key={i}
          ref={(el) => {
            boltGroups.current[i] = el;
          }}
          visible={false}
        >
          {b.variants.map((v, vi) => (
            <group
              key={vi}
              ref={(el) => {
                variantGroups.current[i * 2 + vi] = el;
              }}
            >
              <mesh geometry={v.core} material={b.coreMat} raycast={() => null} />
              <mesh geometry={v.glow} material={b.glowM} raycast={() => null} />
              <mesh geometry={v.halo} material={b.haloM} raycast={() => null} />
            </group>
          ))}
        </group>
      ))}
      {built.bolts.map((b, i) => (
        <group key={`i${i}`}>
          <mesh
            ref={(el) => {
              rings.current[i] = el;
            }}
            geometry={SHOCK_GEO}
            material={b.ringMat}
            position={[b.x, TOP_Y + 0.05, b.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            visible={false}
            raycast={() => null}
          />
          <sprite
            ref={(el) => {
              flashes.current[i] = el;
            }}
            material={b.flashMat}
            position={[b.x, TOP_Y + 0.3, b.z]}
            visible={false}
            raycast={() => null}
          />
        </group>
      ))}
      {built.arcVariantGeos.map((v, vi) =>
        v ? (
          <group
            key={`a${vi}`}
            ref={(el) => {
              arcVariants.current[vi] = el;
            }}
            visible={false}
          >
            <mesh geometry={v.core} material={built.arcMatCore} raycast={() => null} />
            <mesh geometry={v.glow} material={built.arcMatGlow} raycast={() => null} />
          </group>
        ) : null
      )}
    </group>
  );
}

// =====================================================================================
// METEOR: 3 molten rock meteors with fire + smoke trails, impact fireball and shockwave
// =====================================================================================
const METEOR_TRAVEL = 0.62;
const DEBRIS_PER = 8;
const TRAIL_PUFFS = 12;
const IMPACT_FIRE = 4;
const IMPACT_SMOKE = 4;

function makeRockGeometry(radius: number, seed: string) {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const r = seeded(seed, 11);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) {
      k = 0.78 + r() * 0.42;
      seen.set(key, k);
    }
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k, pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

function MeteorEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const heads = useRef<(THREE.Group | null)[]>([]);
  const trail = useRef<(THREE.Sprite | null)[]>([]);
  const fire = useRef<(THREE.Sprite | null)[]>([]);
  const smoke = useRef<(THREE.Sprite | null)[]>([]);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const flashes = useRef<(THREE.Sprite | null)[]>([]);
  const debris = useRef<THREE.InstancedMesh>(null!);

  const built = useMemo(() => {
    const tiles = pickTiles(burst, 3, 3);
    const r = seeded(burst.id, 2);
    const disposables: Disposable[] = [];

    const rockGeo = makeRockGeometry(0.3, burst.id);
    const rockMat = new THREE.MeshStandardMaterial({
      color: "#2b1f1a",
      emissive: "#ff4a10",
      emissiveIntensity: 1.5,
      roughness: 0.92,
      metalness: 0.05,
      flatShading: true,
    });
    const shellMat = spriteMat("#ff7a22", true, 0.85, "fire");
    const hotMat = spriteMat("#fff0c8", true, 0.95, "flare");
    disposables.push(rockGeo, rockMat, shellMat, hotMat);

    const meteors = tiles.map((idx, i) => {
      const { x, z } = tileXZ(idx);
      const end = new THREE.Vector3(x, TOP_Y, z);
      const start = new THREE.Vector3(x + 4.6, 10.4, z - 3.4);
      const dir = end.clone().sub(start).normalize();
      const trailMats = Array.from({ length: TRAIL_PUFFS }, (_, k) =>
        spriteMat(k < 4 ? "#ffd27a" : k < 8 ? "#ff7a1f" : "#5b3a2a", k < 8, 0, k < 8 ? "fire" : "smoke")
      );
      const fireMats = Array.from({ length: IMPACT_FIRE }, (_, k) =>
        spriteMat(k === 0 ? "#fff2b8" : k < 3 ? "#ffa030" : "#ff5a14", true, 0, k === 0 ? "flare" : "fire")
      );
      const smokeMats = Array.from({ length: IMPACT_SMOKE }, () => spriteMat("#3a322d", false, 0, "smoke"));
      const ringMat = shockMat("#ff9a3a");
      const flashMat = spriteMat("#ffe6a8", true, 0, "flare");
      disposables.push(...trailMats, ...fireMats, ...smokeMats, ringMat, flashMat);
      const vel = Array.from({ length: DEBRIS_PER }, () => {
        const a = r() * Math.PI * 2;
        const sp = 0.9 + r() * 2.1;
        return new THREE.Vector3(Math.cos(a) * sp, 2.4 + r() * 3.4, Math.sin(a) * sp);
      });
      const offs = Array.from({ length: IMPACT_FIRE + IMPACT_SMOKE }, () => ({
        x: (r() - 0.5) * 0.7,
        z: (r() - 0.5) * 0.7,
        s: 0.8 + r() * 0.6,
      }));
      return { x, z, delay: i * 0.2, start, end, dir, trailMats, fireMats, smokeMats, ringMat, flashMat, vel, offs };
    });
    return { meteors, rockGeo, rockMat, shellMat, hotMat, disposables };
  }, [burst]);

  useDispose(built.disposables);

  const debrisGeo = useMemo(() => new THREE.DodecahedronGeometry(1, 0), []);
  const debrisMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#3a2a22",
        emissive: "#ff5a14",
        emissiveIntensity: 1.1,
        roughness: 0.9,
        flatShading: true,
      }),
    []
  );
  useDispose(useMemo(() => [debrisGeo, debrisMat], [debrisGeo, debrisMat]));

  useFrame((state) => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.2;
    if (!g.visible) return;
    const deb = debris.current;
    const tt = state.clock.elapsedTime;

    built.meteors.forEach((m, i) => {
      const local = age - m.delay;
      const flying = local >= 0 && local < METEOR_TRAVEL;
      const head = heads.current[i];
      const u = Math.pow(clamp01(local / METEOR_TRAVEL), 1.35);
      const headPos = new THREE.Vector3().lerpVectors(m.start, m.end, u);
      if (head) {
        head.visible = flying;
        if (flying) {
          head.position.copy(headPos);
          head.rotation.set(tt * 6 + i, tt * 4, 0);
        }
      }
      // fire + smoke trail: puffs sampled behind the head, fading with distance
      for (let k = 0; k < TRAIL_PUFFS; k++) {
        const sp = trail.current[i * TRAIL_PUFFS + k];
        if (!sp) continue;
        const back = (k + 1) * 0.24;
        sp.visible = flying && local > 0.02;
        if (!sp.visible) continue;
        sp.position.copy(headPos).addScaledVector(m.dir, -back);
        sp.position.x += Math.sin(tt * 14 + k * 2.1) * 0.05;
        const fall = 1 - k / TRAIL_PUFFS;
        sp.scale.setScalar((0.5 + k * 0.07) * (0.6 + 0.4 * fall));
        m.trailMats[k].opacity = (k < 8 ? 0.7 : 0.4) * fall * power;
      }

      const il = local - METEOR_TRAVEL;
      for (let k = 0; k < IMPACT_FIRE; k++) {
        const sp = fire.current[i * IMPACT_FIRE + k];
        if (!sp) continue;
        const life = 0.7;
        sp.visible = il >= 0 && il < life;
        if (!sp.visible) continue;
        const p = il / life;
        const o = m.offs[k];
        sp.position.set(m.end.x + o.x * p, m.end.y + 0.25 + p * 0.9 * o.s, m.end.z + o.z * p);
        sp.scale.setScalar((0.8 + easeOutCubic(p) * 1.6) * o.s);
        m.fireMats[k].opacity = (1 - p) * (1 - p) * 0.95 * power;
      }
      for (let k = 0; k < IMPACT_SMOKE; k++) {
        const sp = smoke.current[i * IMPACT_SMOKE + k];
        if (!sp) continue;
        const life = 1.5;
        const l2 = il - 0.12;
        sp.visible = l2 >= 0 && l2 < life;
        if (!sp.visible) continue;
        const p = l2 / life;
        const o = m.offs[IMPACT_FIRE + k];
        sp.position.set(m.end.x + o.x * (0.4 + p), m.end.y + 0.3 + p * 1.7 * o.s, m.end.z + o.z * (0.4 + p));
        sp.scale.setScalar((0.7 + p * 1.7) * o.s);
        m.smokeMats[k].opacity = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.42 * power;
      }
      const ring = rings.current[i];
      if (ring) {
        ring.visible = il >= 0 && il < 0.55;
        if (ring.visible) {
          ring.scale.setScalar(0.5 + easeOutCubic(il / 0.55) * 2.9);
          m.ringMat.opacity = (1 - il / 0.55) * 0.7 * power;
        }
      }
      const flash = flashes.current[i];
      if (flash) {
        flash.visible = il >= 0 && il < 0.26;
        if (flash.visible) {
          flash.scale.setScalar(1.2 + (il / 0.26) * 2.2);
          m.flashMat.opacity = (1 - il / 0.26) * power;
        }
      }
      if (deb) {
        for (let d = 0; d < DEBRIS_PER; d++) {
          const slot = i * DEBRIS_PER + d;
          if (il < 0 || il > 0.9) {
            DUMMY.position.set(0, -50, 0);
            DUMMY.scale.setScalar(0.0001);
          } else {
            const v = m.vel[d];
            DUMMY.position.set(m.end.x + v.x * il, m.end.y + 0.1 + v.y * il - 6.5 * il * il, m.end.z + v.z * il);
            DUMMY.rotation.set(il * 9 + d, il * 7, d);
            DUMMY.scale.setScalar(Math.max(0.0001, 0.085 * (1 - il / 0.9) * power));
          }
          DUMMY.updateMatrix();
          deb.setMatrixAt(slot, DUMMY.matrix);
        }
      }
    });
    if (deb) deb.instanceMatrix.needsUpdate = true;
  });

  return (
    <group ref={root} visible={false}>
      {built.meteors.map((m, i) => (
        <group key={i}>
          <group
            ref={(el) => {
              heads.current[i] = el;
            }}
            visible={false}
          >
            <mesh geometry={built.rockGeo} material={built.rockMat} raycast={() => null} />
            <sprite material={built.shellMat} scale={[1.7, 1.7, 1]} raycast={() => null} />
            <sprite material={built.hotMat} scale={[0.75, 0.75, 1]} raycast={() => null} />
          </group>
          {m.trailMats.map((mat, k) => (
            <sprite
              key={`t${k}`}
              ref={(el) => {
                trail.current[i * TRAIL_PUFFS + k] = el;
              }}
              material={mat}
              visible={false}
              raycast={() => null}
            />
          ))}
          {m.fireMats.map((mat, k) => (
            <sprite
              key={`f${k}`}
              ref={(el) => {
                fire.current[i * IMPACT_FIRE + k] = el;
              }}
              material={mat}
              visible={false}
              raycast={() => null}
            />
          ))}
          {m.smokeMats.map((mat, k) => (
            <sprite
              key={`s${k}`}
              ref={(el) => {
                smoke.current[i * IMPACT_SMOKE + k] = el;
              }}
              material={mat}
              visible={false}
              raycast={() => null}
            />
          ))}
          <mesh
            ref={(el) => {
              rings.current[i] = el;
            }}
            geometry={SHOCK_GEO}
            material={m.ringMat}
            position={[m.x, TOP_Y + 0.04, m.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            visible={false}
            raycast={() => null}
          />
          <sprite
            ref={(el) => {
              flashes.current[i] = el;
            }}
            material={m.flashMat}
            position={[m.x, TOP_Y + 0.3, m.z]}
            visible={false}
            raycast={() => null}
          />
        </group>
      ))}
      <instancedMesh
        ref={debris}
        args={[debrisGeo, debrisMat, built.meteors.length * DEBRIS_PER]}
        frustumCulled={false}
        raycast={() => null}
      />
    </group>
  );
}

// =====================================================================================
// EXPLOSION: white-hot flash, layered fireball, rolling smoke, shockwave + dust ring, sparks
// =====================================================================================
const SPARKS_PER_TILE = 12;
const FIREBALL_PUFFS = 5;
const SMOKE_PUFFS = 5;

function ExplosionEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const flashes = useRef<(THREE.Sprite | null)[]>([]);
  const fireballs = useRef<(THREE.Sprite | null)[]>([]);
  const smokes = useRef<(THREE.Sprite | null)[]>([]);
  const rings = useRef<(THREE.Mesh | null)[]>([]);
  const dust = useRef<(THREE.Mesh | null)[]>([]);
  const sparks = useRef<THREE.InstancedMesh>(null!);

  const built = useMemo(() => {
    const tiles = pickTiles(burst, 6, 3);
    const r = seeded(burst.id, 3);
    const disposables: Disposable[] = [];
    const list = tiles.map((idx, i) => {
      const { x, z } = tileXZ(idx);
      const flashMat = spriteMat("#fff4cf", true, 0, "flare");
      const fireMats = Array.from({ length: FIREBALL_PUFFS }, (_, k) =>
        spriteMat(k === 0 ? "#ffe9a0" : k < 3 ? "#ff9a2a" : "#ff4a10", true, 0, "fire")
      );
      const smokeMats = Array.from({ length: SMOKE_PUFFS }, () => spriteMat("#2e2723", false, 0, "smoke"));
      const ringMat = shockMat("#ffb15a");
      const dustMat = new THREE.MeshBasicMaterial({
        color: "#d9c7a8",
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      disposables.push(flashMat, ...fireMats, ...smokeMats, ringMat, dustMat);
      const puffs = Array.from({ length: FIREBALL_PUFFS + SMOKE_PUFFS }, () => ({
        x: (r() - 0.5) * 0.8,
        z: (r() - 0.5) * 0.8,
        s: 0.75 + r() * 0.6,
      }));
      const seeds = Array.from({ length: SPARKS_PER_TILE }, () => ({
        a: r() * Math.PI * 2,
        sp: 0.6 + r() * 1.9,
        vy: 2.4 + r() * 2.8,
      }));
      return { x, z, delay: i * 0.05, flashMat, fireMats, smokeMats, ringMat, dustMat, puffs, seeds };
    });
    return { list, disposables };
  }, [burst]);

  useDispose(built.disposables);

  const sparkMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffc86a",
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  );
  const sparkGeo = useMemo(() => new THREE.BoxGeometry(0.03, 0.03, 0.2), []);
  useDispose(useMemo(() => [sparkMat, sparkGeo], [sparkMat, sparkGeo]));

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.1;
    if (!g.visible) return;
    const m = sparks.current;

    built.list.forEach((t, i) => {
      const local = age - t.delay;
      const flash = flashes.current[i];
      if (flash) {
        flash.visible = local >= 0 && local < 0.3;
        if (flash.visible) {
          const p = local / 0.3;
          flash.scale.setScalar(1.3 + easeOutCubic(p) * 1.9);
          t.flashMat.opacity = (1 - p) * power;
        }
      }
      for (let k = 0; k < FIREBALL_PUFFS; k++) {
        const sp = fireballs.current[i * FIREBALL_PUFFS + k];
        if (!sp) continue;
        const life = 0.75;
        sp.visible = local >= 0 && local < life;
        if (!sp.visible) continue;
        const p = local / life;
        const o = t.puffs[k];
        sp.position.set(t.x + o.x * easeOutCubic(p), TOP_Y + 0.2 + p * 1.15 * o.s, t.z + o.z * easeOutCubic(p));
        sp.scale.setScalar((0.9 + easeOutCubic(p) * 1.5) * o.s);
        t.fireMats[k].opacity = Math.pow(1 - p, 1.6) * 0.9 * power;
      }
      for (let k = 0; k < SMOKE_PUFFS; k++) {
        const sp = smokes.current[i * SMOKE_PUFFS + k];
        if (!sp) continue;
        const life = 1.7;
        const l2 = local - 0.18;
        sp.visible = l2 >= 0 && l2 < life;
        if (!sp.visible) continue;
        const p = l2 / life;
        const o = t.puffs[FIREBALL_PUFFS + k];
        sp.position.set(t.x + o.x * (0.5 + p * 1.2), TOP_Y + 0.35 + p * 1.9 * o.s, t.z + o.z * (0.5 + p * 1.2));
        sp.scale.setScalar((0.8 + p * 1.8) * o.s);
        t.smokeMats[k].opacity = Math.sin(Math.min(1, p * 1.12) * Math.PI) * 0.45 * power;
      }
      const ring = rings.current[i];
      if (ring) {
        ring.visible = local >= 0 && local < 0.5;
        if (ring.visible) {
          const p = local / 0.5;
          ring.scale.setScalar(0.6 + easeOutCubic(p) * 2.9);
          t.ringMat.opacity = (1 - p) * 0.65 * power;
        }
      }
      const du = dust.current[i];
      if (du) {
        const ld = local - 0.05;
        du.visible = ld >= 0 && ld < 0.9;
        if (du.visible) {
          const p = ld / 0.9;
          du.scale.setScalar(0.7 + easeOutCubic(p) * 2.6);
          t.dustMat.opacity = Math.sin((1 - p) * Math.PI * 0.5) * 0.28 * power;
        }
      }
      if (m) {
        for (let s = 0; s < SPARKS_PER_TILE; s++) {
          const sd = t.seeds[s];
          const life = 0.9;
          const slot = i * SPARKS_PER_TILE + s;
          if (local < 0 || local > life) {
            DUMMY.position.set(0, -50, 0);
            DUMMY.scale.setScalar(0.0001);
          } else {
            const vx = Math.cos(sd.a) * sd.sp * 0.7;
            const vz = Math.sin(sd.a) * sd.sp * 0.7;
            const vy = sd.vy - 5.2 * local;
            DUMMY.position.set(t.x + vx * local, TOP_Y + 0.1 + sd.vy * local - 2.6 * local * local, t.z + vz * local);
            DUMMY.lookAt(DUMMY.position.x + vx, DUMMY.position.y + vy, DUMMY.position.z + vz);
            DUMMY.scale.setScalar(Math.max(0.0001, 1 - local / life));
          }
          DUMMY.updateMatrix();
          m.setMatrixAt(slot, DUMMY.matrix);
        }
      }
    });
    if (m) m.instanceMatrix.needsUpdate = true;
  });

  return (
    <group ref={root} visible={false}>
      {built.list.map((t, i) => (
        <group key={i}>
          <sprite
            ref={(el) => {
              flashes.current[i] = el;
            }}
            material={t.flashMat}
            position={[t.x, TOP_Y + 0.25, t.z]}
            visible={false}
            raycast={() => null}
          />
          {t.fireMats.map((mat, k) => (
            <sprite
              key={`f${k}`}
              ref={(el) => {
                fireballs.current[i * FIREBALL_PUFFS + k] = el;
              }}
              material={mat}
              visible={false}
              raycast={() => null}
            />
          ))}
          {t.smokeMats.map((mat, k) => (
            <sprite
              key={`s${k}`}
              ref={(el) => {
                smokes.current[i * SMOKE_PUFFS + k] = el;
              }}
              material={mat}
              visible={false}
              raycast={() => null}
            />
          ))}
          <mesh
            ref={(el) => {
              rings.current[i] = el;
            }}
            geometry={SHOCK_GEO}
            material={t.ringMat}
            position={[t.x, TOP_Y + 0.05, t.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            visible={false}
            raycast={() => null}
          />
          <mesh
            ref={(el) => {
              dust.current[i] = el;
            }}
            geometry={CIRCLE_GEO}
            material={t.dustMat}
            position={[t.x, TOP_Y + 0.03, t.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            visible={false}
            raycast={() => null}
          />
        </group>
      ))}
      <instancedMesh
        ref={sparks}
        args={[sparkGeo, sparkMat, built.list.length * SPARKS_PER_TILE]}
        frustumCulled={false}
        raycast={() => null}
      />
    </group>
  );
}

// =====================================================================================
// GLITCH: horizontal holographic cyan / magenta bars flashing across the struck cubes
// =====================================================================================
const GLITCH_BARS = 4;

function GlitchEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const bars = useRef<(THREE.Mesh | null)[]>([]);
  const ghosts = useRef<(THREE.Mesh | null)[]>([]);

  const built = useMemo(() => {
    const tiles = pickTiles(burst, 6, 3).map((idx) => ({ idx, ...tileXZ(idx) }));
    const cyan = glowMat("#22f0ff");
    const magenta = glowMat("#ff2bd6");
    return { tiles, cyan, magenta, disposables: [cyan, magenta] as Disposable[] };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    const life = 1.0;
    g.visible = age >= 0 && age < life;
    if (!g.visible) return;
    const fade = 1 - clamp01((age - 0.7) / 0.3);
    const tick = Math.floor(age * 18);
    built.cyan.opacity = 0.62 * fade * power;
    built.magenta.opacity = 0.58 * fade * power;

    built.tiles.forEach((t, ti) => {
      for (let b = 0; b < GLITCH_BARS; b++) {
        const mesh = bars.current[ti * GLITCH_BARS + b];
        if (!mesh) continue;
        const seed = t.idx * 17 + b * 3 + tick * 101;
        const show = hash01(seed, 1) > 0.28;
        mesh.visible = show;
        if (!show) continue;
        const wide = 0.95 + hash01(seed, 2) * 1.45;
        mesh.scale.set(wide, 0.04 + hash01(seed, 3) * 0.09, 0.9 + hash01(seed, 4) * 0.2);
        mesh.position.set(
          t.x + (hash01(seed, 5) - 0.5) * 0.9,
          REST_Y - 0.38 + hash01(seed, 6) * 0.86,
          t.z + (hash01(seed, 7) - 0.5) * 0.25
        );
      }
      const ghost = ghosts.current[ti];
      if (ghost) {
        ghost.visible = hash01(t.idx * 5 + tick, 9) > 0.35;
        ghost.position.set(t.x + (hash01(tick, t.idx) - 0.5) * 0.22, REST_Y, t.z);
        ghost.material = tick % 2 === 0 ? built.cyan : built.magenta;
      }
    });
  });

  return (
    <group ref={root} visible={false}>
      {built.tiles.map((t, ti) => (
        <group key={t.idx}>
          {Array.from({ length: GLITCH_BARS }, (_, b) => (
            <mesh
              key={b}
              ref={(el) => {
                bars.current[ti * GLITCH_BARS + b] = el;
              }}
              geometry={BOX_GEO}
              material={b % 2 === 0 ? built.cyan : built.magenta}
              visible={false}
              raycast={() => null}
            />
          ))}
          <mesh
            ref={(el) => {
              ghosts.current[ti] = el;
            }}
            geometry={BOX_GEO}
            material={built.cyan}
            scale={[0.98, 0.98, 0.98]}
            visible={false}
            raycast={() => null}
          />
        </group>
      ))}
    </group>
  );
}

// =====================================================================================
// FROST NOVA: faceted ice-crystal clusters erupt from the struck cubes, with cold mist
// =====================================================================================
const CRYSTALS_PER_CLUSTER = 6;
const MIST_PER_CLUSTER = 3;

function makeCrystalGeometry() {
  // Hexagonal prism with a pointed cap, base on y=0 and unit height
  const geo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0001, 0),
      new THREE.Vector2(0.5, 0),
      new THREE.Vector2(0.5, 0.62),
      new THREE.Vector2(0.0001, 1),
    ],
    6
  );
  geo.computeVertexNormals();
  return geo;
}

function FrostEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const crystals = useRef<(THREE.Mesh | null)[]>([]);
  const mist = useRef<(THREE.Sprite | null)[]>([]);
  const frostDisc = useRef<(THREE.Mesh | null)[]>([]);

  const built = useMemo(() => {
    const r = seeded(burst.id, 4);
    const tiles = pickTiles(burst, 4, 4);
    const disposables: Disposable[] = [];
    const geo = makeCrystalGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: "#d6f1ff",
      emissive: "#4db8ff",
      emissiveIntensity: 0.4,
      roughness: 0.06,
      metalness: 0.15,
      transparent: true,
      opacity: 0.82,
      flatShading: true,
      envMapIntensity: 1.8,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: "#8fdcff",
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    disposables.push(geo, mat, innerMat);

    const clusters = tiles.map((idx, i) => {
      const { x, z } = tileXZ(idx);
      const mistMats = Array.from({ length: MIST_PER_CLUSTER }, () => spriteMat("#e4f6ff", false, 0, "frostmist"));
      const discMat = new THREE.MeshBasicMaterial({
        color: "#bfe8ff",
        map: softTexture(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      });
      disposables.push(...mistMats, discMat);
      const list = Array.from({ length: CRYSTALS_PER_CLUSTER }, (_, k) => {
        const lean = 0.1 + r() * 0.42;
        const dir = r() * Math.PI * 2;
        const quat = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(Math.cos(dir), 0, Math.sin(dir)),
          lean * (k === 0 ? 0.25 : 1)
        );
        const spread = k === 0 ? 0 : 0.2 + r() * 0.2;
        return {
          ox: Math.cos(dir + 1.3) * spread,
          oz: Math.sin(dir + 1.3) * spread,
          quat,
          h: (k === 0 ? 1.95 : 0.8 + r() * 0.9),
          w: (k === 0 ? 0.3 : 0.15 + r() * 0.1),
          delay: i * 0.07 + k * 0.035 + r() * 0.03,
        };
      });
      const mOff = Array.from({ length: MIST_PER_CLUSTER }, () => ({
        x: (r() - 0.5) * 0.7,
        z: (r() - 0.5) * 0.7,
        s: 0.8 + r() * 0.6,
      }));
      return { x, z, list, mistMats, discMat, mOff, delay: i * 0.07 };
    });
    return { clusters, geo, mat, innerMat, disposables };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.4;
    if (!g.visible) return;
    const fade = 1 - clamp01((age - 1.7) / 0.6);
    built.mat.opacity = 0.82 * fade * Math.max(0.5, power);
    built.innerMat.opacity = 0.3 * fade * power;

    built.clusters.forEach((c, ci) => {
      for (let k = 0; k < CRYSTALS_PER_CLUSTER; k++) {
        const mesh = crystals.current[ci * CRYSTALS_PER_CLUSTER + k];
        if (!mesh) continue;
        const cr = c.list[k];
        const e = easeOutBack(clamp01((age - cr.delay) / 0.34));
        const shrink = 1 - clamp01((age - 1.8) / 0.5) * 0.35;
        mesh.scale.set(cr.w * Math.max(0.0001, e) * shrink, Math.max(0.0001, e) * cr.h * shrink, cr.w * Math.max(0.0001, e) * shrink);
      }
      const disc = frostDisc.current[ci];
      if (disc) {
        const p = clamp01((age - c.delay) / 0.45);
        disc.scale.setScalar(0.8 + easeOutCubic(p) * 2.1);
        c.discMat.opacity = 0.55 * Math.min(1, p * 2) * fade * power;
      }
      for (let k = 0; k < MIST_PER_CLUSTER; k++) {
        const sp = mist.current[ci * MIST_PER_CLUSTER + k];
        if (!sp) continue;
        const local = age - c.delay - 0.08;
        const life = 1.6;
        sp.visible = local >= 0 && local < life;
        if (!sp.visible) continue;
        const p = local / life;
        const o = c.mOff[k];
        sp.position.set(c.x + o.x * (0.6 + p), TOP_Y + 0.12 + p * 0.55 * o.s, c.z + o.z * (0.6 + p));
        sp.scale.setScalar((0.9 + p * 1.2) * o.s);
        c.mistMats[k].opacity = Math.sin(Math.min(1, p * 1.1) * Math.PI) * 0.3 * power;
      }
    });
  });

  return (
    <group ref={root} visible={false}>
      {built.clusters.map((c, ci) => (
        <group key={ci}>
          <mesh
            ref={(el) => {
              frostDisc.current[ci] = el;
            }}
            geometry={CIRCLE_GEO}
            material={c.discMat}
            position={[c.x, TOP_Y + 0.02, c.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={() => null}
          />
          {c.list.map((cr, k) => (
            <group key={k} position={[c.x + cr.ox, TOP_Y - 0.02, c.z + cr.oz]} quaternion={cr.quat}>
              <mesh
                ref={(el) => {
                  crystals.current[ci * CRYSTALS_PER_CLUSTER + k] = el;
                }}
                geometry={built.geo}
                material={built.mat}
                scale={[0.0001, 0.0001, 0.0001]}
                castShadow
                raycast={() => null}
              />
            </group>
          ))}
          {c.mistMats.map((m, k) => (
            <sprite
              key={`m${k}`}
              ref={(el) => {
                mist.current[ci * MIST_PER_CLUSTER + k] = el;
              }}
              material={m}
              visible={false}
              raycast={() => null}
            />
          ))}
        </group>
      ))}
    </group>
  );
}

// =====================================================================================
// VORTEX: swirling dust-and-arcane-energy tornado: particle helix + translucent funnel
// =====================================================================================
const VORTEX_POINTS = 140;

let stripeTexCache: THREE.CanvasTexture | null = null;
/** Diagonal soft stripes so the funnel visibly spins as its texture scrolls. */
function stripeTexture(): THREE.CanvasTexture {
  if (stripeTexCache) return stripeTexCache;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 256, 128);
  for (let i = 0; i < 9; i++) {
    const x = (i / 9) * 256;
    const grad = g.createLinearGradient(x, 0, x + 40, 128);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.5, "rgba(255,255,255,0.85)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + 26, 0);
    g.lineTo(x + 66, 128);
    g.lineTo(x + 40, 128);
    g.closePath();
    g.fill();
  }
  // vertical fade so the funnel has no hard top or bottom edge
  g.globalCompositeOperation = "destination-in";
  const fade = g.createLinearGradient(0, 0, 0, 128);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.25, "rgba(0,0,0,1)");
  fade.addColorStop(0.75, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0.15)");
  g.fillStyle = fade;
  g.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  stripeTexCache = tex;
  return tex;
}

function VortexEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const funnel = useRef<THREE.Mesh>(null!);
  const pointsRef = useRef<THREE.Points>(null!);

  const built = useMemo(() => {
    const r = seeded(burst.id, 5);
    const seeds = Array.from({ length: VORTEX_POINTS }, () => ({
      a: r() * Math.PI * 2,
      h: r(),
      spd: 0.5 + r() * 0.7,
      rad: 0.75 + r() * 0.5,
    }));
    const positions = new Float32Array(VORTEX_POINTS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const ptsMat = new THREE.PointsMaterial({
      map: softTexture(),
      color: "#cdb8ff",
      size: 0.42,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const tex = stripeTexture().clone();
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    const funnelGeo = new THREE.CylinderGeometry(2.7, 0.35, 4.4, 36, 1, true);
    funnelGeo.translate(0, 2.3, 0);
    const funnelMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: "#b79bff",
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const groundMat = new THREE.MeshBasicMaterial({
      color: "#a98bff",
      map: softTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return {
      seeds,
      positions,
      geo,
      ptsMat,
      tex,
      funnelGeo,
      funnelMat,
      groundMat,
      disposables: [geo, ptsMat, tex, funnelGeo, funnelMat, groundMat] as Disposable[],
    };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.6;
    if (!g.visible) return;
    const env = clamp01(age / 0.4) * (1 - clamp01((age - 1.9) / 0.7));

    const pos = built.positions;
    for (let i = 0; i < VORTEX_POINTS; i++) {
      const s = built.seeds[i];
      const h = (s.h + age * 0.26 * s.spd) % 1;
      const radius = (0.45 + h * 2.45) * s.rad;
      const ang = s.a + age * (5.2 - h * 2.6) * s.spd;
      pos[i * 3] = Math.cos(ang) * radius;
      pos[i * 3 + 1] = 0.15 + h * 4.1;
      pos[i * 3 + 2] = Math.sin(ang) * radius;
    }
    (built.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    built.ptsMat.opacity = 0.85 * env * power;

    if (funnel.current) {
      funnel.current.rotation.y = age * 3.4;
      built.tex.offset.x = -age * 0.9;
      const grow = easeOutCubic(clamp01(age / 0.5));
      funnel.current.scale.set(0.5 + 0.5 * grow, grow, 0.5 + 0.5 * grow);
    }
    built.funnelMat.opacity = 0.5 * env * power;
    built.groundMat.opacity = 0.5 * env * power;
  });

  return (
    <group ref={root} visible={false}>
      <mesh ref={funnel} geometry={built.funnelGeo} material={built.funnelMat} raycast={() => null} />
      <points ref={pointsRef} geometry={built.geo} material={built.ptsMat} frustumCulled={false} raycast={() => null} />
      <mesh
        geometry={CIRCLE_GEO}
        material={built.groundMat}
        position={[0, 0.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={7}
        raycast={() => null}
      />
    </group>
  );
}

// =====================================================================================
// GOLD BEAM / SUPERNOVA: gradient-faded light pillar, bloom core, rising golden motes
// =====================================================================================
const BEAM_MOTES = 70;

let pillarTexCache: THREE.CanvasTexture | null = null;
/** Vertical falloff: 0 at the top of the pillar, 1 at the ground, so it has no hard edges. */
function pillarTexture(): THREE.CanvasTexture {
  if (pillarTexCache) return pillarTexCache;
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.35)");
  grad.addColorStop(1, "rgba(255,255,255,1)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  pillarTexCache = tex;
  return tex;
}

function BeamEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const outer = useRef<THREE.Mesh>(null!);
  const mid = useRef<THREE.Mesh>(null!);
  const inner = useRef<THREE.Mesh>(null!);
  const bloom = useRef<THREE.Sprite>(null!);
  const ring = useRef<THREE.Mesh>(null!);
  const ground = useRef<THREE.Mesh>(null!);
  const isNova = burst.vfxType === "SUPERNOVA";
  const radius = isNova ? 1.9 : 1.1;

  const built = useMemo(() => {
    const r = seeded(burst.id, 6);
    const tex = pillarTexture();
    const mk = (rt: number, rb: number, color: string) => ({
      geo: new THREE.CylinderGeometry(rt, rb, 10, 32, 1, true),
      mat: new THREE.MeshBasicMaterial({
        map: tex,
        color,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    });
    const o = mk(radius * 0.95, radius * 1.15, "#ffb62e");
    const m = mk(radius * 0.55, radius * 0.65, "#ffd466");
    const i = mk(radius * 0.2, radius * 0.26, "#fff6d6");
    const bloomMat = spriteMat("#ffe08a", true, 0, "rays");
    const groundMat = new THREE.MeshBasicMaterial({
      color: "#ffcf5a",
      map: softTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const ringMat = shockMat("#ffe9a8");
    const motes = Array.from({ length: BEAM_MOTES }, () => ({
      a: r() * Math.PI * 2,
      rad: r() * radius * 1.4,
      h: r(),
      spd: 0.35 + r() * 0.6,
    }));
    const positions = new Float32Array(BEAM_MOTES * 3);
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const moteMat = new THREE.PointsMaterial({
      map: softTexture(),
      color: "#ffe8a0",
      size: 0.22,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return {
      o,
      m,
      i,
      bloomMat,
      groundMat,
      ringMat,
      motes,
      positions,
      moteGeo,
      moteMat,
      disposables: [o.geo, o.mat, m.geo, m.mat, i.geo, i.mat, bloomMat, groundMat, ringMat, moteGeo, moteMat] as Disposable[],
    };
  }, [burst, radius]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.4;
    if (!g.visible) return;
    const s = easeOutCubic(clamp01(age / 0.28));
    const fade = 1 - clamp01((age - 1.3) / 0.9);
    const shimmer = 0.9 + 0.1 * Math.sin(age * 38);
    for (const mesh of [outer.current, mid.current, inner.current]) {
      if (!mesh) continue;
      mesh.scale.y = Math.max(0.001, s);
      mesh.position.y = 10 - 5 * s; // top stays pinned at y=10 while the pillar drops onto the tray
    }
    built.o.mat.opacity = 0.2 * fade * shimmer * power;
    built.m.mat.opacity = 0.26 * fade * shimmer * power;
    built.i.mat.opacity = 0.34 * fade * shimmer * power;

    if (bloom.current) {
      const arrive = clamp01((age - 0.14) / 0.2);
      bloom.current.scale.setScalar(radius * 3.2 * (0.95 + 0.05 * Math.sin(age * 11)));
      built.bloomMat.opacity = arrive * fade * 0.5 * power;
    }
    if (ground.current) {
      built.groundMat.opacity = 0.3 * clamp01((age - 0.12) / 0.2) * fade * power;
      ground.current.scale.setScalar(radius * 4.6);
    }
    if (ring.current) {
      const p = clamp01((age - 0.16) / 0.75);
      ring.current.visible = p > 0 && p < 1;
      ring.current.scale.setScalar(radius * (1 + easeOutCubic(p) * (isNova ? 4.4 : 3.2)));
      built.ringMat.opacity = (1 - p) * 0.7 * power;
    }
    const pos = built.positions;
    for (let k = 0; k < BEAM_MOTES; k++) {
      const m = built.motes[k];
      const h = (m.h + age * m.spd * 0.5) % 1;
      const ang = m.a + age * 1.4;
      pos[k * 3] = Math.cos(ang) * m.rad;
      pos[k * 3 + 1] = 0.15 + h * 3.6;
      pos[k * 3 + 2] = Math.sin(ang) * m.rad;
    }
    (built.moteGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    built.moteMat.opacity = clamp01((age - 0.15) / 0.25) * fade * 0.9 * power;
  });

  return (
    <group ref={root} visible={false}>
      <mesh ref={outer} geometry={built.o.geo} material={built.o.mat} raycast={() => null} />
      <mesh ref={mid} geometry={built.m.geo} material={built.m.mat} raycast={() => null} />
      <mesh ref={inner} geometry={built.i.geo} material={built.i.mat} raycast={() => null} />
      <mesh
        ref={ground}
        geometry={CIRCLE_GEO}
        material={built.groundMat}
        position={[0, 0.07, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <sprite ref={bloom} material={built.bloomMat} position={[0, 0.9, 0]} raycast={() => null} />
      <mesh
        ref={ring}
        geometry={SHOCK_GEO}
        material={built.ringMat}
        position={[0, 0.09, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <points geometry={built.moteGeo} material={built.moteMat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}

// =====================================================================================
// Dedicated looks for INK, HEAL, PRISM, SHIELD and TRAP_FLIP, plus the gentle self-cast
// charge-up that replaces attack visuals when a harsh spell only targets its own caster.
// Each one pairs a painted flipbook (PAINTED below) with a little live 3D: drops, motes,
// shards, rings. Shared textures are cached once and never disposed; every material and
// geometry made here is freed when the burst unmounts.
// =====================================================================================

// ---- INK: a dark splat spreads and drips across the struck cubes, then thins out -------
const INK_DROPS = 26;

function InkEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const stain = useRef<THREE.Mesh>(null!);

  const built = useMemo(() => {
    const r = seeded(burst.id, 11);
    const centres = pickTiles(burst, 5, 3).map(tileXZ);
    const seeds = Array.from({ length: INK_DROPS }, (_, i) => {
      const c = centres[i % centres.length];
      return { x: c.x, z: c.z, a: r() * Math.PI * 2, spd: 0.5 + r() * 1.2, up: 1.5 + r() * 2.1, delay: r() * 0.14 };
    });
    const positions = new Float32Array(INK_DROPS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const dropMat = new THREE.PointsMaterial({
      map: softTexture(),
      color: "#1b1030",
      size: 0.34,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    const stainMat = new THREE.MeshBasicMaterial({
      map: softTexture(),
      color: "#150a26",
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    return { seeds, positions, geo, dropMat, stainMat, disposables: [geo, dropMat, stainMat] as Disposable[] };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.4;
    if (!g.visible) return;
    const env = clamp01(age / 0.06) * (1 - clamp01((age - 1.2) / 0.9));
    const pos = built.positions;
    for (let i = 0; i < INK_DROPS; i++) {
      const s = built.seeds[i];
      const t = Math.max(0, age - s.delay);
      const d = easeOutCubic(clamp01(t / 0.9)) * s.spd;
      pos[i * 3] = s.x + Math.cos(s.a) * d;
      pos[i * 3 + 1] = Math.max(TOP_Y + 0.04, TOP_Y + 0.1 + s.up * t - 5.2 * t * t);
      pos[i * 3 + 2] = s.z + Math.sin(s.a) * d;
    }
    (built.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    built.dropMat.opacity = 0.9 * env * power;
    if (stain.current) stain.current.scale.setScalar(2 + easeOutCubic(clamp01(age / 0.8)) * 4.5);
    built.stainMat.opacity = 0.28 * env * power;
  });

  return (
    <group ref={root} visible={false}>
      <mesh
        ref={stain}
        geometry={CIRCLE_GEO}
        material={built.stainMat}
        position={[0, TOP_Y + 0.03, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <points geometry={built.geo} material={built.dropMat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}

// ---- HEAL: green and gold motes rise through a soft restoring ring ---------------------
const HEAL_MOTES = 54;

function HealEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const ring = useRef<THREE.Mesh>(null!);
  const glow = useRef<THREE.Mesh>(null!);

  const built = useMemo(() => {
    const r = seeded(burst.id, 12);
    const seeds = Array.from({ length: HEAL_MOTES }, () => ({
      a: r() * Math.PI * 2,
      rad: 0.3 + r() * 1.9,
      h: r(),
      spd: 0.45 + r() * 0.55,
    }));
    const positions = new Float32Array(HEAL_MOTES * 3);
    const colors = new Float32Array(HEAL_MOTES * 3);
    const green = new THREE.Color("#5dffa0");
    const gold = new THREE.Color("#ffe28a");
    for (let i = 0; i < HEAL_MOTES; i++) (i % 3 === 0 ? gold : green).toArray(colors, i * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const moteMat = new THREE.PointsMaterial({
      map: softTexture(),
      vertexColors: true,
      size: 0.26,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const ringMat = shockMat("#7dffb0");
    const glowM = new THREE.MeshBasicMaterial({
      color: "#6dffb0",
      map: softTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return { seeds, positions, geo, moteMat, ringMat, glowM, disposables: [geo, moteMat, ringMat, glowM] as Disposable[] };
  }, [burst]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2.2;
    if (!g.visible) return;
    const env = clamp01(age / 0.2) * (1 - clamp01((age - 1.1) / 0.8));
    const pos = built.positions;
    for (let i = 0; i < HEAL_MOTES; i++) {
      const s = built.seeds[i];
      const h = (s.h + age * s.spd * 0.5) % 1;
      const ang = s.a + age * 1.6 * s.spd;
      const rad = s.rad * (1 - 0.25 * h);
      pos[i * 3] = Math.cos(ang) * rad;
      pos[i * 3 + 1] = TOP_Y + 0.1 + h * 2.7;
      pos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    (built.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    built.moteMat.opacity = 0.95 * env * power;
    if (ring.current) {
      const p = clamp01(age / 1.0);
      ring.current.visible = p < 1;
      ring.current.scale.setScalar(0.9 + easeOutCubic(p) * 2.7);
      built.ringMat.opacity = (1 - p) * 0.55 * power;
    }
    if (glow.current) glow.current.scale.setScalar(5.4);
    built.glowM.opacity = 0.2 * env * power;
  });

  return (
    <group ref={root} visible={false}>
      <mesh
        ref={glow}
        geometry={CIRCLE_GEO}
        material={built.glowM}
        position={[0, TOP_Y + 0.04, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <mesh
        ref={ring}
        geometry={SHOCK_GEO}
        material={built.ringMat}
        position={[0, TOP_Y + 0.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <points geometry={built.geo} material={built.moteMat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}

// ---- PRISM: a rainbow band sweeps across the tray, glass shards glint and rise ---------
const PRISM_SHARDS = 10;

let rainbowTexCache: THREE.CanvasTexture | null = null;
/** Spectrum across the band width, soft at both long ends so the band has no hard edge. */
function rainbowTexture(): THREE.CanvasTexture {
  if (rainbowTexCache) return rainbowTexCache;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 128, 0);
  const stops = ["#ff4a4a", "#ff9a3c", "#ffe14a", "#4cff8a", "#3cd8ff", "#5a6dff", "#b04aff"];
  stops.forEach((col, i) => grad.addColorStop(i / (stops.length - 1), col));
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 64);
  g.globalCompositeOperation = "destination-in";
  const fade = g.createLinearGradient(0, 0, 0, 64);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(0.22, "rgba(0,0,0,1)");
  fade.addColorStop(0.78, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = fade;
  g.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  rainbowTexCache = tex;
  return tex;
}

function PrismEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const band = useRef<THREE.Group>(null!);
  const shards = useRef<THREE.InstancedMesh>(null!);

  const built = useMemo(() => {
    const r = seeded(burst.id, 13);
    const seeds = Array.from({ length: PRISM_SHARDS }, () => ({
      x: (r() - 0.5) * 3.6,
      z: (r() - 0.5) * 3.6,
      delay: r() * 0.5,
      rise: 0.6 + r() * 0.8,
      spin: (r() - 0.5) * 6,
      len: 0.07 + r() * 0.06,
      hue: r(),
    }));
    const bandGeo = new THREE.PlaneGeometry(1.2, 5.0);
    const bandMat = new THREE.MeshBasicMaterial({
      map: rainbowTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const shardMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return { seeds, bandGeo, bandMat, shardMat, disposables: [bandGeo, bandMat, shardMat] as Disposable[] };
  }, [burst]);

  useDispose(built.disposables);

  useEffect(() => {
    const m = shards.current;
    if (!m) return;
    const c = new THREE.Color();
    built.seeds.forEach((s, i) => {
      c.setHSL(s.hue, 0.6, 0.55);
      m.setColorAt(i, c);
    });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [built]);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2;
    if (!g.visible) return;
    const p = clamp01(age / 0.95);
    if (band.current) band.current.position.x = -2.3 + 4.6 * (p * p * (3 - 2 * p));
    built.bandMat.opacity = 0.16 * Math.sin(Math.PI * p) * power;

    const m = shards.current;
    if (m) {
      const fadeOut = 1 - clamp01((age - 1.1) / 0.7);
      built.seeds.forEach((s, i) => {
        const t = age - s.delay;
        if (t < 0) {
          DUMMY.scale.setScalar(0.0001);
        } else {
          const e = easeOutCubic(clamp01(t / 0.9));
          DUMMY.position.set(s.x, TOP_Y + 0.12 + e * s.rise, s.z);
          DUMMY.rotation.set(t * s.spin * 0.4, t * s.spin, t * s.spin * 0.3);
          const sc = s.len * (0.4 + 0.6 * e);
          DUMMY.scale.set(sc * 0.55, sc * 1.5, sc * 0.55);
        }
        DUMMY.updateMatrix();
        m.setMatrixAt(i, DUMMY.matrix);
      });
      m.instanceMatrix.needsUpdate = true;
      built.shardMat.opacity = 0.75 * fadeOut * clamp01(age / 0.15) * power;
    }
  });

  return (
    <group ref={root} visible={false}>
      <group ref={band} rotation={[0, 0.5, 0]} position={[0, TOP_Y + 0.08, 0]}>
        <mesh geometry={built.bandGeo} material={built.bandMat} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null} />
      </group>
      <instancedMesh
        ref={shards}
        args={[OCTA_GEO, built.shardMat, PRISM_SHARDS]}
        frustumCulled={false}
        raycast={() => null}
      />
    </group>
  );
}

// ---- SHIELD: translucent ward dome shimmer, with two rim ripples on the tray ----------
function ShieldEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const glow = useRef<THREE.Mesh>(null!);
  const ringA = useRef<THREE.Mesh>(null!);
  const ringB = useRef<THREE.Mesh>(null!);

  const built = useMemo(() => {
    const ringMatA = shockMat("#a8e8ff");
    const ringMatB = shockMat("#d6f4ff");
    const glowM = new THREE.MeshBasicMaterial({
      color: "#8fdcff",
      map: softTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return { ringMatA, ringMatB, glowM, disposables: [ringMatA, ringMatB, glowM] as Disposable[] };
  }, []);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2;
    if (!g.visible) return;
    const env = clamp01(age / 0.25) * (1 - clamp01((age - 1.0) / 0.7));
    if (glow.current) glow.current.scale.setScalar(5.8);
    built.glowM.opacity = 0.22 * env * power;
    const ripple = (m: THREE.Mesh | null, mat: THREE.MeshBasicMaterial, delay: number) => {
      if (!m) return;
      const p = clamp01((age - delay) / 0.9);
      m.visible = age >= delay && p < 1;
      m.scale.setScalar(1.2 + easeOutCubic(p) * 2.5);
      mat.opacity = (1 - p) * 0.6 * power;
    };
    ripple(ringA.current, built.ringMatA, 0.1);
    ripple(ringB.current, built.ringMatB, 0.42);
  });

  return (
    <group ref={root} visible={false}>
      <mesh
        ref={glow}
        geometry={CIRCLE_GEO}
        material={built.glowM}
        position={[0, TOP_Y + 0.04, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <mesh
        ref={ringA}
        geometry={SHOCK_GEO}
        material={built.ringMatA}
        position={[0, TOP_Y + 0.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <mesh
        ref={ringB}
        geometry={SHOCK_GEO}
        material={built.ringMatB}
        position={[0, TOP_Y + 0.07, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
    </group>
  );
}

// ---- TRAP_FLIP: a magenta flash, a spinning rune circle and a ring as the card flips ---
function TrapFlipEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const flash = useRef<THREE.Sprite>(null!);
  const rune = useRef<THREE.Mesh>(null!);
  const ring = useRef<THREE.Mesh>(null!);

  const built = useMemo(() => {
    const flashMat = spriteMat("#f09bff", true, 0);
    const runeMat = new THREE.MeshBasicMaterial({
      map: painted("rune"),
      color: new THREE.Color("#e879f9").lerp(WHITE, 0.35),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    });
    const ringMat = shockMat("#e879f9");
    return { flashMat, runeMat, ringMat, disposables: [flashMat, runeMat, ringMat] as Disposable[] };
  }, []);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 2;
    if (!g.visible) return;
    if (flash.current) {
      const p = clamp01((age - 0.28) / 0.4);
      flash.current.visible = p > 0 && p < 1;
      flash.current.scale.setScalar(3.4 + p * 2);
      built.flashMat.opacity = Math.sin(Math.PI * Math.min(1, p * 1.15)) * 0.8 * power;
    }
    if (rune.current) {
      const p = clamp01(age / 1.5);
      rune.current.rotation.z = age * 0.9;
      rune.current.scale.setScalar(4.6 * (0.7 + 0.3 * easeOutCubic(clamp01(age / 0.4))));
      built.runeMat.opacity = 0.4 * clamp01(age / 0.12) * (1 - clamp01((p - 0.55) / 0.45)) * power;
    }
    if (ring.current) {
      const p = clamp01((age - 0.28) / 0.8);
      ring.current.visible = p > 0 && p < 1;
      ring.current.scale.setScalar(1 + easeOutCubic(p) * 3.3);
      built.ringMat.opacity = (1 - p) * 0.7 * power;
    }
  });

  return (
    <group ref={root} visible={false}>
      <mesh
        ref={rune}
        geometry={CIRCLE_GEO}
        material={built.runeMat}
        position={[0, TOP_Y + 0.05, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      >
      </mesh>
      <sprite ref={flash} material={built.flashMat} position={[0, 1.3, 0]} visible={false} raycast={() => null} />
      <mesh
        ref={ring}
        geometry={SHOCK_GEO}
        material={built.ringMat}
        position={[0, TOP_Y + 0.08, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
    </group>
  );
}

// ---- Gentle charge-up: what a self-cast of an attack spell looks like (never hostile) --
const CHARGE_MOTES = 44;

function ChargeEffect({ burst, power }: EffectProps) {
  const root = useRef<THREE.Group>(null!);
  const ring = useRef<THREE.Mesh>(null!);
  const bloom = useRef<THREE.Sprite>(null!);
  const glow = useRef<THREE.Mesh>(null!);
  const cool = burst.vfxType === "LIGHTNING" || burst.vfxType === "GLITCH";

  const built = useMemo(() => {
    const r = seeded(burst.id, 14);
    const seeds = Array.from({ length: CHARGE_MOTES }, () => ({
      a: r() * Math.PI * 2,
      rad: 0.6 + r() * 0.5,
      phase: r() * 0.35,
      spin: 1.4 + r() * 1.4,
    }));
    const positions = new Float32Array(CHARGE_MOTES * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const tint = cool ? "#a8d8ff" : "#ffd98a";
    const moteMat = new THREE.PointsMaterial({
      map: softTexture(),
      color: tint,
      size: 0.24,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    const ringMat = shockMat(cool ? "#9fd0ff" : "#ffd27a");
    const bloomMat = spriteMat(cool ? "#cfe6ff" : "#ffe3a0", true, 0, "rays");
    const glowM = new THREE.MeshBasicMaterial({
      color: cool ? "#8cc8ff" : "#ffcf6a",
      map: softTexture(),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return { seeds, positions, geo, moteMat, ringMat, bloomMat, glowM, disposables: [geo, moteMat, ringMat, bloomMat, glowM] as Disposable[] };
  }, [burst, cool]);

  useDispose(built.disposables);

  useFrame(() => {
    const age = ageOf(burst);
    const g = root.current;
    if (!g) return;
    g.visible = age >= 0 && age < 1.9;
    if (!g.visible) return;
    const env = clamp01(age / 0.25) * (1 - clamp01((age - 1.15) / 0.7));
    const pos = built.positions;
    for (let i = 0; i < CHARGE_MOTES; i++) {
      const s = built.seeds[i];
      const prog = clamp01((age - s.phase) / 0.85);
      const rad = (3.3 - 2.9 * easeOutCubic(prog)) * s.rad;
      const ang = s.a + age * s.spin;
      pos[i * 3] = Math.cos(ang) * rad;
      pos[i * 3 + 1] = TOP_Y + 0.15 + prog * 1.5;
      pos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    (built.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    built.moteMat.opacity = 0.8 * env * power;
    if (ring.current) {
      const p = clamp01(age / 0.9);
      ring.current.visible = p < 1;
      ring.current.scale.setScalar(3.6 - 2.6 * easeOutCubic(p));
      built.ringMat.opacity = Math.sin(Math.PI * p) * 0.5 * power;
    }
    if (bloom.current) {
      const p = clamp01((age - 0.85) / 0.5);
      bloom.current.visible = p > 0 && p < 1;
      bloom.current.scale.setScalar(2.2 + p * 1.4);
      built.bloomMat.opacity = Math.sin(Math.PI * p) * 0.45 * power;
    }
    if (glow.current) glow.current.scale.setScalar(5);
    built.glowM.opacity = 0.2 * env * power;
  });

  return (
    <group ref={root} visible={false}>
      <mesh
        ref={glow}
        geometry={CIRCLE_GEO}
        material={built.glowM}
        position={[0, TOP_Y + 0.04, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <mesh
        ref={ring}
        geometry={SHOCK_GEO}
        material={built.ringMat}
        position={[0, TOP_Y + 0.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        raycast={() => null}
      />
      <sprite ref={bloom} material={built.bloomMat} position={[0, 1.2, 0]} visible={false} raycast={() => null} />
      <points geometry={built.geo} material={built.moteMat} frustumCulled={false} raycast={() => null} />
    </group>
  );
}

// =====================================================================================
// Dispatcher + shared strobe light
// =====================================================================================
if (typeof window !== "undefined") preloadSheets();

interface PaintedLayer {
  sheet: SheetName;
  /** Seconds after the burst starts that the flipbook begins. */
  delay: number;
  duration: number;
  /** World size of the quad per struck tile. */
  size: number;
  y: number;
  mode: "billboard" | "flat";
  /** Which tiles get one: every struck tile, or only the first (one big centrepiece). */
  perTile: boolean;
  opacity: number;
  additive?: boolean;
  /** Shift from the tile (or board centre) in tray units. */
  dx?: number;
  dz?: number;
}

/** Painted animation that plays on top of each effect's 3D geometry. Meteors land after their travel time. */
const FLAT_Y = TOP_Y + 0.06; // decals have to sit above the cube tops or the cubes hide them
const PAINTED: Partial<Record<VfxBurst["vfxType"], PaintedLayer[]>> = {
  EXPLOSION: [{ sheet: "explosion", delay: 0, duration: 1.1, size: 2.3, y: 1.1, mode: "billboard", perTile: true, opacity: 0.95, additive: false }],
  METEOR: [{ sheet: "explosion", delay: METEOR_TRAVEL, duration: 1.2, size: 2.6, y: 1.2, mode: "billboard", perTile: true, opacity: 0.95, additive: false }],
  LIGHTNING: [{ sheet: "lightning", delay: 0.05, duration: 0.9, size: 2.8, y: FLAT_Y, mode: "flat", perTile: true, opacity: 0.95, additive: false }],
  FROST_NOVA: [{ sheet: "frost", delay: 0, duration: 1.5, size: 2.5, y: FLAT_Y, mode: "flat", perTile: true, opacity: 0.9, additive: false }],
  VORTEX: [{ sheet: "vortex", delay: 0, duration: 1.8, size: 4.6, y: FLAT_Y, mode: "flat", perTile: false, opacity: 0.95, additive: false }],
  GLITCH: [{ sheet: "glitch", delay: 0, duration: 1, size: 2.4, y: 1.0, mode: "billboard", perTile: true, opacity: 0.95, additive: false }],
  GOLD_BEAM: [{ sheet: "holy", delay: 0, duration: 1.6, size: 3.4, y: 1.4, mode: "billboard", perTile: false, opacity: 0.7, additive: false }],
  SUPERNOVA: [{ sheet: "holy", delay: 0, duration: 2, size: 4.8, y: 1.6, mode: "billboard", perTile: false, opacity: 0.75, additive: false }],
  INK: [
    { sheet: "ink", delay: 0, duration: 1.8, size: 2.5, y: FLAT_Y, mode: "flat", perTile: true, opacity: 0.92, additive: false },
  ],
  HEAL: [{ sheet: "heal", delay: 0, duration: 1.7, size: 4.4, y: 1.75, mode: "billboard", perTile: false, opacity: 0.95, additive: false }],
  PRISM: [{ sheet: "prism", delay: 0, duration: 1.7, size: 4.6, y: 1.4, mode: "billboard", perTile: false, opacity: 0.9, additive: false, dx: -0.6 }],
  SHIELD: [{ sheet: "shield", delay: 0, duration: 1.5, size: 4.5, y: 1.3, mode: "billboard", perTile: false, opacity: 0.62, additive: false }],
  TRAP_FLIP: [{ sheet: "trapflip", delay: 0, duration: 1.5, size: 3.9, y: 1.4, mode: "billboard", perTile: false, opacity: 0.85, additive: false }],
};

function PaintedLayers({ burst, power }: { burst: VfxBurst; power: number }) {
  const layers = PAINTED[burst.vfxType];
  const tiles = useMemo(() => pickTiles(burst, 6, 3), [burst]);
  if (!layers) return null;
  return (
    <>
      {layers.flatMap((layer, li) => {
        const targets = layer.perTile ? tiles : [tiles[0] ?? 12];
        return targets.map((idx, ti) => {
          // vortex and beams are centrepieces on the board, the rest land on the struck cube
          const centred = !layer.perTile;
          const base = centred ? { x: 0, z: 0 } : tileXZ(idx);
          const x = base.x + (layer.dx ?? 0);
          const z = base.z + (layer.dz ?? 0);
          return (
            <Flipbook
              key={`${burst.id}-${li}-${ti}`}
              sheet={layer.sheet}
              startedAt={burst.createdAt + (layer.delay + ti * 0.07) * 1000}
              durationSec={layer.duration}
              position={[x, layer.y, z]}
              size={layer.size * (0.85 + 0.15 * power)}
              mode={layer.mode}
              opacity={layer.opacity * power}
              additive={layer.additive ?? true}
              spin={(hash01(ti + li, 3) - 0.5) * Math.PI}
            />
          );
        });
      })}
    </>
  );
}

/** Sheets that read as an attack: when a spell with one of them is cast only on its own caster, the gentle charge-up plays instead. */
const HARSH_SHEETS = new Set<BurstSheetName>(["dragonfire", "cracks", "emp", "static", "slash", "shockwave"]);
/** Bright, glowing sheets are added to the light under them; the rest are painted over it. */
const GLOW_SHEETS = new Set<BurstSheetName>(["stardust", "starburst", "marquee", "disco", "static", "emp", "speed", "shockwave", "slash", "heartbeat"]);

/** The painted art a burst plays, or undefined when it keeps the plain burst of its family (or must stay gentle). */
function artFor(burst: VfxBurst): CardBurstArt | undefined {
  const art = burstArtFor(burst.cardId);
  if (!art) return undefined;
  if (burstTone(burst) === "selfcast" && HARSH_SHEETS.has(art.main)) return undefined;
  return art;
}

// =====================================================================================
// Board-wide reach: the big sheets cover the whole tray, and the cubes feel them
// =====================================================================================
/** How far across the tray a sweep travels, in tray units (the frame is about 5.5 across). */
const SWEEP_LENGTH = 7.0;

interface ReachPlan {
  reach: SheetReach;
  /** The struck cube (or a seeded spot): where a ring bursts from and a sweep leaves from. */
  ox: number;
  oz: number;
  /** Unit heading of a sweep, from the struck cube across the board. */
  hx: number;
  hz: number;
  /** Where a sweep starts (the struck cube on an edge, else the edge behind the heading). */
  sx: number;
  sz: number;
  /** Screen roll of a billboard that should point the way it travels. */
  roll: number;
  jitter: { size: number; spin: number };
}

function planReach(burst: VfxBurst, reach: SheetReach): ReachPlan {
  const r = seeded(burst.id, 21);
  const tile = pickTiles(burst, 1, 1)[0] ?? 12;
  const o = tileXZ(tile);
  const away = Math.hypot(o.x, o.z);
  let ang: number;
  if (away > 1.2) {
    // from the struck cube across the middle, a little off true so two casts never run the same line
    ang = Math.atan2(-o.z, -o.x) + (r() - 0.5) * 0.7;
  } else {
    ang = r() * Math.PI * 2;
  }
  const hx = Math.cos(ang);
  const hz = Math.sin(ang);
  // an edge cube breathes from where it stands; a middle cube makes the effect sweep in from the edge behind it
  const sx = away > 1.2 ? o.x : -hx * 3.3 + (r() - 0.5) * 0.8;
  const sz = away > 1.2 ? o.z : -hz * 3.3 + (r() - 0.5) * 0.8;
  return {
    reach,
    ox: o.x,
    oz: o.z,
    hx,
    hz,
    sx,
    sz,
    roll: Math.atan2(-hz, hx),
    jitter: { size: 0.94 + r() * 0.12, spin: (r() - 0.5) * Math.PI },
  };
}

/** Drives the shared "front" the cubes react to (hop, lean, flash) for as long as the effect crosses the tray. */
function FrontDriver({
  burst,
  plan,
  color,
  seconds,
  power,
}: {
  burst: VfxBurst;
  plan: ReachPlan;
  color: string;
  seconds: number;
  power: number;
}) {
  const kind: FrontKind = plan.reach === "sweep" ? "sweep" : plan.reach === "pull" ? "pull" : "ring";
  useEffect(() => () => clearFront(burst.id), [burst.id]);
  useFrame(() => {
    if (prefersReducedMotion()) return;
    const now = Date.now();
    const age = (now - burst.createdAt) / 1000;
    if (age < 0 || age > seconds) {
      clearFront(burst.id);
      return;
    }
    const f = getFront();
    const env = Math.min(1, age / 0.1) * (1 - clamp01((age - (seconds - 0.45)) / 0.45));
    f.owner = burst.id;
    f.kind = kind;
    f.color = color;
    f.until = now + 120;
    f.power = env * power * (plan.reach === "fill" ? 0.5 : 1);
    if (kind === "sweep") {
      const travel = seconds * 0.55;
      const d = SWEEP_LENGTH * easeOutCubic(clamp01(age / travel));
      f.x = plan.sx + plan.hx * d;
      f.z = plan.sz + plan.hz * d;
      f.dx = plan.hx;
      f.dz = plan.hz;
      f.radius = 2.5;
    } else if (kind === "pull") {
      f.x = 0;
      f.z = 0;
      f.radius = 4.6 * (1 - clamp01(age / (seconds * 0.7))) + 0.2;
      f.band = 1.15;
    } else {
      f.x = plan.ox;
      f.z = plan.oz;
      f.radius = 7.6 * easeOutCubic(clamp01(age / (seconds * (plan.reach === "fill" ? 0.9 : 0.6))));
      f.band = plan.reach === "fill" ? 1.7 : 0.95;
    }
  });
  return null;
}

/** Sparks that leave every cube a spell is moving, and a puff where each one lands: the effect follows the cubes. */
function CubeTrails({ burst, light }: { burst: VfxBurst; light: string }) {
  const MAX = 260;
  const pool = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(MAX * 3);
    const col = new Float32Array(MAX * 3);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({
      size: 0.42,
      map: softTexture(),
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return {
      geo,
      mat,
      pos,
      col,
      base: new Float32Array(MAX * 3),
      vel: new Float32Array(MAX * 3),
      life: new Float32Array(MAX),
      next: 0,
      landed: new Map<number, number>(),
      a: new THREE.Color(),
      b: new THREE.Color(light),
    };
  }, [light]);
  useEffect(
    () => () => {
      pool.geo.dispose();
      pool.mat.dispose();
    },
    [pool]
  );
  const rand = useMemo(() => seeded(burst.id, 31), [burst.id]);

  useFrame((_, dtRaw) => {
    if (prefersReducedMotion()) return;
    const dt = Math.min(dtRaw, 0.05);
    const now = Date.now();
    const age = (now - burst.createdAt) / 1000;
    const { pos, col, base, vel, life, a, b } = pool;
    const spawn = (x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, mix: number) => {
      const i = pool.next;
      pool.next = (i + 1) % MAX;
      pos[i * 3] = x;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = z;
      vel[i * 3] = vx;
      vel[i * 3 + 1] = vy;
      vel[i * 3 + 2] = vz;
      a.copy(c).lerp(b, mix);
      base[i * 3] = a.r;
      base[i * 3 + 1] = a.g;
      base[i * 3 + 2] = a.b;
      life[i] = 1;
    };
    if (age > -0.4 && age < 4.8) {
      let budget = 10;
      for (const [idx, tr] of liveTracks()) {
        if (now - tr.stamp > 160) continue;
        if (budget > 0 && tr.speed > 0.9 && rand() < Math.min(1, 0.35 + tr.speed * 0.05)) {
          const w = tr.size * 0.32;
          a.set(tr.color);
          spawn(
            tr.x + (rand() - 0.5) * w,
            tr.y + (rand() - 0.5) * w,
            tr.z + (rand() - 0.5) * w,
            (rand() - 0.5) * 0.5,
            0.25 + rand() * 0.5,
            (rand() - 0.5) * 0.5,
            a,
            0.35
          );
          budget -= 1;
        }
        const seen = pool.landed.get(idx) ?? 0;
        if (tr.landedAt > seen) {
          pool.landed.set(idx, tr.landedAt);
          if (now - tr.landedAt < 300) {
            a.set(tr.color);
            const base0 = new THREE.Color().copy(a);
            for (let k = 0; k < 6; k++) {
              const t = (k / 6) * Math.PI * 2 + rand();
              spawn(tr.x, 0.18, tr.z, Math.cos(t) * 1.3, 0.35 + rand() * 0.4, Math.sin(t) * 1.3, base0, 0.5);
            }
          }
        }
      }
    }
    let alive = false;
    for (let i = 0; i < MAX; i++) {
      if (life[i] <= 0) {
        col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = 0;
        continue;
      }
      alive = true;
      life[i] -= dt / 0.62;
      vel[i * 3 + 1] -= 1.1 * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      const f = Math.max(0, life[i]);
      const k = f * f;
      col[i * 3] = base[i * 3] * k;
      col[i * 3 + 1] = base[i * 3 + 1] * k;
      col[i * 3 + 2] = base[i * 3 + 2] * k;
    }
    pool.geo.attributes.position.needsUpdate = alive;
    pool.geo.attributes.color.needsUpdate = alive;
  });

  return <points geometry={pool.geo} material={pool.mat} frustumCulled={false} raycast={() => null} renderOrder={4} />;
}

/** A spell's own painted art, as big as the spell: it crosses, fills, rings or gathers the whole tray and reaches the cubes. */
function ArtLayers({ burst, art, power }: { burst: VfxBurst; art: CardBurstArt; power: number }) {
  const tiles = useMemo(() => pickTiles(burst, 4, 2), [burst]);
  const main = SHEET_LOOK[art.main];
  const accent = SHEET_LOOK[art.accent];
  const reach = SHEET_REACH[art.main];
  const plan = useMemo(() => planReach(burst, reach), [burst, reach]);
  const sizeScale = 0.85 + 0.15 * power;
  const mainAdd = GLOW_SHEETS.has(art.main);
  const flat = main.mode === "flat";
  const y = flat ? FLAT_Y : main.y;
  const common = { mode: main.mode, additive: mainAdd } as const;

  let centrepiece: React.ReactNode;
  if (reach === "sweep") {
    // a wall of it travels from the struck cube across the board, one flipbook after the next
    const N = 7;
    const travel = main.seconds * 0.55;
    centrepiece = Array.from({ length: N }, (_, i) => {
      const u = i / (N - 1);
      return (
        <Flipbook
          key={`${burst.id}-sweep-${i}`}
          sheet={art.main}
          startedAt={burst.createdAt + u * travel * 1000 * 0.9}
          durationSec={Math.max(0.9, main.seconds * 0.58)}
          position={[plan.sx + plan.hx * SWEEP_LENGTH * u, flat ? FLAT_Y : Math.min(main.y, 1.25), plan.sz + plan.hz * SWEEP_LENGTH * u]}
          size={Math.max(3.6, main.size * 0.82) * sizeScale}
          opacity={(0.9 - 0.12 * u) * power}
          spin={plan.jitter.spin + i * 0.7}
          roll={plan.roll}
          {...common}
        />
      );
    });
  } else if (reach === "fill") {
    // patches bloom one after another until the whole board is covered
    const spots: [number, number][] = [
      [0, 0],
      [-1.7, -1.6],
      [1.7, -1.5],
      [-1.6, 1.7],
      [1.6, 1.6],
      [0, -2.4],
      [0, 2.4],
    ];
    const order = spots
      .map((p, i) => ({ p, d: Math.hypot(p[0] - plan.ox, p[1] - plan.oz), i }))
      .sort((m, n) => m.d - n.d);
    centrepiece = order.map(({ p }, i) => (
      <Flipbook
        key={`${burst.id}-fill-${i}`}
        sheet={art.main}
        startedAt={burst.createdAt + i * 0.13 * 1000}
        durationSec={main.seconds * 0.82}
        position={[p[0] + (hash01(i, 71) - 0.5) * 0.5, y, p[1] + (hash01(i, 72) - 0.5) * 0.5]}
        size={Math.max(3.4, main.size * 0.76) * sizeScale}
        opacity={0.92 * power}
        spin={plan.jitter.spin + i * 1.3}
        {...common}
      />
    ));
  } else {
    // a ring bursts from the struck cube and a pull gathers at the middle: one big sheet, larger than the tray
    const at = reach === "pull" ? { x: 0, z: 0 } : { x: plan.ox * 0.55, z: plan.oz * 0.55 };
    centrepiece = (
      <Flipbook
        key={`${burst.id}-main`}
        sheet={art.main}
        startedAt={burst.createdAt}
        durationSec={main.seconds}
        position={[at.x, y, at.z]}
        size={main.size * (reach === "pull" ? 1.28 : 1.38) * plan.jitter.size * sizeScale}
        opacity={0.95 * power}
        spin={plan.jitter.spin}
        {...common}
      />
    );
  }

  return (
    <>
      {centrepiece}
      <FrontDriver burst={burst} plan={plan} color={main.light} seconds={main.seconds} power={power} />
      <CubeTrails burst={burst} light={main.light} />
      {tiles.map((idx, ti) => {
        const at = tileXZ(idx);
        const aflat = accent.mode === "flat";
        return (
          <Flipbook
            key={`${burst.id}-accent-${ti}`}
            sheet={art.accent}
            startedAt={burst.createdAt + (0.18 + ti * 0.09) * 1000}
            durationSec={accent.seconds * 0.8}
            position={[at.x, aflat ? FLAT_Y : Math.min(accent.y, 1.1), at.z]}
            size={Math.min(2.7, accent.size * 0.5) * sizeScale}
            mode={accent.mode}
            opacity={0.88 * power}
            additive={GLOW_SHEETS.has(art.accent)}
            spin={(hash01(ti, 5) - 0.5) * Math.PI}
          />
        );
      })}
    </>
  );
}

function BurstEffect({ burst }: { burst: VfxBurst }) {
  const power = burst.isOutgoing ? 0.6 : 1;
  const art = artFor(burst);
  // An attack spell cast only on its own caster is a buff: show a gentle charge-up, never bolts or blasts
  if (!art && HARSH_VFX.has(burst.vfxType) && burstTone(burst) === "selfcast") {
    return <ChargeEffect burst={burst} power={1} />;
  }
  // a spell with art of its own replaces the generic burst of its family (or adds to it for the old signature bursts)
  const own = art?.mode === "replace";
  return (
    <>
      {!own && <BurstGeometry burst={burst} power={power} />}
      {!own && <PaintedLayers burst={burst} power={power} />}
      {art && <ArtLayers burst={burst} art={art} power={power} />}
    </>
  );
}

function BurstGeometry({ burst, power }: { burst: VfxBurst; power: number }) {
  switch (burst.vfxType) {
    case "LIGHTNING":
      return <LightningEffect burst={burst} power={power} />;
    case "METEOR":
      return <MeteorEffect burst={burst} power={power} />;
    case "EXPLOSION":
      return <ExplosionEffect burst={burst} power={power} />;
    case "GLITCH":
      return <GlitchEffect burst={burst} power={power} />;
    case "FROST_NOVA":
      return <FrostEffect burst={burst} power={power} />;
    case "VORTEX":
      return <VortexEffect burst={burst} power={power} />;
    case "GOLD_BEAM":
    case "SUPERNOVA":
      return <BeamEffect burst={burst} power={power} />;
    case "INK":
      return <InkEffect burst={burst} power={power} />;
    case "HEAL":
      return <HealEffect burst={burst} power={power} />;
    case "PRISM":
      return <PrismEffect burst={burst} power={power} />;
    case "SHIELD":
      return <ShieldEffect burst={burst} power={power} />;
    case "TRAP_FLIP":
      return <TrapFlipEffect burst={burst} power={power} />;
    default:
      return null;
  }
}

export function BoardSpellVFX({ vfxBursts }: { vfxBursts: VfxBurst[] }) {
  const lightRef = useRef<THREE.PointLight>(null!);

  useFrame(() => {
    const light = lightRef.current;
    if (!light) return;
    const now = Date.now();
    let best = 0;
    let bestColor = "#bfe6ff";
    let bestY = 7;

    for (const b of vfxBursts) {
      const age = (now - b.createdAt) / 1000;
      if (age < 0) continue;
      const pw = b.isOutgoing ? 0.55 : 1;
      let inten = 0;
      let color = bestColor;
      let y = 7;
      const art = artFor(b);
      if (!art && HARSH_VFX.has(b.vfxType) && burstTone(b) === "selfcast") {
        // a buff, not an attack: one soft glow as the charge-up lands, no strobe
        if (age < 1.6) {
          inten = 16 * Math.sin(Math.PI * clamp01(age / 1.6));
          color = b.vfxType === "LIGHTNING" || b.vfxType === "GLITCH" ? "#bfe0ff" : "#ffd98a";
          y = 4;
        }
        if (inten > best) {
          best = inten;
          bestColor = color;
          bestY = y;
        }
        continue;
      }
      if (art && art.mode === "replace") {
        // the spell's own painted burst throws its own colour of light, swelling and fading with the flipbook
        const look = SHEET_LOOK[art.main];
        if (age < look.seconds) {
          inten = 30 * Math.sin(Math.PI * clamp01(age / look.seconds));
          color = look.light;
          y = 4;
        }
      } else switch (b.vfxType) {
        case "LIGHTNING":
          if (age < 0.8) {
            const on = (Math.floor(age * 28) * 37) % 7 < 4 ? 1 : 0.12;
            inten = 230 * (1 - age / 0.8) * on;
            color = "#cfeaff";
          }
          break;
        case "EXPLOSION":
          if (age < 0.6) {
            inten = 90 * Math.pow(1 - age / 0.6, 1.6);
            color = "#ff9a3c";
            y = 3.2;
          }
          break;
        case "METEOR": {
          const a = age - METEOR_TRAVEL;
          if (a >= 0 && a < 0.7) {
            inten = 70 * Math.pow(1 - a / 0.7, 1.5);
            color = "#ff8a2a";
            y = 3.5;
          }
          break;
        }
        case "GOLD_BEAM":
        case "SUPERNOVA":
          if (age < 1.6) {
            inten =
              (b.vfxType === "SUPERNOVA" ? 90 : 60) *
              Math.min(1, age / 0.2) *
              (1 - clamp01((age - 1.0) / 0.6));
            color = "#ffd36b";
            y = 5;
          }
          break;
        case "FROST_NOVA":
          if (age < 1.4) {
            inten = 40 * Math.min(1, age / 0.2) * (1 - clamp01((age - 0.8) / 0.6));
            color = "#9fe3ff";
            y = 4;
          }
          break;
        case "HEAL":
          if (age < 1.5) {
            inten = 26 * Math.min(1, age / 0.2) * (1 - clamp01((age - 0.8) / 0.7));
            color = "#7dffb0";
            y = 4;
          }
          break;
        case "SHIELD":
          if (age < 1.4) {
            inten = 24 * Math.min(1, age / 0.25) * (1 - clamp01((age - 0.7) / 0.7));
            color = "#9fe0ff";
            y = 4.5;
          }
          break;
        case "PRISM":
          if (age < 1.2) {
            inten = 30 * Math.sin(Math.PI * clamp01(age / 1.2));
            color = `hsl(${Math.floor((age * 520) % 360)}, 90%, 78%)`;
            y = 4;
          }
          break;
        case "TRAP_FLIP":
          if (age >= 0.2 && age < 1.1) {
            inten = 46 * Math.sin(Math.PI * clamp01((age - 0.2) / 0.9));
            color = "#e879f9";
            y = 3.5;
          }
          break;
        default:
          break;
      }
      inten *= pw;
      if (inten > best) {
        best = inten;
        bestColor = color;
        bestY = y;
      }
    }

    light.intensity = best;
    if (best > 0) {
      light.color.set(bestColor);
      light.position.y = bestY;
    }
  });

  return (
    <group>
      <pointLight ref={lightRef} position={[0, 7, 0]} intensity={0} distance={26} decay={2} />
      {vfxBursts.map((b) => (
        <BurstEffect key={b.id} burst={b} />
      ))}
    </group>
  );
}
