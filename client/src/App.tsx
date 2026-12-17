import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useVisualViewport } from "./hooks/useVisualViewport";
import { isAutoStarting, useGameStore } from "./store/gameStore";
import { LobbyScreen } from "./components/hud/LobbyScreen";
import { TopHudBar } from "./components/hud/TopHudBar";
import { WordInputBar } from "./components/hud/WordInputBar";
import { OpponentOverlayEffects } from "./components/hud/OpponentOverlayEffects";

// The 3D arena (three.js) and the results screen only load once a match starts, so the title screen opens fast.
const WordFactoryCanvas = lazy(() => loadArena().then((m) => ({ default: m.WordFactoryCanvas })));
// The page-transition dice wall (three.js) is fetched once the title screen has settled, never during first paint.
const DiceWallLayer = lazy(() =>
  import("./components/transition/DiceWallLayer").then((m) => ({ default: m.DiceWallLayer })),
);
const GrimoireStormLayer = lazy(() =>
  import("./components/transition/GrimoireStormLayer").then((m) => ({ default: m.GrimoireStormLayer })),
);
const ResultsCeremony = lazy(() =>
  import("./components/hud/ResultsCeremony").then((m) => ({ default: m.ResultsCeremony })),
);
import { CardActivationBanner } from "./components/cards/CardActivationBanner";
import { loadArena } from "./components/scene/loadArena";
import { pageTransition } from "./components/transition/pageTransition";
import { markArenaGone } from "./components/transition/arenaReady";
import { hasHueRoll, screenFilterFor } from "./screenFilter";

/** Mounts the dice wall a moment after the first paint, when the browser is idle. */
function DiceWallHost() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const start = () => setOn(true);
    const t = setTimeout(() => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 2500 });
      else start();
    }, 900);
    return () => clearTimeout(t);
  }, []);
  return on ? (
    <Suspense fallback={null}>
      <DiceWallLayer />
      <GrimoireStormLayer />
    </Suspense>
  ) : null;
}

export default function App() {
  const viewport = useVisualViewport();
  const initSocket = useGameStore((s) => s.initSocket);
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const results = useGameStore((s) => s.results);
  const setTypedWord = useGameStore((s) => s.setTypedWord);
  const submitCurrentWord = useGameStore((s) => s.submitCurrentWord);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Extract optional ?room=CODE invite code from URL
  const initialJoinCode =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
          .get("room")
          ?.toUpperCase()
          .replace(/[^A-Z]/g, "")
          .slice(0, 4) ?? ""
      : "";

  useEffect(() => {
    initSocket();
  }, [initSocket]);

  // Seamless desktop typing: even without clicking the input box, typing A-Z or Enter works instantly!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (room?.phase !== "PLAYING") return;
      if (document.activeElement === inputRef.current) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Enter") {
        e.preventDefault();
        submitCurrentWord();
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        const curr = useGameStore.getState().typedWord;
        setTypedWord(curr.slice(0, -1));
        return;
      }
      if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        const curr = useGameStore.getState().typedWord;
        setTypedWord(curr + e.key.toUpperCase());
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [room?.phase, setTypedWord, submitCurrentWord]);

  const inArena =
    room !== null &&
    (room.phase === "COUNTDOWN" ||
      room.phase === "PLAYING" ||
      room.phase === "FINISHED" ||
      Boolean(results));
  const screen = !room ? "title" : inArena ? "arena" : "lobby";
  const phase = room?.phase;

  // The new screen is on the page: let the dice wall lift (the arena also waits for its 3D tray to paint).
  useEffect(() => {
    if (screen !== "arena") markArenaGone();
    if (!pageTransition.isActive()) return;
    if (screen === "lobby" && isAutoStarting()) return;
    pageTransition.settle({ waitForArena: screen === "arena" });
  }, [screen, phase]);

  // Screen-wide looks from the chaos relics (Photo Negative #150, Film Noir #175, Rainbow Roll #197 ...):
  // the whole arena is filtered while the relic lasts. Several can stack, so they join into one filter.
  const myEffects = room?.players.find((p) => p.id === playerId)?.activeEffects ?? [];
  const nowMs = Date.now();
  // Only while the match is on: once it ends (or while the results show) the screen is always back to normal
  const matchLive = phase === "COUNTDOWN" || phase === "PLAYING";
  const screenFilter = matchLive ? screenFilterFor(myEffects, nowMs) : undefined;
  const hueRoll = matchLive && hasHueRoll(myEffects, nowMs);

  const arenaView = (
    <div
      className={`relative flex flex-col w-full h-full overflow-hidden arcane-table-bg${hueRoll ? " awf-hue-roll" : ""}`}
      style={{ filter: screenFilter, transition: "filter 300ms ease" }}
    >
      {/* Dramatic Yu-Gi-Oh Card / Trap Activation Banner */}
      <CardActivationBanner />

      {/* 1. Slim Top HUD (Timer, Score, Combo, Tappable Rival Targets) */}
      <TopHudBar compact={viewport.isCompactHeight} />

      {/* 2. Center 3D 5x5 Word Factory Arena (Auto-fits remaining height above mobile KB!) */}
      <div className="relative flex-1 min-h-0 w-full">
        <Suspense fallback={null}>
          <WordFactoryCanvas isCompact={viewport.isCompactHeight} />
        </Suspense>
        <OpponentOverlayEffects />
      </div>

      {/* 3. Typable Word Bar + Auto-Path Status + Combo Distraction Surge Bar */}
      <WordInputBar
        compact={viewport.isCompactHeight}
        inputRef={inputRef}
        isKeyboardOpen={viewport.isKeyboardOpen}
      />

      {/* 4. End-of-Match Podium, MVP & Superlative Ceremony */}
      {results && (
        <Suspense fallback={null}>
          <ResultsCeremony />
        </Suspense>
      )}
    </div>
  );

  // The dice wall sits at the same spot in the tree for every screen, so it is never remounted mid-transition.
  return (
    <>
      {inArena ? arenaView : <LobbyScreen initialJoinCode={initialJoinCode} />}
      <DiceWallHost />
    </>
  );
}
