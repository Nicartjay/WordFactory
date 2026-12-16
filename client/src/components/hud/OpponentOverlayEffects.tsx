import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Lock, Orbit } from "lucide-react";
import { useGameStore } from "../../store/gameStore";
import { burstTone } from "../scene/vfxHostility";

type FlashKind = "LIGHTNING" | "GLITCH" | "EXPLOSION";
interface ScreenFlash {
  id: string;
  kind: FlashKind;
  strength: number;
}

/** Brief, non-blocking screen-edge reactions. Never intercepts pointer input. */
function SpellScreenFlash({ flash }: { flash: ScreenFlash }) {
  const s = flash.strength;
  if (flash.kind === "LIGHTNING") {
    return (
      <motion.div
        key={flash.id}
        className="absolute inset-0"
        style={{
          boxShadow: "inset 0 0 90px 26px rgba(186, 236, 255, 0.95), inset 0 0 28px 6px rgba(255,255,255,0.9)",
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1 * s, 0.1, 0.85 * s, 0, 0.5 * s, 0] }}
        transition={{ duration: 0.7, times: [0, 0.06, 0.16, 0.24, 0.4, 0.5, 1], ease: "linear" }}
      />
    );
  }
  if (flash.kind === "GLITCH") {
    return (
      <motion.div
        key={flash.id}
        className="absolute inset-0 mix-blend-screen"
        style={{
          backgroundImage:
            "repeating-linear-gradient(0deg, rgba(34,240,255,0.30) 0px, rgba(34,240,255,0.30) 2px, rgba(255,43,214,0.26) 2px, rgba(255,43,214,0.26) 4px, transparent 4px, transparent 9px)",
          boxShadow: "inset 6px 0 0 rgba(255,43,214,0.4), inset -6px 0 0 rgba(34,240,255,0.4)",
        }}
        initial={{ opacity: 0, x: 0 }}
        animate={{ opacity: [0, 0.9 * s, 0.2, 0.75 * s, 0], x: [0, -7, 5, -3, 0] }}
        transition={{ duration: 0.6, ease: "linear" }}
      />
    );
  }
  return (
    <motion.div
      key={flash.id}
      className="absolute inset-0"
      style={{
        background:
          "radial-gradient(circle at 50% 55%, transparent 38%, rgba(255, 132, 40, 0.5) 78%, rgba(220, 38, 38, 0.65) 100%)",
      }}
      initial={{ opacity: 0, scale: 1.06 }}
      animate={{ opacity: [0, 1 * s, 0], scale: [1.06, 1, 1] }}
      transition={{ duration: 0.62, times: [0, 0.14, 1], ease: "easeOut" }}
    />
  );
}

