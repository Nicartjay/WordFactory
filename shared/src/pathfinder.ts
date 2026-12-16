import type { BoardTile, MissedWord, SpecialTileType } from "./types.js";

export interface PathfindOptions {
  allowQuantumSkip?: boolean; // Allows 1 non-adjacent jump anywhere in the path
  ignoreLocks?: boolean;
  now?: number;
}

export interface PathMatchResult {
  path: number[];
  scoreWeight: number;
  usedQuantumSkip: boolean;
}

const SPECIAL_PRIORITY: Record<SpecialTileType, number> = {
  "2W": 45,
  "3L": 28,
  VOLT: 24,
  RUNE: 24,
  "2L": 18,
  EMBER: 16,
  FROST: 16,
  PORTAL: 14,
  WILD: 6, // Slight lower priority than exact letter so wild isn't wasted unless helpful
  none: 1,
  CURSED: -12,
};

export function isTileLocked(tile: BoardTile, now = Date.now()): boolean {
  if (!tile.status) return false;
  if (tile.status.expiresAt <= now) return false;
  return (
    tile.status.type === "FROZEN" ||
    tile.status.type === "PETRIFIED" ||
    tile.status.type === "DISABLED" ||
    tile.status.type === "BLASTED"
  );
}

export function areTilesConnected(a: BoardTile, b: BoardTile): boolean {
  if (a.index === b.index) return false;
  const dr = Math.abs(a.row - b.row);
  const dc = Math.abs(a.col - b.col);
  if (dr <= 1 && dc <= 1) return true;
  // Linked Portals connect across the entire 5x5 tray!
  if (a.special === "PORTAL" && b.special === "PORTAL") return true;
  return false;
}

/**
 * Returns how many characters of `target` starting at `pos` this tile consumes.
 * Supports:
 * - WILD ("?") matches any single character (or "QU" if needed? No, 1 char per cube).
 * - "QU" die matches "QU" (2 chars) OR trailing "Q" during prefix typing (when `allowPartialPrefix` is true).
 * - Normal single-letter die matches 1 char.
 */
function matchTileStep(
  tile: BoardTile,
  target: string,
  pos: number,
  allowPartialPrefix: boolean
): number {
  if (tile.special === "WILD") {
    return 1;
  }
  const tileText = tile.letter.toUpperCase();
  if (tileText.length === 1) {
    return target[pos] === tileText ? 1 : 0;
  }
  // Multi-char die face like "QU"
  if (target.startsWith(tileText, pos)) {
    return tileText.length;
  }
  if (allowPartialPrefix && pos === target.length - 1 && tileText.startsWith(target[pos])) {
    return 1;
  }
  return 0;
}

/**
 * Finds the highest-scoring valid 8-directional path on the 5x5 board matching `rawWord`.
 * When `allowPartialPrefix` is true, allows a trailing "Q" to highlight a "QU" die while typing.
 */
export function findBestWordPath(
  board: BoardTile[],
  rawWord: string,
  options: PathfindOptions = {},
  allowPartialPrefix = false
): PathMatchResult | null {
  const target = rawWord.trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (!target.length || board.length !== 25) return null;

  const now = options.now ?? Date.now();
  const allowSkip = Boolean(options.allowQuantumSkip);
  const ignoreLocks = Boolean(options.ignoreLocks);

  let best: PathMatchResult | null = null;
  let nodesVisited = 0;
  const MAX_NODES = 12000;

  const visited = new Uint8Array(25);
  const currentPath: number[] = [];

  function evaluatePathScore(path: number[]): number {
    let score = 0;
    const isLong = target.length >= 5;
    for (const idx of path) {
      const sp = board[idx].special;
      if (sp === "CURSED") {
        score += isLong ? 30 : -18;
      } else {
        score += SPECIAL_PRIORITY[sp];
      }
    }
    return score;
  }

  function dfs(pos: number, prevIdx: number, usedSkip: boolean) {
    if (nodesVisited > MAX_NODES) return;
    nodesVisited++;

    if (pos >= target.length) {
      const scoreWeight = evaluatePathScore(currentPath) - (usedSkip ? 5 : 0);
      if (!best || scoreWeight > best.scoreWeight) {
        best = {
          path: [...currentPath],
          scoreWeight,
          usedQuantumSkip: usedSkip,
        };
      }
      return;
    }

    for (let i = 0; i < 25; i++) {
      if (visited[i]) continue;
      const tile = board[i];
      if (!ignoreLocks && isTileLocked(tile, now)) continue;

      let stepUsedSkip = usedSkip;
      if (prevIdx !== -1) {
        const connected = areTilesConnected(board[prevIdx], tile);
        if (!connected) {
          if (allowSkip && !usedSkip) {
            stepUsedSkip = true;
          } else {
            continue;
          }
        }
      }

      const consumed = matchTileStep(tile, target, pos, allowPartialPrefix);
      if (consumed === 0) continue;

      visited[i] = 1;
      currentPath.push(i);
      dfs(pos + consumed, i, stepUsedSkip);
      currentPath.pop();
      visited[i] = 0;
    }
  }

  dfs(0, -1, false);
  return best;
}

/**
 * Live prefix pathfinder for keystroke-by-keystroke 3D cube highlighting.
 */
export function findPrefixPath(
  board: BoardTile[],
  rawInput: string,
  options: PathfindOptions = {}
): number[] | null {
  const res = findBestWordPath(board, rawInput, options, true);
  return res ? res.path : null;
}

/**
 * Validates whether an explicit user-traced swipe path forms a valid contiguous path
 * and derives the spelled string (for Wild tiles, uses the supplied word's char if provided).
 */
