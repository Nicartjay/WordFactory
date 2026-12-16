import type { CardCategory } from "@wordfactory/shared";
import {
  createElement,
  useCallback,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";

/** Nano Banana painted enamel stock for each card category (client/public/card-frames). */
export const FRAME_URL: Record<CardCategory, string> = {
  SPELL: "/card-frames/spell.jpg",
  CURSE: "/card-frames/curse.jpg",
  QUICK_PLAY: "/card-frames/quick.jpg",
  TRAP: "/card-frames/trap.jpg",
  RELIC: "/card-frames/relic.jpg",
};

export const PARCHMENT_URL = "/card-frames/parchment.jpg";
export const HOLO_URL = "/card-frames/holo.jpg";
export const CARD_BACK_URL = "/card-frames/back.jpg";

/** The two colours the foil sweeps between, per category. */
export const FOIL_TINT: Record<CardCategory, [string, string]> = {
  SPELL: ["#3df5b0", "#d4ff6a"],
  CURSE: ["#ff4d6d", "#ffb347"],
  QUICK_PLAY: ["#4dd2ff", "#8a8bff"],
  TRAP: ["#ff5ce1", "#8a5cff"],
  RELIC: ["#ffd24d", "#ff8a3d"],
};

/** Bronze for common cards up to bright gold for mythics. */
export const EDGE_BY_RARITY: Record<number, string> = {
  1: "linear-gradient(135deg,#d9b48a 0%,#8d6238 30%,#e3c298 52%,#6f4a26 76%,#cfa77a 100%)",
  2: "linear-gradient(135deg,#e6d6b4 0%,#9d8a62 30%,#f0e4c6 52%,#7c6a46 76%,#ddcca4 100%)",
  3: "linear-gradient(135deg,#f3dc92 0%,#b8872c 28%,#f6e3a1 50%,#8f6618 74%,#e8c565 100%)",
  4: "linear-gradient(135deg,#fff0b0 0%,#d7a22e 26%,#fff3bf 50%,#a8741a 74%,#ffe083 100%)",
  5: "linear-gradient(135deg,#fffbe0 0%,#f2bf3a 24%,#fff8cc 48%,#c98c14 72%,#ffe9a0 100%)",
};

function buildSparkleUrl(): string {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const colours = ["#ffffff", "#bff6ff", "#ffd1f3", "#fff3b8"];
  let body = "";
  for (let i = 0; i < 18; i++) {
    const x = Math.round(rnd() * 150 + 5);
    const y = Math.round(rnd() * 150 + 5);
    const s = 2 + rnd() * 5;
    const c = colours[i % colours.length];
    body += `<path d='M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z' fill='${c}'/>`;
  }
  for (let i = 0; i < 26; i++) {
    body += `<circle cx='${Math.round(rnd() * 160)}' cy='${Math.round(rnd() * 160)}' r='${(0.5 + rnd() * 0.9).toFixed(1)}' fill='#ffffff' opacity='${(0.5 + rnd() * 0.5).toFixed(2)}'/>`;
  }
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'>${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export const SPARKLE_URL = buildSparkleUrl();

/**
 * Pointer-driven tilt and foil position, written straight to CSS variables so
 * React never re-renders while the cursor moves. Touch input is ignored (the
 * foil idles on its own there).
 */
export function useCardTilt(maxTilt: number) {
  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === "touch") return;
      const el = e.currentTarget;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const px = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const py = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      el.classList.add("is-active");
      el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
      el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
      el.style.setProperty("--rx", `${((0.5 - py) * maxTilt).toFixed(2)}deg`);
      el.style.setProperty("--ry", `${((px - 0.5) * maxTilt).toFixed(2)}deg`);
      el.style.setProperty("--bgx", `${(25 + px * 50).toFixed(1)}%`);
      el.style.setProperty("--bgy", `${(25 + py * 50).toFixed(1)}%`);
    },
    [maxTilt]
  );

  const onPointerLeave = useCallback((e: PointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    el.classList.remove("is-active");
    el.style.removeProperty("--mx");
    el.style.removeProperty("--my");
    el.style.removeProperty("--rx");
    el.style.removeProperty("--ry");
    el.style.removeProperty("--bgx");
    el.style.removeProperty("--bgy");
  }, []);

  return { onPointerMove, onPointerLeave };
}

/** Foil, holographic texture, sparkle and glare, stacked by rarity. */
export function FoilLayers({ rarity, all = false }: { rarity: number; all?: boolean }) {
  return (
    <>
      {(all || rarity >= 3) && <div className="tcard-foil" aria-hidden="true" />}
      {(all || rarity >= 4) && <div className="tcard-holo" aria-hidden="true" />}
      {(all || rarity >= 5) && <div className="tcard-sparkle" aria-hidden="true" />}
      <div className="tcard-glare" aria-hidden="true" />
    </>
  );
}


/**
 * One line of card text that is guaranteed to fit its box. It starts from the CSS estimate (`.tcard-fit`) and,
 * after the fonts are ready, shrinks in small steps until nothing overflows, so long names never get clipped.
 */
export function FitText({
  children,
  className = "",
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = "";
      let size = parseFloat(getComputedStyle(el).fontSize);
      let guard = 0;
      while (el.scrollWidth > el.clientWidth + 0.5 && size > 5 && guard++ < 24) {
        size -= 0.25;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) fit();
    });
    return () => {
      cancelled = true;
    };
  });
  return createElement("span", { ref, className: `tcard-fit ${className}`, style }, children);
}
