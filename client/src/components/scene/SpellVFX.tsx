import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { VfxBurst } from "../../store/gameStore";
import { prefersReducedMotion } from "./cubeMotion";

interface SpellVFXProps {
  wordBurstSeq: number;
  vfxBursts: VfxBurst[];
  hasShield: boolean;
  fogActive: boolean;
  /** Epoch ms until which an Eclipse passes over the tray (0 when there is none). */
  eclipseUntil: number;
  bloodMoon: boolean;
  zeroGravity: boolean;
  finished: boolean;
}

const PARTICLE_COUNT = 44;
const CONFETTI_COUNT = 60;
const ZEROG_MOTE_COUNT = 36;
const DUMMY = new THREE.Object3D();

/** x, y, z, size, start angle, spin rate (rad/s), opacity of each fog sprite */
const FOG_CLOUDS: readonly (readonly [number, number, number, number, number, number, number])[] = [
  [-1.2, 0.0, -1.1, 5.6, 0.0, 0.06, 0.97],
  [1.3, 0.1, -0.6, 6.0, 1.9, -0.05, 0.96],
  [0.0, 0.2, 1.0, 6.6, 3.4, 0.04, 1.0],
  [-1.3, 0.06, 1.3, 5.2, 4.6, -0.07, 0.95],
  [1.5, 0.04, 1.2, 5.4, 2.6, 0.05, 0.95],
];

// =====================================================================================
// Eclipse: the moon's shadow. A round shadow slides across the table and over the tray, so dark at its heart that the
// letters nearly vanish (like the fog), with a soft twilight edge, then moves on and lets the light back.
// =====================================================================================
/** Radius in world units of the whole shadow, soft edge included (the dark heart is a little over half of it). */
const SHADOW_R = 8.5;
let shadowTex: THREE.CanvasTexture | null = null;

function shadowTexture(): THREE.CanvasTexture {
  if (shadowTex) return shadowTex;
  const size = 512;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d")!;
  const h = size / 2;
  const g = c.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0, "rgba(5,3,14,0.98)");
  g.addColorStop(0.55, "rgba(7,5,18,0.96)");
  g.addColorStop(0.68, "rgba(10,7,26,0.7)");
  g.addColorStop(0.82, "rgba(16,11,38,0.28)");
  g.addColorStop(0.93, "rgba(22,15,48,0.08)");
  g.addColorStop(1, "rgba(22,15,48,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  shadowTex = t;
  return t;
}

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

let fogTextureCache: THREE.Texture | null = null;
/** The fog sprite is a painted RGBA cloud (public/vfx/fog.webp); it fades in as soon as the file decodes. */
function loadFogTexture(): THREE.Texture {
  if (fogTextureCache) return fogTextureCache;
  const tex = new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  fogTextureCache = tex;
  if (typeof Image !== "undefined") {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      tex.image = img;
      tex.needsUpdate = true;
    };
    img.src = "/vfx/fog.webp";
  }
  return tex;
}
const BOARD_VFX_TYPES = new Set<string>([
  "LIGHTNING",
  "METEOR",
  "EXPLOSION",
  "GLITCH",
  "FROST_NOVA",
  "VORTEX",
  "GOLD_BEAM",
  "SUPERNOVA",
  "INK",
  "HEAL",
  "PRISM",
  "SHIELD",
  "TRAP_FLIP",
]);

