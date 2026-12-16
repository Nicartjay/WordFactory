import { preloadTrayImages } from "./trayImages";

/**
 * One shared loader for the lazy 3D arena chunk, so the page transition can start fetching it early.
 * It also decodes the tray pictures, so the tray is textured from its very first frame.
 */
export const loadArena = () =>
  Promise.all([import("./WordFactoryCanvas"), preloadTrayImages()]).then(([m]) => m);
