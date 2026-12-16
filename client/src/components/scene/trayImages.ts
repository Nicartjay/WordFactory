/**
 * Picture files for the tray (wood, felt, brass, screw and bolt heads). They are decoded before the 3D arena mounts,
 * so every texture is born with its real image and the cloned wood/brass sets never upload an empty frame.
 * No three.js in here: this module is imported by the small loader that lives in the main bundle.
 */
const DIR = "/textures/";

export const TRAY_IMAGE_FILES = [
  "tray-wood-rail.webp",
  "tray-wood-rail-bump.webp",
  "tray-wood-rail-rough.webp",
  "tray-wood-slab.webp",
  "tray-wood-slab-bump.webp",
  "tray-wood-slab-rough.webp",
  "tray-felt.webp",
  "tray-felt-bump.webp",
  "tray-brass.webp",
  "tray-brass-bump.webp",
  "tray-brass-rough.webp",
  "tray-screw.webp",
  "tray-hexnut.webp",
] as const;

const images = new Map<string, HTMLImageElement>();
let started: Promise<void> | null = null;

function load(file: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      images.set(file, img);
      resolve();
    };
    img.onerror = () => resolve(); // the painted fallback takes over for this one file
    img.src = DIR + file;
  });
}

/** Starts (once) and resolves when every picture has loaded or failed; never waits longer than 6 s. */
export function preloadTrayImages(): Promise<void> {
  if (typeof Image === "undefined") return Promise.resolve();
  started ??= Promise.race([
    Promise.all(TRAY_IMAGE_FILES.map(load)).then(() => undefined),
    new Promise<void>((r) => setTimeout(r, 6000)),
  ]);
  return started;
}

export function getTrayImage(file: string): HTMLImageElement | undefined {
  return images.get(file);
}