export function SpellVFX({
  wordBurstSeq,
  vfxBursts,
  hasShield,
  fogActive,
  eclipseUntil,
  bloodMoon,
  zeroGravity,
  finished,
}: SpellVFXProps) {
  // 1. Word-forged & spell explosion particle burst (1 InstancedMesh draw call!)
  const burstMeshRef = useRef<THREE.InstancedMesh>(null!);
  const ringRef = useRef<THREE.Mesh>(null!);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null!);
  const shieldRef = useRef<THREE.Mesh>(null!);
  const fogGroupRef = useRef<THREE.Group>(null!);
  const shadowMap = useMemo(() => shadowTexture(), []);
  const shadeRef = useRef<THREE.Mesh>(null!);
  const shadeMatRef = useRef<THREE.MeshBasicMaterial>(null!);
  const eclipseClock = useRef({ start: 0, until: 0, tilt: 0 });
  const fogTexture = useMemo(() => loadFogTexture(), []);
  const confettiRef = useRef<THREE.InstancedMesh>(null!);
  const zeroGMotesRef = useRef<THREE.InstancedMesh>(null!);

  const burstState = useRef({
    lastWordSeq: wordBurstSeq,
    lastVfxId: "",
    age: 99,
    color: new THREE.Color("#F59E0B"),
    velocities: Array.from({ length: PARTICLE_COUNT }, () => new THREE.Vector3()),
    starts: Array.from({ length: PARTICLE_COUNT }, () => new THREE.Vector3()),
  });

  const confettiSeeds = useMemo(
    () =>
      Array.from({ length: CONFETTI_COUNT }, () => ({
        x: (Math.random() - 0.5) * 7.2,
        y: 2 + Math.random() * 5.5,
        z: (Math.random() - 0.5) * 7.2,
        speed: 1.1 + Math.random() * 1.4,
        rotSpeed: 2 + Math.random() * 4,
        color: new THREE.Color().setHSL(Math.random(), 0.85, 0.58),
      })),
    []
  );

  const zeroGSeeds = useMemo(
    () =>
      Array.from({ length: ZEROG_MOTE_COUNT }, (_, i) => ({
        x: ((i % 6) - 2.5) * 1.05 + (Math.random() - 0.5) * 0.65,
        z: (Math.floor(i / 6) - 2.5) * 1.05 + (Math.random() - 0.5) * 0.65,
        phase: Math.random() * 6.28,
        speed: 0.48 + Math.random() * 0.52,
        scale: 0.045 + Math.random() * 0.045,
        color: new THREE.Color(i % 2 === 0 ? "#818cf8" : "#38bdf8"),
      })),
    []
  );

  // Trigger burst on valid word or incoming spell VFX
  const latestVfx = vfxBursts[vfxBursts.length - 1];
  if (wordBurstSeq !== burstState.current.lastWordSeq) {
    burstState.current.lastWordSeq = wordBurstSeq;
    triggerBurst(burstState.current, "#10B981");
  }
  if (latestVfx && latestVfx.id !== burstState.current.lastVfxId) {
    burstState.current.lastVfxId = latestVfx.id;
    // These spells ship their own 3D geometry (BoardSpellVFX): skip the generic confetti burst
    if (BOARD_VFX_TYPES.has(latestVfx.vfxType)) {
      // no-op: handled by BoardSpellVFX
    } else {
    const vfxColorMap: Record<string, string> = {
      GOLD_BEAM: "#F59E0B",
      FROST_NOVA: "#38BDF8",
      METEOR: "#F97316",
      LIGHTNING: "#FDE047",
      GLITCH: "#22F0FF",
      EXPLOSION: "#FB923C",
      FOG: "#94A3B8",
      ECLIPSE: "#7C6AC7",
      INK: "#4C1D95",
      QUAKE: "#EF4444",
      VORTEX: "#A855F7",
      SHIELD: "#22D3EE",
      TRAP_FLIP: "#E879F9",
      PRISM: "#EC4899",
      BLOOD_MOON: "#DC2626",
      ZERO_G: "#818CF8",
      HEAL: "#34D399",
      SUPERNOVA: "#FBBF24",
    };
    triggerBurst(
      burstState.current,
      vfxColorMap[latestVfx.vfxType] ?? "#F59E0B"
    );
    }
  }

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime;
    const bs = burstState.current;

    // Animate particle burst & shockwave ring
    if (bs.age < 1.25 && burstMeshRef.current) {
      bs.age += dt;
      const p = Math.min(1, bs.age / 1.15);
      const inv = 1 - p;

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const s = bs.starts[i];
        const v = bs.velocities[i];
        DUMMY.position.set(
          s.x + v.x * bs.age,
          Math.max(0.88, s.y + v.y * bs.age - 5.5 * bs.age * bs.age),
          s.z + v.z * bs.age
        );
        DUMMY.rotation.set(bs.age * 6 + i, bs.age * 4, i);
        DUMMY.scale.setScalar(Math.max(0.001, inv * 0.2));
        DUMMY.updateMatrix();
        burstMeshRef.current.setMatrixAt(i, DUMMY.matrix);
      }
      burstMeshRef.current.instanceMatrix.needsUpdate = true;
      (burstMeshRef.current.material as THREE.MeshBasicMaterial).color.copy(bs.color);
      burstMeshRef.current.visible = true;

      if (ringRef.current && ringMatRef.current) {
        ringRef.current.visible = true;
        const rScale = 0.6 + p * 4.4;
        ringRef.current.scale.setScalar(rScale);
        ringMatRef.current.color.copy(bs.color);
        ringMatRef.current.opacity = inv * 0.78;
      }
    } else {
      if (burstMeshRef.current) burstMeshRef.current.visible = false;
      if (ringRef.current) ringRef.current.visible = false;
    }

    // Animate hexagonal Aegis Shield dome
    if (shieldRef.current) {
      shieldRef.current.visible = hasShield;
      if (hasShield) {
        shieldRef.current.rotation.y = t * 0.45;
        const pulse = 1 + Math.sin(t * 3.5) * 0.015;
        shieldRef.current.scale.setScalar(pulse);
      }
    }

    // Animate drifting 3D arcane fog clouds
    if (fogGroupRef.current) {
      fogGroupRef.current.visible = fogActive;
      if (fogActive) {
        fogGroupRef.current.rotation.y = Math.sin(t * 0.5) * 0.25;
        fogGroupRef.current.position.x = Math.sin(t * 0.9) * 0.45;
        // Each cloud turns on its own, slowly, in alternating directions, and breathes in size
        fogGroupRef.current.children.forEach((cloud, i) => {
          cloud.rotation.z = FOG_CLOUDS[i][4] + t * FOG_CLOUDS[i][5];
          const breathe = 1 + Math.sin(t * 0.7 + i * 1.9) * 0.05;
          cloud.scale.setScalar(breathe);
        });
      }
    }

    // Eclipse: the moon's shadow rolls in from one side of the table, slows over the tray and sits there almost
    // black (the letters nearly vanish, like the fog), then rolls on out of the other side.
    if (shadeRef.current) {
      const nowMs = Date.now();
      const on = eclipseUntil > nowMs;
      shadeRef.current.visible = on;
      if (on) {
        const clock = eclipseClock.current;
        if (clock.until !== eclipseUntil) {
          clock.until = eclipseUntil;
          clock.start = nowMs;
          // each cast crosses the table on its own slant
          clock.tilt = ((eclipseUntil % 977) / 977 - 0.5) * 0.8;
        }
        const total = Math.max(2000, eclipseUntil - clock.start);
        const p = Math.min(1, Math.max(0, (nowMs - clock.start) / total));
        const q = p * 2 - 1;
        // quick on the way in and out, slow while it sits over the tray
        const travel = prefersReducedMotion() ? 0 : 13 * q * (0.2 + 0.8 * q * q);
        const fade = smooth(0, 0.05, p) * (1 - smooth(0.95, 1, p));
        shadeRef.current.position.set(travel, 1.6, travel * clock.tilt);
        shadeMatRef.current.opacity = fade;
      }
    }

    // Animate rising Zero Gravity anti-gravity cosmic motes
    if (zeroGMotesRef.current) {
      zeroGMotesRef.current.visible = zeroGravity;
      if (zeroGravity) {
        for (let i = 0; i < ZEROG_MOTE_COUNT; i++) {
          const m = zeroGSeeds[i];
          const y = 0.2 + ((t * m.speed + m.phase) % 2.8);
          const fade = Math.sin(((y - 0.2) / 2.8) * Math.PI);
          DUMMY.position.set(
            m.x + Math.sin(t * 1.3 + m.phase) * 0.14,
            y,
            m.z + Math.cos(t * 1.1 + m.phase) * 0.14
          );
          DUMMY.rotation.set(t * 1.5 + i, t * 2.1, i);
          DUMMY.scale.setScalar(Math.max(0.001, m.scale * fade));
          DUMMY.updateMatrix();
          zeroGMotesRef.current.setMatrixAt(i, DUMMY.matrix);
          zeroGMotesRef.current.setColorAt(i, m.color);
        }
        zeroGMotesRef.current.instanceMatrix.needsUpdate = true;
        if (zeroGMotesRef.current.instanceColor) {
          zeroGMotesRef.current.instanceColor.needsUpdate = true;
        }
      }
    }

    // Animate End-of-Match victory confetti
    if (confettiRef.current) {
      confettiRef.current.visible = finished;
      if (finished) {
        for (let i = 0; i < CONFETTI_COUNT; i++) {
          const c = confettiSeeds[i];
          const y = ((c.y - t * c.speed) % 6.5 + 6.5) % 6.5;
          DUMMY.position.set(
            c.x + Math.sin(t * 2 + i) * 0.35,
            y,
            c.z + Math.cos(t * 1.7 + i) * 0.35
          );
          DUMMY.rotation.set(t * c.rotSpeed, t * 2, i);
          DUMMY.scale.set(0.16, 0.08, 0.02);
          DUMMY.updateMatrix();
          confettiRef.current.setMatrixAt(i, DUMMY.matrix);
          confettiRef.current.setColorAt(i, c.color);
        }
        confettiRef.current.instanceMatrix.needsUpdate = true;
        if (confettiRef.current.instanceColor) {
          confettiRef.current.instanceColor.needsUpdate = true;
        }
      }
    }
  });

  return (
    <group>
      {/* Instanced spark burst */}
      <instancedMesh
        ref={burstMeshRef}
        args={[undefined, undefined, PARTICLE_COUNT]}
        visible={false}
        frustumCulled={false}
      >
        <octahedronGeometry args={[0.7, 0]} />
        <meshBasicMaterial color="#F59E0B" toneMapped={false} />
      </instancedMesh>

      {/* Expanding 3D arcane shockwave ring */}
      <mesh
        ref={ringRef}
        position={[0, 1.06, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[0.75, 0.92, 36]} />
        <meshBasicMaterial
          ref={ringMatRef}
          color="#F59E0B"
          transparent
          opacity={0}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Hexagonal Aegis Shield Dome */}
      <mesh ref={shieldRef} position={[0, 0.25, 0]} visible={false}>
        <sphereGeometry args={[3.7, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.48]} />
        <meshBasicMaterial
          color="#22D3EE"
          wireframe
          transparent
          opacity={0.34}
        />
      </mesh>

      {/* Eclipse: the moon's shadow, a round dark disc with a soft edge that crosses the table and the tray */}
      <mesh ref={shadeRef} position={[0, 1.6, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4} visible={false} raycast={() => null}>
        <planeGeometry args={[SHADOW_R * 2, SHADOW_R * 2]} />
        <meshBasicMaterial ref={shadeMatRef} map={shadowMap} transparent opacity={0} depthWrite={false} toneMapped={false} />
      </mesh>

      {/* Swirling Arcane Fog: painted cloud sprites with real alpha, drifting over the tray */}
      <group ref={fogGroupRef} position={[0, 1.48, 0]} visible={false}>
        {FOG_CLOUDS.map(([x, y, z, size, , , opacity], i) => (
          <mesh key={i} position={[x, y, z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5}>
            <planeGeometry args={[size, size]} />
            <meshBasicMaterial
              map={fogTexture}
              transparent
              opacity={opacity}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      {/* Blood Moon crimson rim light */}
      {bloodMoon && (
        <pointLight position={[0, 4.5, 0]} color="#EF4444" intensity={65} distance={14} />
      )}

      {/* Zero Gravity AOE rising anti-gravity motes & cosmic underlight */}
      {zeroGravity && (
        <pointLight position={[0, 2.0, 0]} color="#818cf8" intensity={22} distance={12} />
      )}
      <instancedMesh
        ref={zeroGMotesRef}
        args={[undefined, undefined, ZEROG_MOTE_COUNT]}
        visible={false}
        frustumCulled={false}
      >
        <octahedronGeometry args={[1, 0]} />
        <meshBasicMaterial transparent opacity={0.85} toneMapped={false} />
      </instancedMesh>

      {/* Victory 3D Confetti */}
      <instancedMesh
        ref={confettiRef}
        args={[undefined, undefined, CONFETTI_COUNT]}
        visible={false}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial />
      </instancedMesh>
    </group>
  );
}

function triggerBurst(
  bs: {
    age: number;
    color: THREE.Color;
    velocities: THREE.Vector3[];
    starts: THREE.Vector3[];
  },
  hex: string
) {
  bs.age = 0;
  bs.color.set(hex);
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const angle = (i / PARTICLE_COUNT) * Math.PI * 2 + Math.random() * 0.3;
    const speed = 1.8 + Math.random() * 3.6;
    bs.starts[i].set(
      (Math.random() - 0.5) * 2.2,
      0.95,
      (Math.random() - 0.5) * 2.2
    );
    bs.velocities[i].set(
      Math.cos(angle) * speed,
      3.5 + Math.random() * 3.8,
      Math.sin(angle) * speed
    );
  }
}
