import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode } from "react";
import {
  CylinderGeometry,
  DoubleSide,
  type Group,
  type Mesh,
  MeshStandardMaterial,
  type Texture,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { MatchPhase } from "@wordfactory/shared";
import { damp, hash01 } from "./constants";
import {
  getBrushedMetal,
  getFelt,
  getHexNutTexture,
  getRailWood,
  getScrewTexture,
  getSlabWood,
  rotatedCopy,
} from "./materialTextures";

const OUTER = 6.6;
const INNER = 5.5;
const RIM = (OUTER - INNER) / 2;

const slabGeo = new RoundedBoxGeometry(OUTER, 0.34, OUTER, 4, 0.12);
const railLongGeo = new RoundedBoxGeometry(OUTER, 0.5, RIM, 3, 0.1);
const railSideGeo = new RoundedBoxGeometry(RIM, 0.5, INNER, 3, 0.1);
const lidGeo = new RoundedBoxGeometry(OUTER - 0.1, 2.5, OUTER - 0.1, 4, 0.3);

/** The cradle dividers for an N x N tray: N + 1 lines spread over the same 5 x 5 frame (6 lines for a classic tray). */
function dividerPositions(n: number): number[] {
  const step = INNER_PLAY / n;
  return Array.from({ length: n + 1 }, (_, i) => (i - n / 2) * step);
}
const INNER_PLAY = 5;

/** Built once: painted wood, felt and lathe-turned brass shared by the whole tray. */
let trayMats: ReturnType<typeof buildTrayMats> | null = null;

function woodSet(src: ReturnType<typeof getRailWood>, repeat: [number, number], rotate: boolean) {
  const cut = (t: typeof src.map) => {
    const c = rotate ? rotatedCopy(t) : t.clone();
    c.repeat.set(repeat[0], repeat[1]);
    c.needsUpdate = true;
    return c;
  };
  return { map: cut(src.map), bump: cut(src.bump), rough: cut(src.rough) };
}

/** A brass copy whose three maps repeat `repeat` times, so a thin strip shows the picture at its true scale. */
function brassSet(repeat: [number, number]) {
  const b = getBrushedMetal();
  const cut = (t: typeof b.map) => {
    const c = t.clone();
    c.repeat.set(repeat[0], repeat[1]);
    c.needsUpdate = true;
    return c;
  };
  return { map: cut(b.map), bump: cut(b.bump), rough: cut(b.rough) };
}

// Screw and bolt head positions on the rail tops. The long rails run along X, the side rails along Z.
const RAIL_C = INNER / 2 + RIM / 2;
const RAIL_TOP = 0.33;
const FIXINGS: { x: number; z: number; kind: "screw" | "bolt"; turn: number }[] = [];
for (const sgn of [-1, 1]) {
  for (const [along, kind] of [[-1.75, "screw"], [0, "bolt"], [1.75, "screw"]] as const) {
    const turn = (along * 2.3 + sgn * 0.9) % Math.PI;
    // the front rail's middle is left bare: the five-letter gems (BoardEffects) sit there
    if (!(sgn === 1 && along === 0)) FIXINGS.push({ x: along, z: sgn * RAIL_C, kind, turn });
    FIXINGS.push({ x: sgn * RAIL_C, z: along, kind, turn: turn + 0.7 });
  }
}
const screwGeo = new CylinderGeometry(0.1, 0.116, 0.045, 32);
const boltGeo = new CylinderGeometry(0.15, 0.15, 0.07, 6);
const studGeo = new CylinderGeometry(0.23, 0.26, 0.17, 6);

function buildTrayMats() {
  const rail = getRailWood();
  const slab = getSlabWood();
  const brassLong = brassSet([4, 0.12]);
  const brassSide = brassSet([0.12, 4]);
  const head = brassSet([1, 1]);
  const flank = new MeshStandardMaterial({
    map: head.map,
    metalness: 1,
    roughness: 0.7,
    roughnessMap: head.rough,
    bumpMap: head.bump,
    bumpScale: 0.4,
    envMapIntensity: 1.6,
  });
  const cap = (tex: Texture) =>
    new MeshStandardMaterial({ map: tex, color: "#ffffff", metalness: 0.6, roughness: 0.42, envMapIntensity: 1.3 });
  return {
    brassLong,
    brassSide,
    // [side, top, bottom] for a cylinder: the picture is on the top face only
    screwMats: [flank, cap(getScrewTexture()), flank],
    boltMats: [flank, cap(getHexNutTexture()), flank],
    railLong: woodSet(rail, [0.55, 0.22], false),
    railSide: woodSet(rail, [0.55, 0.22], true),
    slab: woodSet(slab, [0.6, 0.6], false),
    divider: woodSet(slab, [0.5, 0.05], false),
    felt: getFelt(),
  };
}

function useTrayMats() {
  trayMats ??= buildTrayMats();
  return trayMats;
}
const TAU = Math.PI * 2;

/** Whole-tray chaos looks from the Chaos Relics (#142-#146): the table sways, rolls, beats, bounces or flips. */
export interface TrayFx {
  tipsy: boolean;
  seas: boolean;
  pulse: boolean;
  trampoline: boolean;
  mirrorY: boolean;
  /** Leaning Tower (#196): the tray tilts to one side and sways. */
  lean: boolean;
  /** Rumble Tray (#174): the tray shudders and rattles. */
  rumble: boolean;
}

export const NO_TRAY_FX: TrayFx = {
  tipsy: false,
  seas: false,
  pulse: false,
  trampoline: false,
  mirrorY: false,
  lean: false,
  rumble: false,
};

interface FactoryTrayProps {
  phase: MatchPhase;
  quarterTurns: number;
  flip180: boolean;
  mirrorX: boolean;
  gyroSpin: boolean;
  carousel90: boolean;
  quakeTriggerSeq: number;
  /** Side length of the tray: the dividers follow it (the frame itself never changes size). */
  size?: number;
  fx?: TrayFx;
  children: ReactNode;
}

export function FactoryTray({
  phase,
  quarterTurns,
  flip180,
  mirrorX,
  gyroSpin,
  carousel90,
  quakeTriggerSeq,
  size = 5,
  fx = NO_TRAY_FX,
  children,
}: FactoryTrayProps) {
  const dividers = useMemo(() => dividerPositions(size), [size]);
  const tm = useTrayMats();
  const root = useRef<Group>(null);
  const lid = useRef<Mesh>(null);
  const lidMat = useRef<MeshStandardMaterial>(null);
  const s = useRef({
    rotBase: 0,
    spin: 0,
    carousel: 0,
    carouselClock: 0,
    flip: 0,
    mirror: 1,
    mirrorZ: 1,
    tipsy: 0,
    seas: 0,
    pulse: 0,
    bounce: 0,
    lean: 0,
    rumble: 0,
    seenQuake: quakeTriggerSeq,
    jolt: -1,
    lift: 0,
  });

  if (s.current.seenQuake !== quakeTriggerSeq) {
    s.current.seenQuake = quakeTriggerSeq;
    s.current.jolt = -2;
  }

  useFrame((state, dtRaw) => {
    const g = root.current;
    if (!g) return;
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime;
    const k = s.current;

    // Smooth clockwise 90° spins matching the RotateCw HUD button
    const target = -quarterTurns * (Math.PI / 2);
    k.rotBase = damp(k.rotBase, target, 12, dt);

    if (gyroSpin) k.spin += dt * 1.7;
    else k.spin = damp(k.spin, Math.round(k.spin / TAU) * TAU, 5, dt);

    if (carousel90) {
      k.carouselClock += dt;
      if (k.carouselClock >= 3) {
        k.carouselClock -= 3;
        k.carousel += Math.PI / 2;
      }
    } else {
      k.carouselClock = 0;
      k.carousel = damp(k.carousel, Math.round(k.carousel / TAU) * TAU, 5, dt);
    }

    k.flip = damp(k.flip, flip180 ? Math.PI : 0, 7, dt);
    k.mirror = damp(k.mirror, mirrorX ? -1 : 1, 12, dt);

    if (k.jolt === -2) k.jolt = t;
    let jx = 0;
    let jz = 0;
    let jy = 0;
    if (k.jolt >= 0) {
      const u = (t - k.jolt) / 0.75;
      if (u >= 1) k.jolt = -1;
      else {
        const a = (1 - u) * 0.2;
        jx = Math.sin(t * 60) * a;
        jz = Math.cos(t * 53) * a;
        jy = Math.abs(Math.sin(t * 40)) * a * 0.5;
      }
    }

    let tx = 0;
    let tz = 0;
    if (phase === "COUNTDOWN") {
      tx = Math.sin(t * 34) * 0.07;
      tz = Math.cos(t * 29) * 0.07;
    }

    // Chaos looks fade in and out so a relic never snaps the table
    k.mirrorZ = damp(k.mirrorZ, fx.mirrorY ? -1 : 1, 10, dt);
    k.tipsy = damp(k.tipsy, fx.tipsy ? 1 : 0, 3, dt);
    k.seas = damp(k.seas, fx.seas ? 1 : 0, 3, dt);
    k.pulse = damp(k.pulse, fx.pulse ? 1 : 0, 6, dt);
    k.bounce = damp(k.bounce, fx.trampoline ? 1 : 0, 6, dt);
    k.lean = damp(k.lean, fx.lean ? 1 : 0, 3, dt);
    k.rumble = damp(k.rumble, fx.rumble ? 1 : 0, 8, dt);

    let wobX = 0;
    let wobZ = 0;
    let wobY = 0;
    let slide = 0;
    let slideZ = 0;
    let yaw = 0;
    let swell = 1;
    if (k.tipsy > 0.001) {
      // A drunk's night: every beat of about 0.8 s the tray picks a fresh random direction to stagger toward, lurches
      // there, overshoots and rings back, hops off the table on the big ones and skids sideways with a twist.
      const beat = t * 1.25;
      const bi = Math.floor(beat);
      const f = beat - bi;
      const e = f * f * (3 - 2 * f);
      const kick = (n: number, salt: number) => hash01(n, salt) * 2 - 1;
      const lerpKick = (salt: number) => kick(bi, salt) * (1 - e) + kick(bi + 1, salt) * e;
      const ring = Math.exp(-f * 4.5) * Math.sin(f * 38);
      const big = 0.55 + 0.45 * Math.abs(kick(bi, 9));
      wobZ += (lerpKick(1) * 0.2 * big + ring * 0.09 * kick(bi, 3) + Math.sin(t * 5.3) * 0.02) * k.tipsy;
      wobX += (lerpKick(2) * 0.15 * big + ring * 0.07 * kick(bi, 4) + Math.sin(t * 4.1 + 1) * 0.02) * k.tipsy;
      slide += (lerpKick(5) * 0.34 + Math.sin(t * 2.3) * 0.08) * k.tipsy;
      slideZ += (lerpKick(6) * 0.22 + Math.cos(t * 1.9) * 0.05) * k.tipsy;
      yaw += (lerpKick(7) * 0.12 + ring * 0.05) * k.tipsy;
      wobY += Math.pow(Math.max(0, Math.sin(f * Math.PI)), 3) * 0.22 * Math.abs(kick(bi, 8)) * k.tipsy;
    }
    if (k.seas > 0.001) {
      wobX += Math.sin(t * 1.15) * 0.11 * k.seas;
      wobZ += Math.sin(t * 0.8 + 2) * 0.1 * k.seas;
      wobY += Math.sin(t * 1.15 + 0.6) * 0.14 * k.seas;
    }
    if (k.pulse > 0.001) {
      // lub-dub: two quick beats, then a rest
      const beat =
        Math.pow(Math.max(0, Math.sin(t * 7.2)), 8) + 0.6 * Math.pow(Math.max(0, Math.sin(t * 7.2 - 1.25)), 8);
      swell += beat * 0.055 * k.pulse;
    }
    if (k.bounce > 0.001) {
      const hop = Math.abs(Math.sin(t * 3.4));
      wobY += hop * 0.95 * k.bounce;
      wobX += Math.sin(t * 3.4) * 0.025 * k.bounce;
    }

    if (k.lean > 0.001) {
      // A steady list to one side with a slow creak on top
      wobZ += (0.17 + Math.sin(t * 0.9) * 0.045) * k.lean;
      wobX += Math.sin(t * 0.7 + 1.3) * 0.035 * k.lean;
    }
    let shudderX = 0;
    let shudderZ = 0;
    if (k.rumble > 0.001) {
      shudderX = Math.sin(t * 61) * 0.045 * k.rumble;
      shudderZ = Math.cos(t * 53) * 0.045 * k.rumble;
      wobY += Math.abs(Math.sin(t * 37)) * 0.035 * k.rumble;
    }

    g.position.set(jx + tx + slide + shudderX, jy + wobY, jz + tz + shudderZ + slideZ);
    g.rotation.x = wobX;
    g.rotation.z = wobZ;
    g.rotation.y = k.rotBase + k.spin + k.carousel + k.flip + yaw;
    g.scale.set(k.mirror * swell, swell, k.mirrorZ * swell);

    const lidEl = lid.current;
    if (lidEl) {
      const open = phase !== "COUNTDOWN" && phase !== "LOBBY";
      k.lift = damp(k.lift, open ? 1 : 0, 5, dt);
      lidEl.position.set(0, 1.6 + k.lift * 5, 0);
      lidEl.rotation.z = k.lift * 0.25;
      lidEl.visible = k.lift < 0.985;
      if (lidMat.current) lidMat.current.opacity = 0.26 * (1 - k.lift);
    }
  });

  return (
    <group ref={root}>
      {/* Walnut base slab */}
      <mesh geometry={slabGeo} position={[0, -0.2, 0]} receiveShadow castShadow>
        <meshStandardMaterial
          map={tm.slab.map}
          bumpMap={tm.slab.bump}
          bumpScale={0.8}
          roughnessMap={tm.slab.rough}
          roughness={0.9}
          metalness={0.05}
        />
      </mesh>
      {/* Recessed slate felt with fibre, mottling and baked edge shadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]} receiveShadow>
        <planeGeometry args={[INNER, INNER]} />
        <meshStandardMaterial
          map={tm.felt.map}
          bumpMap={tm.felt.bump}
          bumpScale={0.6}
          roughnessMap={tm.felt.rough}
          roughness={1}
          metalness={0}
        />
      </mesh>
      {/* Sculpted walnut rails */}
      {[-1, 1].map((sgn) => (
        <mesh
          key={`l${sgn}`}
          geometry={railLongGeo}
          position={[0, 0.08, sgn * (INNER / 2 + RIM / 2)]}
          castShadow
          receiveShadow
        >
          <meshPhysicalMaterial
            map={tm.railLong.map}
            bumpMap={tm.railLong.bump}
            bumpScale={1.4}
            roughnessMap={tm.railLong.rough}
            roughness={0.85}
            metalness={0.02}
            clearcoat={0.55}
            clearcoatRoughness={0.32}
          />
        </mesh>
      ))}
      {[-1, 1].map((sgn) => (
        <mesh
          key={`s${sgn}`}
          geometry={railSideGeo}
          position={[sgn * (INNER / 2 + RIM / 2), 0.08, 0]}
          castShadow
          receiveShadow
        >
          <meshPhysicalMaterial
            map={tm.railSide.map}
            bumpMap={tm.railSide.bump}
            bumpScale={1.4}
            roughnessMap={tm.railSide.rough}
            roughness={0.85}
            metalness={0.02}
            clearcoat={0.55}
            clearcoatRoughness={0.32}
          />
        </mesh>
      ))}
      {/* Brushed brass inner trim */}
      {[-1, 1].map((sgn) => (
        <group key={`b${sgn}`}>
          <mesh position={[0, 0.34, sgn * (INNER / 2 + 0.02)]} receiveShadow>
            <boxGeometry args={[INNER, 0.05, 0.06]} />
            <meshStandardMaterial
              map={tm.brassLong.map}
              metalness={1}
              roughness={0.8}
              roughnessMap={tm.brassLong.rough}
              bumpMap={tm.brassLong.bump}
              bumpScale={0.5}
              envMapIntensity={1.6}
            />
          </mesh>
          <mesh position={[sgn * (INNER / 2 + 0.02), 0.34, 0]} receiveShadow>
            <boxGeometry args={[0.06, 0.05, INNER]} />
            <meshStandardMaterial
              map={tm.brassSide.map}
              metalness={1}
              roughness={0.8}
              roughnessMap={tm.brassSide.rough}
              bumpMap={tm.brassSide.bump}
              bumpScale={0.5}
              envMapIntensity={1.6}
            />
          </mesh>
        </group>
      ))}
      {/* Brass corner hexagonal studs with subtle jade gems */}
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([x, z]) => (
        <group
          key={`${x}${z}`}
          position={[x * (OUTER / 2 - 0.28), 0.36, z * (OUTER / 2 - 0.28)]}
        >
          <mesh geometry={studGeo} material={tm.boltMats} castShadow rotation={[0, (x * z + 1) * 0.26, 0]} />
          <mesh position={[0, 0.115, 0]} scale={[1, 0.7, 1]}>
            <sphereGeometry args={[0.07, 14, 10]} />
            <meshPhysicalMaterial
              color="#7be0c3"
              emissive="#2fbf99"
              emissiveIntensity={0.55}
              roughness={0.12}
              clearcoat={1}
              clearcoatRoughness={0.05}
              transmission={0}
            />
          </mesh>
        </group>
      ))}
      {/* Brass screws and bolts holding the rails down */}
      {FIXINGS.map((f) => (
        <mesh
          key={`${f.x}_${f.z}`}
          geometry={f.kind === "screw" ? screwGeo : boltGeo}
          position={[f.x, RAIL_TOP + (f.kind === "screw" ? 0.02 : 0.03), f.z]}
          rotation={[0, f.turn, 0]}
          material={f.kind === "screw" ? tm.screwMats : tm.boltMats}
          castShadow
          raycast={() => null}
        />
      ))}
      {/* Sculpted wooden cradle grid dividers (one line more than the tray has columns) */}
      {dividers.map((p) => (
        <group key={p}>
          <mesh position={[p, 0.07, 0]} receiveShadow castShadow>
            <boxGeometry args={[0.05, 0.14, 5.1]} />
            <meshStandardMaterial map={tm.divider.map} bumpMap={tm.divider.bump} bumpScale={0.6} roughnessMap={tm.divider.rough} roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.07, p]} receiveShadow castShadow>
            <boxGeometry args={[5.1, 0.14, 0.05]} />
            <meshStandardMaterial map={tm.divider.map} bumpMap={tm.divider.bump} bumpScale={0.6} roughnessMap={tm.divider.rough} roughness={0.9} />
          </mesh>
        </group>
      ))}

      {children}

      {/* Translucent domed shaker lid */}
      <mesh ref={lid} geometry={lidGeo} position={[0, 1.6, 0]} raycast={() => null}>
        <meshStandardMaterial
          ref={lidMat}
          color="#cfe9ff"
          roughness={0.05}
          metalness={0.1}
          transparent
          opacity={0.26}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
