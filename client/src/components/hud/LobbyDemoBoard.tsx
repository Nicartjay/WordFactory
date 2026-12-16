import { useEffect, useMemo, useState } from "react";
import {
  calculateWordScore,
  findBestWordPath,
  getLetterValue,
  type BoardTile,
} from "@wordfactory/shared";

/**
 * A static, CSS-only 5x5 tray on the title screen that traces one word in a loop.
 * The word is resolved with the game's own pathfinder and the points come from the
 * game's own scorer, so what the title screen promises is what a real match pays.
 */

// Row-major 5x5. WIZARD snakes 1 -> 7 -> 12 -> 18 -> 17 -> 11 (diagonals count as neighbours).
const LETTERS = "SWTOENLICKHDZUMPBRAFGEYVT".split("");
const DEMO_WORD = "WIZARD";

function buildBoard(): BoardTile[] {
  return LETTERS.map((letter, index) => ({
    index,
    row: Math.floor(index / 5),
    col: index % 5,
    letter,
    special: "none",
    status: null,
  }));
}

function useDemoSequence(pathLength: number) {
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reduced) return;
    const id = setInterval(() => setTick((t) => t + 1), 430);
    return () => clearInterval(id);
  }, [reduced]);

  if (reduced) return { lit: pathLength, forged: true };
  // 0 blank, 1..n tracing, then hold the forged state, then a beat of blank
  const cycle = pathLength + 11;
  const phase = tick % cycle;
  if (phase === 0 || phase === cycle - 1) return { lit: 0, forged: false };
  if (phase <= pathLength) return { lit: phase, forged: false };
  return { lit: pathLength, forged: true };
}

export function LobbyDemoBoard() {
  const { board, path, points } = useMemo(() => {
    const b = buildBoard();
    const found = findBestWordPath(b, DEMO_WORD);
    const p = found?.path ?? [];
    const calc = calculateWordScore({
      word: DEMO_WORD,
      board: b,
      path: p,
      combo: 1,
      activeEffects: [],
    });
    return { board: b, path: p, points: calc.points };
  }, []);

  const { lit, forged } = useDemoSequence(path.length);
  const litSet = new Map(path.slice(0, lit).map((idx, order) => [idx, order]));

  const polyline = path
    .slice(0, lit)
    .map((idx) => `${(idx % 5) + 0.5},${Math.floor(idx / 5) + 0.5}`)
    .join(" ");

  return (
    <figure className="w-full max-w-[290px]">
      <div className="relative aspect-square w-full rounded-xl bg-[#2a1b12] p-[7px] shadow-[0_18px_34px_rgba(8,4,2,0.55)] ring-1 ring-[#c9a25a]/45">
        <div className="relative h-full w-full rounded-lg bg-[#17100b] p-1.5">
          <div className="grid h-full w-full grid-cols-5 grid-rows-5 gap-[5px]">
            {board.map((tile) => {
              const order = litSet.get(tile.index);
              const isLit = order !== undefined;
              return (
                <div
                  key={tile.index}
                  className={`relative flex items-center justify-center rounded-md border-b-[3px] font-mono-num text-[17px] font-extrabold leading-none transition-all duration-200 ${
                    isLit
                      ? forged
                        ? "-translate-y-[2px] border-[#0f7a4f] bg-[#e6f6ea] text-[#0b4d33]"
                        : "-translate-y-[2px] border-[#b9791c] bg-[#fff0c9] text-[#6b3f05]"
                      : "border-[#b8a888] bg-[#efe5cf] text-[#3a2d22]"
                  }`}
                >
                  {tile.letter}
                  <span
                    className={`absolute bottom-[3px] right-[4px] text-[7.5px] font-bold ${
                      isLit ? "opacity-70" : "opacity-45"
                    }`}
                  >
                    {getLetterValue(tile.letter)}
                  </span>
                </div>
              );
            })}
          </div>

          {lit > 1 && (
            <svg
              viewBox="0 0 5 5"
              className="pointer-events-none absolute inset-1.5 h-[calc(100%-12px)] w-[calc(100%-12px)]"
              aria-hidden="true"
            >
              <polyline
                points={polyline}
                fill="none"
                stroke={forged ? "#2fd08a" : "#ffb22e"}
                strokeWidth="0.1"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.9"
              />
            </svg>
          )}
        </div>
      </div>

      <figcaption className="mt-3 flex items-center gap-2 font-mono-num text-[12px]">
        <span className="flex gap-[3px]" aria-label={`Demo word ${DEMO_WORD}`}>
          {DEMO_WORD.split("").map((ch, i) => (
            <span
              key={i}
              className={`flex h-[22px] w-[18px] items-center justify-center rounded-[4px] text-[12px] font-extrabold transition-colors duration-200 ${
                i < lit
                  ? forged
                    ? "bg-[#2fd08a] text-[#06281a]"
                    : "bg-[#ffb22e] text-[#3d2300]"
                  : "bg-[#f4e9d2]/12 text-transparent"
              }`}
            >
              {ch}
            </span>
          ))}
        </span>
        <span
          className={`font-extrabold text-[#2fd08a] transition-opacity duration-200 ${
            forged ? "opacity-100" : "opacity-0"
          }`}
        >
          +{points}
        </span>
      </figcaption>
    </figure>
  );
}
