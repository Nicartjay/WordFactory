import { AVATAR_PRESETS } from "../components/hud/WizardAvatar";

/**
 * Loads the game's pictures and wizard films before the site opens, so the first spellbook page, spell effect,
 * reveal film or victory film is on screen at once instead of popping in.
 *
 *  - Pictures are loaded with `new Image()` and the elements are kept, so the browser holds their bytes.
 *  - Films are read with fetch() so the screen can show real bytes, then kept as blob URLs. `cachedVideoUrl()`
 *    hands that URL to a <video>; a film that has not arrived (skipped, offline, failed) simply falls back to its
 *    normal address and streams the usual way.
 *
 * The list comes from `virtual:public-media` (everything in public/, with sizes), so progress is weighted by
 * bytes and a new painting is picked up without touching this file. Audio and the 3D arena are not preloaded.
 */

export interface PreloadSnapshot {
  /** 0..1, weighted by file size. */
  fraction: number;
  /** Every file has finished, failed or been skipped. */
  done: boolean;
  /** What is arriving right now, in plain words. */
  label: string;
  files: number;
  finished: number;
}

const CONCURRENCY = 6;
const IMAGE_TIMEOUT_MS = 20_000;
const VIDEO_TIMEOUT_MS = 120_000;
const VIDEO_FILE = /\.(mp4|webm)$/i;

interface Slot {
  url: string;
  video: boolean;
  label: string;
  /** Loading order: the table first, films and card art after. */
  order: number;
  bytes: number;
  loaded: number;
  settled: boolean;
}

/** The wizard films, by address, so each one can be named while it loads. */
const FILM_LABELS = new Map<string, { order: number; label: string }>(
  AVATAR_PRESETS.flatMap((p) => [
    [p.video, { order: 1, label: `Entrance film: ${p.label}` }] as const,
    [p.victoryVideo, { order: 5, label: `Victory film: ${p.label}` }] as const,
  ])
);

function describe(url: string): { order: number; label: string } {
  const film = FILM_LABELS.get(url);
  if (film) return film;
  if (VIDEO_FILE.test(url)) return { order: 5, label: "Film" };
  if (url.startsWith("/cards/thumb/")) return { order: 2, label: "Binding the spellbook" };
  if (url.startsWith("/vfx/")) return { order: 3, label: "Gathering spell effects" };
  if (url.startsWith("/cards/")) return { order: 4, label: "Painting the cards" };
  return { order: 0, label: "Setting the table" };
}

const blobUrls = new Map<string, string>();
const keptImages: HTMLImageElement[] = [];

/** The in-memory copy of a film when it has arrived, otherwise the address itself. */
export function cachedVideoUrl(url: string): string {
  return blobUrls.get(url) ?? url;
}

let slots: Slot[] = [];
let snapshot: PreloadSnapshot = { fraction: 0, done: false, label: "", files: 0, finished: 0 };
let started: Promise<void> | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();
let lastEmit = 0;

function emit(force: boolean) {
  const t = performance.now();
  if (!force && t - lastEmit < 40) return;
  lastEmit = t;
  let finished = 0;
  let weighted = 0;
  let total = 0;
  let current: Slot | undefined;
  for (const s of slots) {
    total += s.bytes;
    if (s.settled) {
      finished++;
      weighted += s.bytes;
    } else {
      weighted += s.bytes * Math.min(1, s.loaded / Math.max(1, s.bytes));
      current ??= s;
    }
  }
  snapshot = {
    fraction: total > 0 ? weighted / total : 1,
    done: finished === slots.length,
    label: current?.label ?? "",
    files: slots.length,
    finished,
  };
  listeners.forEach((l) => l());
}

export function subscribePreload(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPreloadSnapshot(): PreloadSnapshot {
  return snapshot;
}

/** An abort signal that fires when the whole preload is skipped or this one file takes too long. */
function fileSignal(parent: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const ac = new AbortController();
  const stop = () => ac.abort();
  const timer = setTimeout(stop, ms);
  parent.addEventListener("abort", stop);
  return {
    signal: ac.signal,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", stop);
    },
  };
}

async function loadFilm(slot: Slot, parent: AbortSignal): Promise<void> {
  const { signal, done } = fileSignal(parent, VIDEO_TIMEOUT_MS);
  try {
    const res = await fetch(slot.url, { signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      parts.push(value);
      slot.loaded += value.byteLength;
      emit(false);
    }
    const type = res.headers.get("content-type") || "video/mp4";
    blobUrls.set(slot.url, URL.createObjectURL(new Blob(parts as BlobPart[], { type })));
  } catch {
    // aborted, offline or missing: the <video> falls back to streaming the file itself
  } finally {
    done();
  }
}

function loadPicture(slot: Slot, parent: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const { signal, done } = fileSignal(parent, IMAGE_TIMEOUT_MS);
    const img = new Image();
    const finish = () => {
      signal.removeEventListener("abort", finish);
      done();
      resolve();
    };
    img.decoding = "async";
    img.onload = () => {
      keptImages.push(img);
      finish();
    };
    img.onerror = finish;
    signal.addEventListener("abort", finish);
    img.src = slot.url;
  });
}

async function loadOne(slot: Slot, signal: AbortSignal): Promise<void> {
  if (!signal.aborted) await (slot.video ? loadFilm(slot, signal) : loadPicture(slot, signal));
  slot.loaded = slot.bytes;
  slot.settled = true;
  emit(true);
}

/** Starts the preload once and resolves when every file has settled. Calling it again returns the same run. */
export function startAssetPreload(): Promise<void> {
  started ??= (async () => {
    controller = new AbortController();
    const signal = controller.signal;

    let files: ReadonlyArray<readonly [string, number]> = [];
    try {
      files = (await import("virtual:public-media")).default;
    } catch {
      // no list: nothing to preload, the game opens straight away
    }
    slots = files
      .map(([url, bytes]) => ({ url, video: VIDEO_FILE.test(url), bytes: Math.max(1, bytes), loaded: 0, settled: false, ...describe(url) }))
      .sort((a, b) => a.order - b.order);
    emit(true);

    const queue = [...slots];
    const worker = async () => {
      for (let slot = queue.shift(); slot; slot = queue.shift()) await loadOne(slot, signal);
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    emit(true);
  })();
  return started;
}

/** Stops the downloads still running (the Skip button): those files load the normal way when they are needed. */
export function skipAssetPreload(): void {
  controller?.abort();
  slots.forEach((s) => {
    s.settled = true;
  });
  emit(true);
}

/** Phones on a data saver or a very slow link should not be sent tens of megabytes before the title screen. */
export function shouldPreloadAssets(): boolean {
  if (typeof window === "undefined" || typeof fetch === "undefined" || typeof URL.createObjectURL !== "function") return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData) return false;
  return !(conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g");
}
