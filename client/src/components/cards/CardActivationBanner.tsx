import { AnimatePresence, motion } from "framer-motion";
import { CARD_MAP, type CardCategory } from "@wordfactory/shared";
import { ShieldAlert, Sparkles, Zap } from "lucide-react";
import { useGameStore, type ActiveFlight } from "../../store/gameStore";
import { useMemo, type CSSProperties } from "react";
import { MagicCard } from "./MagicCard";
import {
  CARD_BACK_URL,
  EDGE_BY_RARITY,
  FoilLayers,
  SPARKLE_URL,
  useCardTilt,
} from "./cardFinish";
import { WizardAvatar } from "../hud/WizardAvatar";
import { trayHalfWidthPx } from "../scene/trayLayout";

const CATEGORY_GLOW: Record<CardCategory, string> = {
  SPELL: "rgba(16, 185, 129, 0.55)",
  CURSE: "rgba(220, 38, 38, 0.6)",
  QUICK_PLAY: "rgba(14, 165, 233, 0.58)",
  TRAP: "rgba(192, 38, 211, 0.68)",
  RELIC: "rgba(245, 158, 11, 0.65)",
};

function FaceDownDuelCard({ flightSec }: { flightSec: number }) {
  const tilt = useCardTilt(14);
  return (
    <div
      className="tcard tcard-flight relative flex h-[372px] w-[240px] flex-col items-center justify-end rounded-[14px] p-[5px]"
      style={
        {
          "--flight": `${flightSec}s`,
          background: EDGE_BY_RARITY[4],
          "--c1": "#ff5ce1",
          "--c2": "#8a5cff",
          "--sparkle": SPARKLE_URL,
        } as CSSProperties
      }
      {...tilt}
    >
      <div
        className="tcard-face flex items-end justify-center rounded-[10px] pb-6"
        style={{ backgroundImage: `url(${CARD_BACK_URL})` }}
      >
        <FoilLayers rarity={5} all />
        <span className="tcard-text rounded-md border border-fuchsia-300/70 bg-black/65 px-3 py-1 font-display text-[11px] font-extrabold uppercase tracking-[0.22em] text-fuchsia-100">
          Face-down trap set
        </span>
      </div>
    </div>
  );
}

interface FlightGeo {
  /** -1 = left lane, 1 = right lane */
  side: -1 | 1;
  /** Lane centre relative to the screen centre, px */
  laneX: number;
  /** Vertical centre of the board area relative to the screen centre, px */
  centreY: number;
  /** Distance from the screen centre to just past the outer edge, px */
  edgeX: number;
  scale: number;
  /** Sideways drift through the lane, px (phones barely move) */
  drift: number;
  /** No room beside the board (phones): small corner card, no text ribbons */
  narrow: boolean;
}

/**
 * Works out where the flying card may go without covering the tray. The tray's
 * on-screen width comes from the same camera maths the 3D scene uses, so the
 * card lives in the free space to its left or right.
 */
function measureFlight(side: -1 | 1): FlightGeo {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const canvas = document.querySelector("canvas");
  const r = canvas?.getBoundingClientRect();
  const cx = r ? r.left + r.width / 2 : vw / 2;
  const cw = r?.width ?? vw;
  const ch = r?.height ?? vh;
  const centreY = (r ? r.top + r.height / 2 : vh / 2) - vh / 2;
  const half = trayHalfWidthPx(cw, ch);
  const laneW = side < 0 ? cx - half : vw - (cx + half);
  const laneCentre = side < 0 ? (cx - half) / 2 : (cx + half + vw) / 2;
  const fit = (laneW - 20) / 270;
  if (fit >= 0.62) {
    return {
      side,
      laneX: laneCentre - vw / 2,
      centreY,
      edgeX: side * (vw / 2 + 170),
      scale: Math.min(0.94, fit),
      drift: 26,
      narrow: false,
    };
  }
  // Phones have no free lane: the card peeks in from the screen edge and its inner
  // edge stops at the tray frame, so the letters are never covered.
  const narrowScale = 0.36;
  const cardW = 240 * narrowScale;
  const innerEdge = side < 0 ? cx - half + 14 : cx + half - 14; // overlaps only the wooden frame
  // keep the whole card on screen, a few px in from the edge
  const centre =
    side < 0
      ? Math.max(innerEdge - cardW / 2, cardW / 2 + 4)
      : Math.min(innerEdge + cardW / 2, vw - cardW / 2 - 4);
  return {
    side,
    laneX: centre - vw / 2,
    centreY: centreY + ch * 0.16,
    edgeX: side * (vw / 2 + 120),
    scale: narrowScale,
    drift: 3,
    narrow: true,
  };
}

