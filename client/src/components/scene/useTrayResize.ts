import { useEffect, useRef, useState } from "react";
import { resizeSources, type BoardTile } from "@wordfactory/shared";
import { EXIT_ALL_S } from "./cubeMotion";

/** Cubes that did not fit the tray after a resize: they are drawn for a moment more, bouncing out over the rim. */
export interface LeavingGroup {
  id: number;
  /** The tray size they were laid out for (they sit in a layer scaled for that size). */
  size: number;
  tiles: BoardTile[];
}

export interface TrayResize {
  /** The tray size this describes. */
  size: number;
  /** The size before the last resize (0 when the tray has not been resized). */
  fromSize: number;
  /** For each square of the tray now, the square its cube stood on before the resize (-1 for a brand-new cube). */
  sources: number[];
  id: number;
  groups: LeavingGroup[];
  /** When the resize happened (epoch ms). */
  at: number;
}

/** A resize only describes cubes that mount within this long of it; later mounts (a new match) are plain. */
const FRESH_MS = 1500;

function next(prev: TrayResize, oldBoard: BoardTile[], newBoard: BoardTile[], size: number): TrayResize {
  const fromSize = prev.size;
  const sources = resizeSources(fromSize, size);
  const kept = new Set(sources.filter((s) => s >= 0));
  // the cubes that no longer fit leave the way the spell that resized the tray says (its choreography is on the new cubes)
  const lead = newBoard[0];
  const gone =
    oldBoard.length === fromSize * fromSize
      ? oldBoard
          .filter((t) => !kept.has(t.index))
          .map((t) => ({ ...t, flightOp: lead?.flightOp, flightSeq: lead?.flightSeq ?? t.flightSeq }))
      : [];
  const id = prev.id + 1;
  return { size, fromSize, sources, id, at: Date.now(), groups: gone.length > 0 ? [...prev.groups, { id, size: fromSize, tiles: gone }] : prev.groups };
}

/**
 * Notices when the tray changes size and says how every cube gets from the old tray to the new one: survivors
 * slide to their new square, new cubes come in from the sides, and the cubes that no longer fit bounce out.
 * Used by the match arena and by the spellbook film, so a resize looks the same in both.
 */
export function useTrayResize(board: BoardTile[], size: number): TrayResize {
  const [tr, setTr] = useState<TrayResize>(() => ({ size, fromSize: 0, sources: [], id: 0, groups: [], at: 0 }));
  const last = useRef({ board, size });

  let cur = tr;
  if (tr.size !== size) {
    cur = next(tr, last.current.board, board, size);
    setTr(cur);
  }
  useEffect(() => {
    last.current = { board, size };
  });

  // the leaving cubes are gone from the screen a moment after the last resize: stop drawing them
  const lastId = cur.id;
  const hasGroups = cur.groups.length > 0;
  useEffect(() => {
    if (!hasGroups) return;
    const timer = window.setTimeout(() => setTr((p) => (p.groups.length > 0 ? { ...p, groups: [] } : p)), (EXIT_ALL_S + 0.5) * 1000);
    return () => window.clearTimeout(timer);
  }, [lastId, hasGroups]);

  // an old resize no longer applies to cubes that mount now (the next match, a rejoin): they simply appear
  return cur.fromSize > 0 && Date.now() - cur.at > FRESH_MS ? { ...cur, fromSize: 0, sources: [] } : cur;
}
