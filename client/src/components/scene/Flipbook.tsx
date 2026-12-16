import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

/**
 * Plays a 4 x 4 painted sprite sheet (client/public/vfx/sheet-<name>.webp, made
 * with Nano Banana 3) as a flipbook. Frame 0 is the top-left cell and time runs
 * left to right, then top to bottom. A flipbook is purely visual: it reads its own
 * clock from `startedAt`, owns one small texture view and frees it on unmount.
 */
export type SheetName =
  | "explosion" | "lightning" | "frost" | "holy" | "vortex" | "glitch"
  | "ink" | "heal" | "prism" | "shield" | "trapflip";

const FRAMES = 16;
const images = new Map<SheetName, HTMLImageElement>();

function imageFor(name: SheetName): HTMLImageElement | null {
  if (typeof Image === "undefined") return null;
  let img = images.get(name);
  if (!img) {
    img = new Image();
    img.decoding = "async";
    img.src = `/vfx/sheet-${name}.webp`;
    images.set(name, img);
  }
  return img;
}

/** Starts loading every sheet once, so the first spell of a match never waits on the network. */
export function preloadSheets(): void {
  for (const name of [
    "explosion", "lightning", "frost", "holy", "vortex", "glitch",
    "ink", "heal", "prism", "shield", "trapflip",
  ] as SheetName[])
    imageFor(name);
}

interface FlipbookProps {
  sheet: SheetName;
  /** Date.now() when the effect should start (may be in the future for delayed impacts). */
  startedAt: number;
  durationSec: number;
  position: [number, number, number];
  /** World size of the square quad. */
  size: number;
  /** "billboard" always faces the camera; "flat" lies on the tray like a decal. */
  mode?: "billboard" | "flat";
  opacity?: number;
  additive?: boolean;
  /** Radians, only used for flat decals. */
  spin?: number;
}

export function Flipbook({
  sheet,
  startedAt,
  durationSec,
  position,
  size,
  mode = "billboard",
  opacity = 1,
  additive = true,
  spin = 0,
}: FlipbookProps) {
  const ref = useRef<THREE.Object3D>(null);
  const lastFrame = useRef(-1);

  // A sheet that is still downloading renders nothing, then appears as soon as it arrives
  const [ready, setReady] = useState(() => {
    const img = imageFor(sheet);
    return Boolean(img && img.complete && img.naturalWidth > 0);
  });
  useEffect(() => {
    const img = imageFor(sheet);
    if (!img || ready) return;
    if (img.complete && img.naturalWidth > 0) {
      setReady(true);
      return;
    }
    const on = () => setReady(true);
    img.addEventListener("load", on);
    return () => img.removeEventListener("load", on);
  }, [sheet, ready]);

  const { tex, mat } = useMemo(() => {
    const img = ready ? images.get(sheet) : undefined;
    if (!img || !img.complete || img.naturalWidth === 0) return { tex: null, mat: null };
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(1 / 4, 1 / 4);
    t.anisotropy = 4;
    t.needsUpdate = true;
    const common = {
      map: t,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    };
    const m =
      mode === "billboard"
        ? new THREE.SpriteMaterial(common)
        : new THREE.MeshBasicMaterial({ ...common, side: THREE.DoubleSide });
    return { tex: t, mat: m };
  }, [sheet, mode, additive, ready]);

  useEffect(
    () => () => {
      tex?.dispose();
      mat?.dispose();
    },
    [tex, mat]
  );

  useFrame(() => {
    if (!tex || !mat) return;
    const age = (Date.now() - startedAt) / 1000;
    const u = age / durationSec;
    if (u < 0 || u >= 1) {
      mat.opacity = 0;
      if (ref.current) ref.current.visible = false;
      return;
    }
    if (ref.current) ref.current.visible = true;
    const f = Math.min(FRAMES - 1, Math.floor(u * FRAMES));
    if (f !== lastFrame.current) {
      lastFrame.current = f;
      tex.offset.set((f % 4) / 4, 1 - (Math.floor(f / 4) + 1) / 4);
    }
    // quick fade in so frame 0 never pops, and out over the last frames
    mat.opacity = opacity * Math.min(1, u / 0.06) * Math.min(1, (1 - u) / 0.12);
  });

  if (!tex || !mat) return null;
  return mode === "billboard" ? (
    <sprite ref={ref} position={position} scale={[size, size, 1]} material={mat as THREE.SpriteMaterial} visible={false} raycast={() => null} />
  ) : (
    <mesh
      ref={ref}
      position={position}
      rotation={[-Math.PI / 2, 0, spin]}
      material={mat as THREE.MeshBasicMaterial}
      visible={false}
      raycast={() => null}
    >
      <planeGeometry args={[size, size]} />
    </mesh>
  );
}