/**
 * Offsets for cards that fly while another is still in the air. Odd slots lift up and even slots drop
 * down, so a chain of spells fans out inside the same lane without ever covering the tray.
 */
function slotOffset(slot: number, geo: FlightGeo): { x: number; y: number } {
  if (slot === 0) return { x: 0, y: 0 };
  const rank = Math.ceil(slot / 2);
  const dir = slot % 2 === 1 ? -1 : 1;
  const step = geo.narrow ? 38 : 74;
  return { x: geo.narrow ? 0 : geo.side * rank * 10, y: dir * rank * step };
}

function FlightCard({ flight }: { flight: ActiveFlight }) {
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const ev = flight.event;
  const flightSec = Math.max(1.6, flight.ms / 1000);

  const flightCardDef = ev.trapCardId
    ? CARD_MAP.get(ev.trapCardId)
    : ev.cardId
    ? CARD_MAP.get(ev.cardId)
    : undefined;

  // Your own cards use the left lane, rivals' cards the right lane. Measured once, when it takes off.
  const geo = useMemo<FlightGeo>(
    () => measureFlight(ev.actorId === playerId ? -1 : 1),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ev.id]
  );
  const off = slotOffset(flight.slot, geo);
  // Stacked cards are a little smaller so each one stays readable
  const stackScale = flight.slot === 0 ? 1 : 0.9;

  const isTrapTrigger = ev.type === "TRAP_TRIGGERED";
  const isFaceDownSet = ev.type === "CARD_CAST" && !flightCardDef;

  const actorPlayer = room?.players.find((p) => p.id === ev.actorId);
  const targetNames = (ev.targetIds ?? [])
    .filter((id) => id !== ev.actorId)
    .map((id) => room?.players.find((p) => p.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  const glowColor = isFaceDownSet
    ? CATEGORY_GLOW.TRAP
    : flightCardDef
    ? CATEGORY_GLOW[flightCardDef.category]
    : CATEGORY_GLOW.RELIC;

  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      style={{ zIndex: flight.seq % 1000 }}
    >
      <motion.div
        initial={{
          opacity: 0,
          x: geo.edgeX,
          y: geo.centreY + 24 + off.y,
          scale: 0.7,
          rotateY: isTrapTrigger ? 180 : geo.side * 32,
          rotateZ: geo.side * 10,
        }}
        animate={{
          opacity: [0, 1, 1, 0],
          // swoop in from the outer edge, drift slowly through the lane (slow motion), then leave the way it came
          x: [
            geo.edgeX,
            geo.laneX + off.x + geo.side * geo.drift,
            geo.laneX + off.x - geo.side * geo.drift,
            geo.edgeX,
          ],
          y: [
            geo.centreY + 24 + off.y,
            geo.centreY + off.y,
            geo.centreY + off.y - 8,
            geo.centreY + off.y - 46,
          ],
          scale: [0.7, 1, 1.06, 0.74],
          rotateY: [isTrapTrigger ? 180 : geo.side * 32, geo.side * 8, -geo.side * 6, geo.side * 28],
          rotateZ: [geo.side * 10, 0, 0, geo.side * -8],
        }}
        transition={{
          duration: flightSec,
          // short entry and exit around a long middle segment reads as slow motion
          times: [0, 0.2, 0.74, 1],
          ease: ["easeOut", "linear", "easeIn"],
        }}
        className="relative flex flex-col items-center"
      >
        <div
          className="relative flex flex-col items-center"
          style={{ transform: `scale(${geo.scale * stackScale})`, transformOrigin: "center" }}
        >
          {/* Expanding Elemental Shockwave Halo behind the flying card */}
          <motion.div
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1.55, opacity: [0, 0.9, 0] }}
            transition={{ delay: flightSec * 0.3, duration: 1, ease: "easeOut" }}
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[260px] h-[260px] rounded-3xl border-[4px]"
            style={{
              borderColor: glowColor,
              boxShadow: `0 0 65px 18px ${glowColor}`,
            }}
          />

          {/* Soft ambient spotlight behind card */}
          <div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[280px] h-[340px] rounded-3xl blur-2xl opacity-55"
            style={{ backgroundColor: glowColor }}
          />

          {/* Responsive wrapper so full card fits comfortably even on 390x420 mobile KB view */}
          <div className="relative z-10 flex flex-col items-center">
            {/* Top Caster Ribbon Plate */}
            <motion.div
              initial={{ opacity: 0, y: -14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.22 }}
              className={`mb-2 px-3.5 py-1.5 rounded-lg border-2 shadow-xl flex items-center gap-2 whitespace-nowrap ${
                isTrapTrigger || isFaceDownSet
                  ? "bg-[#3B0764]/95 border-fuchsia-300 text-fuchsia-50"
                  : "bg-[#241E1A]/95 border-[#DFB356] text-amber-50"
              }`}
            >
              {actorPlayer && <WizardAvatar avatar={actorPlayer.avatar} size="sm" />}
              <span className="font-display font-extrabold text-xs tracking-wider uppercase">
                {isTrapTrigger
                  ? `TRAP ACTIVATED BY ${ev.actorName}!`
                  : isFaceDownSet
                  ? `${ev.actorName} SET A TRAP!`
                  : `${ev.actorName} ACTIVATED`}
              </span>
            </motion.div>

            {/* THE FULL COLLECTIBLE CARD */}
            <div
              className="rounded-[15px]"
              style={{
                boxShadow: `0 22px 55px rgba(15, 10, 6, 0.65), 0 0 36px ${glowColor}`,
              }}
            >
              {flightCardDef ? (
                <MagicCard card={flightCardDef} size="full" flightSec={flightSec} />
              ) : (
                <FaceDownDuelCard flightSec={flightSec} />
              )}
            </div>

            {/* Bottom Target / Outcome Ribbon */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.14, duration: 0.22 }}
              className={`mt-2 max-w-[300px] px-3 py-1.5 rounded-lg bg-[#241E1A]/92 border border-[#D8B464] text-center shadow-xl ${geo.narrow ? "hidden" : ""}`}
            >
              <div className="font-display font-bold text-[11px] text-amber-200 leading-tight">
                {flightCardDef?.targetScope === "GLOBAL_ALL"
                  ? "GLOBAL AOE — EVERYONE AFFECTED"
                  : flightCardDef?.targetScope === "ALL_ENEMIES"
                  ? "AOE — ALL OPPONENTS AFFECTED"
                  : targetNames.length > 0
                  ? `TARGET: ${targetNames.join(", ")}`
                  : ev.headline}
              </div>
              <div className="text-[10px] text-amber-50/90 mt-0.5 leading-snug line-clamp-2">
                {ev.detail}
              </div>
            </motion.div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