export function OpponentOverlayEffects() {
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const floatingFeedbacks = useGameStore((s) => s.floatingFeedbacks);
  const latestBurst = useGameStore((s) => s.vfxBursts[s.vfxBursts.length - 1]);

  const [flash, setFlash] = useState<ScreenFlash | null>(null);
  useEffect(() => {
    if (!latestBurst) return;
    const t = latestBurst.vfxType;
    if (t !== "LIGHTNING" && t !== "GLITCH" && t !== "EXPLOSION") return;
    // Bursts older than a second are stale (e.g. re-mount); only react to fresh ones
    if (Date.now() - latestBurst.createdAt > 1000) return;
    // Only an attack aimed at someone flashes my screen: a self-buff never looks hostile
    const tone = burstTone(latestBurst);
    if (tone === "selfcast") return;
    setFlash({ id: latestBurst.id, kind: t, strength: tone === "echo" ? 0.45 : 1 });
    const timer = setTimeout(() => setFlash(null), 800);
    return () => clearTimeout(timer);
  }, [latestBurst]);

  const me = room?.players.find((p) => p.id === playerId);
  const now = Date.now();
  const has = (type: string) =>
    Boolean(me?.activeEffects.some((e) => e.type === type && e.expiresAt > now));

  const dimLantern = has("DIM_LANTERN");
  const bloodMoon = has("BLOOD_MOON");
  const zeroGravity = has("ZERO_GRAVITY");
  const silenced = has("SILENCED");
  const isCountdown = room?.phase === "COUNTDOWN";
  const countdownSec =
    isCountdown && room?.countdownEndsAt
      ? Math.max(1, Math.ceil((room.countdownEndsAt - now) / 1000))
      : null;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {/* Spell impact screen-edge reaction (lightning flash / glitch scanlines / blast vignette) */}
      {flash && <SpellScreenFlash key={flash.id} flash={flash} />}

      {/* Dim Lantern spotlight vignette */}
      {dimLantern && (
        <div
          className="absolute inset-0 transition-opacity duration-300"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, transparent 22%, rgba(12, 10, 18, 0.72) 72%)",
          }}
        />
      )}

      {/* Blood Moon crimson perimeter aura */}
      {bloodMoon && (
        <div
          className="absolute inset-0 animate-pulse"
          style={{
            boxShadow: "inset 0 0 60px rgba(220, 38, 38, 0.42)",
          }}
        />
      )}

      {/* Zero Gravity AOE cosmic field glow & curved-rectangle status badge */}
      {zeroGravity && (
        <>
          <div
            className="absolute inset-0 transition-opacity duration-500"
            style={{
              boxShadow: "inset 0 0 64px rgba(99, 102, 241, 0.34)",
            }}
          />
          <div className="absolute top-2 left-2 bg-indigo-950/88 text-indigo-100 text-[10px] font-bold tracking-wider uppercase px-2.5 py-1 rounded-lg border border-indigo-400/70 shadow-md inline-flex items-center gap-1.5">
            <Orbit className="w-3 h-3 text-cyan-300 animate-spin" />
            <span>Zero Gravity AOE</span>
          </div>
        </>
      )}

      {/* Silence Seal subtle indicator */}
      {silenced && (
        <div className="absolute top-2 right-2 bg-purple-900/85 text-purple-100 text-[10px] font-bold px-2 py-0.5 rounded-lg border border-purple-400 inline-flex items-center gap-1">
          <Lock className="w-2.5 h-2.5" /> Deck Silenced
        </div>
      )}

      {/* 3D Shake Countdown Overlay */}
      <AnimatePresence>
        {isCountdown && countdownSec && countdownSec <= 3 && (
          <motion.div
            key={countdownSec}
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.4 }}
            transition={{ duration: 0.35 }}
            className="absolute inset-0 flex flex-col items-center justify-center bg-black/15"
          >
            <div className="font-display font-extrabold text-6xl sm:text-7xl text-[#FFFDF8] drop-shadow-[0_6px_18px_rgba(36,30,26,0.65)]">
              {countdownSec}
            </div>
            <div className="mt-1 px-3 py-1 rounded-lg bg-[#241E1A]/85 text-amber-200 font-display text-xs uppercase tracking-[0.2em]">
              Shaking 3D Word Factory...
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Word Score & Card Draw Popups */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
        <AnimatePresence>
          {floatingFeedbacks.map((fb) => (
            <motion.div
              key={fb.id}
              initial={{ opacity: 0, y: 14, scale: 0.8 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -24, scale: 0.9 }}
              transition={{ duration: 0.25 }}
              className={`px-3 py-1 rounded-lg shadow-lg border text-xs font-extrabold flex items-center gap-2 whitespace-nowrap ${
                fb.tone === "gold"
                  ? "bg-amber-500 text-white border-amber-300"
                  : "bg-emerald-600 text-white border-emerald-300"
              }`}
            >
              <span className="font-mono-num">{fb.text}</span>
              {fb.subtext && (
                <span className="text-[10.5px] opacity-95 border-l border-white/35 pl-2">
                  {fb.subtext}
                </span>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