export function validateExplicitPath(
  board: BoardTile[],
  path: number[],
  word: string,
  options: PathfindOptions = {}
): boolean {
  if (!path.length || board.length !== 25) return false;
  const now = options.now ?? Date.now();
  const seen = new Set<number>();
  let usedSkip = false;

  for (let i = 0; i < path.length; i++) {
    const idx = path[i];
    if (idx < 0 || idx >= 25 || seen.has(idx)) return false;
    seen.add(idx);

    const tile = board[idx];
    if (!options.ignoreLocks && isTileLocked(tile, now)) return false;

    if (i > 0) {
      const prev = board[path[i - 1]];
      if (!areTilesConnected(prev, tile)) {
        if (options.allowQuantumSkip && !usedSkip) {
          usedSkip = true;
        } else {
          return false;
        }
      }
    }
  }

  // Confirm path spells `word`
  const target = word.trim().toUpperCase();
  let pos = 0;
  for (const idx of path) {
    const consumed = matchTileStep(board[idx], target, pos, false);
    if (consumed === 0) return false;
    pos += consumed;
  }
  return pos === target.length;
}

export interface PrefixTrieNode {
  children: Map<string, PrefixTrieNode>;
  isWord: boolean;
}

export function buildPrefixTrie(words: Iterable<string>): PrefixTrieNode {
  const root: PrefixTrieNode = { children: new Map(), isWord: false };
  for (const raw of words) {
    const w = raw.toUpperCase();
    let node = root;
    for (let i = 0; i < w.length; i++) {
      const ch = w[i];
      let next = node.children.get(ch);
      if (!next) {
        next = { children: new Map(), isWord: false };
        node.children.set(ch, next);
      }
      node = next;
    }
    node.isWord = true;
  }
  return root;
}

/**
 * Solves all valid words on a 5x5 board using a Prefix Trie.
 * Used for:
 * - End-of-match "Best Missed Words on This Board"
 * - Oracle's Vision / Lexicon Whisper hint cards
 * - AI Wizard Bot realistic word finding
 */
export function solveBoardWords(
  board: BoardTile[],
  trie: PrefixTrieNode,
  options: {
    minLength?: number;
    maxLength?: number;
    maxResults?: number;
    excludeWords?: Set<string>;
    respectLocks?: boolean;
    now?: number;
  } = {}
): MissedWord[] {
  const minLength = options.minLength ?? 3;
  const maxLength = options.maxLength ?? 10;
  const maxResults = options.maxResults ?? 250;
  const exclude = options.excludeWords;
  const now = options.now ?? Date.now();
  const respectLocks = options.respectLocks ?? false;

  const found = new Map<string, { path: number[]; points: number }>();
  const visited = new Uint8Array(25);
  const path: number[] = [];

  // Precompute adjacency list for fast DFS
  const adj: number[][] = Array.from({ length: 25 }, (_, i) => {
    const list: number[] = [];
    for (let j = 0; j < 25; j++) {
      if (i !== j && areTilesConnected(board[i], board[j])) {
        list.push(j);
      }
    }
    return list;
  });

  function estimateWordScore(word: string, p: number[]): number {
    const len = word.length;
    const base =
      len <= 2 ? 6 : len === 3 ? 10 : len === 4 ? 18 : len === 5 ? 30 : len === 6 ? 48 : len === 7 ? 75 : 110 + (len - 8) * 25;
    let mult = 1;
    let bonus = 0;
    for (const idx of p) {
      const sp = board[idx].special;
      if (sp === "2W") mult *= 2;
      else if (sp === "3L") bonus += 12;
      else if (sp === "2L") bonus += 6;
      else if (sp === "CURSED" && len >= 5) mult *= 1.5;
    }
    return Math.round((base + bonus) * mult);
  }

  let ops = 0;
  const MAX_OPS = 45000;

  function stepIntoNode(
    idx: number,
    node: PrefixTrieNode,
    prefix: string
  ) {
    if (ops > MAX_OPS || found.size >= maxResults * 2) return;
    ops++;

    const tile = board[idx];
    if (respectLocks && isTileLocked(tile, now)) return;

    // Limit wildcard fan-out to top frequent letters if needed, or traverse existing trie children
    if (tile.special === "WILD") {
      // Only fan out on wild if prefix length <= 5 to stay super fast
      if (prefix.length > 5) return;
      for (const [ch, child] of node.children) {
        advance(idx, child, prefix + ch);
      }
      return;
    }

    const letters = tile.letter.toUpperCase();
    let curr: PrefixTrieNode | undefined = node;
    for (let k = 0; k < letters.length; k++) {
      curr = curr.children.get(letters[k]);
      if (!curr) return;
    }
    advance(idx, curr, prefix + letters);
  }

  function advance(idx: number, node: PrefixTrieNode, word: string) {
    visited[idx] = 1;
    path.push(idx);

    if (node.isWord && word.length >= minLength && (!exclude || !exclude.has(word))) {
      const pts = estimateWordScore(word, path);
      const prev = found.get(word);
      if (!prev || pts > prev.points) {
        found.set(word, { path: [...path], points: pts });
      }
    }

    if (word.length < maxLength && node.children.size > 0) {
      const neighbors = adj[idx];
      for (let i = 0; i < neighbors.length; i++) {
        const nextIdx = neighbors[i];
        if (!visited[nextIdx]) {
          stepIntoNode(nextIdx, node, word);
        }
      }
    }

    path.pop();
    visited[idx] = 0;
  }

  for (let i = 0; i < 25; i++) {
    stepIntoNode(i, trie, "");
  }

  return Array.from(found.entries())
    .map(([word, data]) => ({ word, points: data.points, path: data.path }))
    .sort((a, b) => b.points - a.points || b.word.length - a.word.length)
    .slice(0, maxResults);
}
