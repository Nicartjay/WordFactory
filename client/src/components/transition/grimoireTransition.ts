import { pageTransition } from "./pageTransition";

/**
 * Runs the spellbook's page storm around opening or closing the book.
 *
 * OPEN: the storm gathers and the leather cover slams down; while it rests there the real book is mounted
 * underneath (`change`), then the cover fades into it and the leaves burst away.
 * CLOSE: the storm gathers over the open book, the book is put away, and the leaves scatter over the lobby.
 * Without WebGL, with reduced motion, or while another transition runs, `change` simply happens at once.
 */
export function runGrimoire(kind: "OPEN" | "CLOSE", change: () => void, ready: Promise<unknown> = Promise.resolve()): void {
  if (!pageTransition.isEnabled("grimoire") || pageTransition.isActive()) {
    change();
    return;
  }
  const covered = pageTransition.cover(kind, "grimoire");
  void Promise.all([covered, ready.catch(() => undefined)]).then(() => {
    // another show took over while the storm was gathering: just do the change
    const snap = pageTransition.getSnapshot();
    if (snap.kind !== "grimoire" || snap.phase === "idle") {
      change();
      return;
    }
    change();
    // two frames later the new screen has painted underneath; now the storm may break
    requestAnimationFrame(() => requestAnimationFrame(() => pageTransition.settle()));
  });
}

let warmed = false;
/** Starts fetching what the book needs (its code and the leather cover), so the storm never waits for them. */
export function warmGrimoire(load: () => Promise<unknown>): Promise<unknown> {
  const parts: Promise<unknown>[] = [load()];
  if (!warmed) {
    warmed = true;
    for (const src of ["/ui/book-cover.webp", "/ui/book-endpaper.webp", "/ui/book-paper.webp", "/ui/grimoire-desk.webp"]) {
      parts.push(
        new Promise((resolve) => {
          const img = new Image();
          img.onload = img.onerror = () => resolve(undefined);
          img.src = src;
        }),
      );
    }
  }
  return Promise.all(parts);
}
