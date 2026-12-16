import { useFrame } from "@react-three/fiber";
import { useRef, type ReactNode } from "react";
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
import { damp } from "./constants";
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

const DIV_POS = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];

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

interface FactoryTrayProps {
  phase: MatchPhase;
  quarterTurns: number;
  flip180: boolean;
  mirrorX: boolean;
  gyroSpin: boolean;
  carousel90: boolean;
  quakeTriggerSeq: number;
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
  children,
}: FactoryTrayProps) {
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

    g.position.set(jx + tx, jy, jz + tz);
    g.rotation.y = k.rotBase + k.spin + k.carousel + k.flip;
    g.scale.x = k.mirror;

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
      {/* Sculpted 5x5 wooden cradle grid dividers */}
      {DIV_POS.map((p) => (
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
