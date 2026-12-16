import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  CatmullRomCurve3,
  TubeGeometry,
  Vector3,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
} from "three";
import {
  TONE_COLOR,
  TOP_Y_BEAM,
  cellCenter,
  damp,
  type PathTone,
} from "./constants";

interface WordPathBeamProps {
  path: number[];
  /** Side length of the tray (5 for a classic board). */
  size: number;
  tone: PathTone;
  faint?: boolean;
  zeroGravityUntil?: number;
}

/** Glowing 3D spline ribbon plus rotating rune pads linking the lit cubes in order. */
export function WordPathBeam({
  path,
  size,
  tone,
  faint = false,
  zeroGravityUntil = 0,
}: WordPathBeamProps) {
  const pts = useMemo(
    () =>
      path.map((i) => {
        const [x, , z] = cellCenter(i, size);
        return new Vector3(x, TOP_Y_BEAM, z);
      }),
    [path, size]
  );

  const tube = useMemo(() => {
    if (pts.length < 2) return null;
    const curve = new CatmullRomCurve3(pts, false, "catmullrom", 0.15);
    return new TubeGeometry(
      curve,
      Math.max(8, pts.length * 10),
      faint ? 0.035 : 0.055,
      8,
      false
    );
  }, [pts, faint]);

  useEffect(() => () => tube?.dispose(), [tube]);

  const groupRef = useRef<Group>(null);
  const mat = useRef<MeshBasicMaterial>(null);
  const pads = useRef<Mesh[]>([]);
  const color = TONE_COLOR[tone];

  useFrame((state, dtRaw) => {
    const dt = Math.min(dtRaw, 0.05);
    const t = state.clock.elapsedTime;
    if (groupRef.current) {
      const targetY = zeroGravityUntil > Date.now() ? 0.84 : 0;
      groupRef.current.position.y = damp(
        groupRef.current.position.y,
        targetY,
        4.5,
        dt
      );
    }
    if (mat.current) {
      mat.current.opacity = (faint ? 0.55 : 0.88) + Math.sin(t * 7) * 0.08;
    }
    pads.current.forEach((m, i) => {
      if (!m) return;
      const s = 1 + Math.sin(t * 6 - i * 0.7) * 0.08;
      m.scale.set(s, s, s);
      m.rotation.z = t * 0.9 + i;
    });
  });

  if (pts.length === 0) return null;
  return (
    <group ref={groupRef}>
      {tube && (
        <mesh geometry={tube} raycast={() => null}>
          <meshBasicMaterial
            ref={mat}
            color={color}
            transparent
            toneMapped={false}
            depthWrite={false}
          />
        </mesh>
      )}
      {pts.map((p, i) => (
        <group key={`${path[i]}-${i}`} position={[p.x, p.y - 0.03, p.z]}>
          <mesh
            ref={(m) => {
              if (m) pads.current[i] = m;
            }}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={() => null}
          >
            <ringGeometry args={[0.37, 0.44, i === 0 ? 6 : 32]} />
            <meshBasicMaterial
              color={color}
              transparent
              opacity={faint ? 0.45 : 0.85}
              toneMapped={false}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, 0.02, 0]} raycast={() => null}>
            <sphereGeometry args={[i === 0 ? 0.095 : 0.068, 14, 10]} />
            <meshBasicMaterial
              color={color}
              transparent
              opacity={faint ? 0.5 : 0.82}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
