import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import "./preload.css";
import { getLetterValue } from "@wordfactory/shared";
import {
  getPreloadSnapshot,
  shouldPreloadAssets,
  skipAssetPreload,
  startAssetPreload,
  subscribePreload,
} from "./assetPreload";

/** The cube letters that spell out the wait. Each one fills with gold as its share of the files arrives. */
const WORD = "LOADING".split("");

/** How long the full trough is held before the screen lifts, and how long the lift takes (matches the CSS). */
const HOLD_MS = 320;
const LEAVE_MS = 480;
/** The Skip button waits a moment so a quick connection never sees it. */
const SKIP_AFTER_MS = 2500;

type Phase = "loading" | "leaving" | "gone";

/**
 * Opens the site on the preload screen while the game's pictures and wizard films are fetched. The game itself
 * mounts only once everything is in (or the player skips), so the first card, effect or film never pops in.
 */
export function PreloadGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(() => (shouldPreloadAssets() ? "loading" : "gone"));

  // loading -> leaving: once every file has settled, hold the full word for a beat
  useEffect(() => {
    if (phase !== "loading") return;
    let cancelled = false;
    let timer = 0;
    void startAssetPreload().then(() => {
      if (!cancelled) timer = window.setTimeout(() => setPhase("leaving"), HOLD_MS);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase]);

  // leaving -> gone: the screen fades out, then leaves the page
  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("gone"), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return (
    <>
      {phase !== "loading" && children}
      {phase !== "gone" && <PreloadScreen leaving={phase === "leaving"} />}
    </>
  );
}

function PreloadScreen({ leaving }: { leaving: boolean }) {
  const snap = useSyncExternalStore(subscribePreload, getPreloadSnapshot);
  const [canSkip, setCanSkip] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setCanSkip(true), SKIP_AFTER_MS);
    return () => window.clearTimeout(t);
  }, []);

  const pct = Math.round((snap.done ? 1 : Math.min(0.99, snap.fraction)) * 100);
  const sub = snap.done ? "The factory is ready" : snap.label || "Warming the cauldron";

  return (
    <div
      className="awf-preload"
      data-leaving={leaving}
      role="progressbar"
      aria-label="Loading the game"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
    >
      <div className="awf-preload-inner">
        <img src="/logo.webp" alt="Arcane Word Factory" draggable={false} className="awf-preload-logo" />

        <div className="awf-cubes" aria-hidden="true">
          <div className="awf-cubes-row">
            {WORD.map((letter, i) => {
              const fill = snap.done ? 1 : Math.min(1, Math.max(0, (pct / 100) * WORD.length - i));
              return (
                <div
                  key={i}
                  className="awf-cube"
                  data-active={!snap.done && fill > 0 && fill < 1}
                  data-lit={fill >= 1}
                  data-done={snap.done}
                  style={{ "--f": fill, "--i": i } as CSSProperties}
                >
                  <div className="f front">
                    <span className="awf-cube-letter">{letter}</span>
                    <span className="awf-cube-value">{getLetterValue(letter)}</span>
                  </div>
                  <div className="f right" />
                  <div className="f top" />
                  <div className="awf-cube-shadow" />
                </div>
              );
            })}
          </div>
        </div>

        <div className="awf-trough-stage" style={{ "--p": pct / 100 } as CSSProperties} aria-hidden="true">
          <div className="awf-trough-glow" />
          <div className="awf-trough">
            <div className="face floor" />
            <div className="face back" />
            <div className="face left" />
            <div className="awf-brew">
              <div className="face floor" />
              <div className="face back" />
              <div className="face left" />
              <div className="face right" />
              <div className="face top" />
              <div className="face front" />
            </div>
            <div className="face right" />
            <div className="face front" />
          </div>
        </div>

        <div className="awf-preload-pct">{pct}%</div>
        <div className="awf-preload-title">Setting up the factory</div>
        <div className="awf-preload-sub" aria-live="polite">
          {sub}
          {!snap.done && snap.files > 0 ? ` (${Math.min(snap.finished + 1, snap.files)} of ${snap.files})` : ""}
        </div>

        <button
          type="button"
          onClick={skipAssetPreload}
          className="awf-preload-skip"
          style={{ opacity: canSkip && !snap.done ? 1 : 0, pointerEvents: canSkip && !snap.done ? "auto" : "none" }}
          tabIndex={canSkip && !snap.done ? 0 : -1}
        >
          Skip
        </button>
      </div>
    </div>
  );
}
