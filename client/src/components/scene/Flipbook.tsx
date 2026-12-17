import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";

/**
 * Plays a painted sprite sheet (client/public/vfx/sheet-<name>.webp, made with
 * Nano Banana 3) as a flipbook: a square grid of frames, 4 x 4 for the first sheets
 * and 5 x 5 (25 frames, smoother) for the spell-burst sheets. Frame 0 is the top-left
 * cell and time runs left to right, then top to bottom. A flipbook is purely visual: it reads its own
 * clock from `startedAt`, owns one small texture view and frees it on unmount.
 */
export type LegacySheetName =
  | "explosion" | "lightning" | "frost" | "holy" | "vortex" | "glitch"
  | "ink" | "heal" | "prism" | "shield" | "trapflip";
export type SheetName = LegacySheetName | BurstSheetName;

import { BURST_SHEETS, type BurstSheetName } from "@wordfactory/shared";

const LEGACY_SHEETS: LegacySheetName[] = [
  "explosion", "lightning", "frost", "holy", "vortex", "glitch",
  "ink", "heal", "prism", "shield", "trapflip",
];

/** Frames along one side of a sheet. */
export function gridOf(name: SheetName): number {
  return (BURST_SHEETS as readonly string[]).includes(name) ? 5 : 4;
}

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
  for (const name of LEGACY_SHEETS) imageFor(name);
}

/** Starts loading the sheets one card uses, so a burst of an unusual spell is ready by the time it lands. */
export function preloadSheetList(names: readonly SheetName[]): void {
  for (const name of names) imageFor(name);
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
  /** Radians a billboard is turned on screen (counter-clockwise), so a flame can point the way it travels. */
  roll?: number;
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
  roll = 0,
}: FlipbookProps) {
  const ref = useRef<THREE.Object3D>(null);
  const lastFrame = useRef(-1);
  const grid = gridOf(sheet);
  const frames = grid * grid;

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
    t.repeat.set(1 / grid, 1 / grid);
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
        ? new THREE.SpriteMaterial({ ...common, rotation: roll })
        : new THREE.MeshBasicMaterial({ ...common, side: THREE.DoubleSide });
    return { tex: t, mat: m };
  }, [sheet, mode, additive, ready, grid, roll]);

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
    const f = Math.min(frames - 1, Math.floor(u * frames));
    if (f !== lastFrame.current) {
      lastFrame.current = f;
      tex.offset.set((f % grid) / grid, 1 - (Math.floor(f / grid) + 1) / grid);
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