export function CardActivationBanner() {
  const activeBanner = useGameStore((s) => s.activeBannerEvent);
  const activeFlights = useGameStore((s) => s.activeFlights);
  const isDistraction = activeBanner?.type === "COMBO_DISTRACTION";

  return (
    <>
      {/* 1. FLYING CARD ACTIVATIONS (non-blocking overlay). Every spell shows the moment it fires and
          fast chains stack with each other. */}
      <div
        className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
        style={{ perspective: "1100px" }}
      >
        {activeFlights.map((f) => (
          <FlightCard key={f.event.id} flight={f} />
        ))}
      </div>

      {/* 2. SLIM TOP CALLOUT TOAST FOR COMBO DISTRACTIONS, SHIELDS & SPECIAL TILES */}
      <div className="pointer-events-none fixed top-14 left-1/2 -translate-x-1/2 z-40 w-[min(92vw,390px)] flex justify-center">
        <AnimatePresence mode="wait">
          {activeBanner && activeFlights.length === 0 && (
            <motion.div
              key={activeBanner.id}
              initial={{ opacity: 0, y: -18, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.94 }}
              transition={{ type: "spring", stiffness: 360, damping: 26 }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border-2 shadow-xl backdrop-blur-md ${
                isDistraction
                  ? "bg-gradient-to-r from-[#7C2D12]/95 to-[#B45309]/95 border-amber-300 text-white"
                  : "bg-[#231B15]/92 border-[#DFB356] text-amber-50"
              }`}
            >
              <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center text-amber-200 shrink-0">
                {activeBanner.type === "SHIELD_BLOCKED" ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : isDistraction ? (
                  <Zap className="w-4 h-4" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="font-display font-bold text-xs leading-tight line-clamp-2">
                  {activeBanner.headline}
                </div>
                <div className="text-[10.5px] opacity-85 truncate mt-0.5">
                  {activeBanner.detail}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
