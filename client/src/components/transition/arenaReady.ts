/**
 * The 3D arena loads lazily, so on the first match the page transition has to wait until the tray has painted
 * before it lifts the dice wall (otherwise the player would see an empty table pop in behind it).
 */
let ready = false;

export function markArenaReady(): void {
  ready = true;
}

export function markArenaGone(): void {
  ready = false;
}

export function isArenaReady(): boolean {
  return ready;
}
