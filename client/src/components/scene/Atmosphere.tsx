import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  PointsMaterial,
  type Points,
  type SpotLight,
} from "three";

const MOTES = 70;

function softDot(): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,244,214,1)");
  grad.addColorStop(0.35, "rgba(255,226,170,0.45)");
  grad.addColorStop(1, "rgba(255,210,140,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/**
 * A workshop lamp hanging over the tray: a warm pool of light that breathes
 * a little, a cool rim light from the back edge, and a few dust motes
 * drifting through the beam.
 */
export function Atmosphere() {
  const lamp = useRef<SpotLight>(null);
  const motes = useRef<Points>(null);

  const { geo, mat, seeds } = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(MOTES * 3);
    const sd = new Float32Array(MOTES * 4);
    for (let i = 0; i < MOTES; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 9;
      pos[i * 3 + 1] = 1.6 + Math.random() * 4.5;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 9;
      sd[i * 4] = Math.random() * 6.28;
      sd[i * 4 + 1] = 0.1 + Math.random() * 0.25;
      sd[i * 4 + 2] = 0.03 + Math.random() * 0.07;
      sd[i * 4 + 3] = 0.4 + Math.random() * 0.6;
    }
    g.setAttribute("position", new BufferAttribute(pos, 3));
    const m = new PointsMaterial({
      map: softDot(),
      size: 0.07,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      blending: AdditiveBlending,
      sizeAttenuation: true,
    });
    return { geo: g, mat: m, seeds: sd };
  }, []);

  useEffect(
    () => () => {
      geo.dispose();
      mat.map?.dispose();
      mat.dispose();
    },
    [geo, mat]
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (lamp.current) {
      lamp.current.intensity =
        150 * (1 + Math.sin(t * 0.9) * 0.025 + Math.sin(t * 5.3) * 0.008);
    }
    const p = motes.current;
    if (!p) return;
    const a = p.geometry.getAttribute("position") as BufferAttribute;
    for (let i = 0; i < MOTES; i++) {
      const ph = seeds[i * 4];
      const sp = seeds[i * 4 + 1];
      const rise = seeds[i * 4 + 2];
      let y = a.getY(i) + rise * 0.016;
      if (y > 6.2) y = 1.6;
      a.setXYZ(
        i,
        a.getX(i) + Math.sin(t * sp + ph) * 0.0035,
        y,
        a.getZ(i) + Math.cos(t * sp * 0.8 + ph) * 0.0035
      );
    }
    a.needsUpdate = true;
    mat.opacity = 0.3 + Math.sin(t * 0.6) * 0.06;
  });

  return (
    <>
      <spotLight
        ref={lamp}
        position={[-1.5, 11, 3.5]}
        angle={0.62}
        penumbra={1}
        intensity={150}
        decay={2}
        color="#ffd7a0"
      />
      {/* cool back rim so the far rail and cube tops catch a thin highlight */}
      <directionalLight position={[3, 4, -8]} intensity={0.9} color="#bcd7ff" />
      <points ref={motes} geometry={geo} material={mat} raycast={() => null} />
    </>
  );
}
