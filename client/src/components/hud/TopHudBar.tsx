import { lazy, Suspense, useEffect, useState } from "react";
import { Volume2, VolumeX, LogOut, Flame, Shield, Music, Music2, CircleHelp } from "lucide-react";
import { useGameStore } from "../../store/gameStore";
import { WizardAvatar } from "./WizardAvatar";
const HelpModal = lazy(() => import("./HelpModal").then((m) => ({ default: m.HelpModal })));

interface TopHudBarProps {
  compact: boolean;
}

export function TopHudBar({ compact }: TopHudBarProps) {
  const room = useGameStore((s) => s.room);
  const playerId = useGameStore((s) => s.playerId);
  const selectedTargetId = useGameStore((s) => s.selectedTargetId);
  const setSelectedTargetId = useGameStore((s) => s.setSelectedTargetId);
  const muted = useGameStore((s) => s.muted);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const bgmOn = useGameStore((s) => s.bgmOn);
  const toggleBgm = useGameStore((s) => s.toggleBgm);
  const leaveRoom = useGameStore((s) => s.leaveRoom);

  const [helpOpen, setHelpOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  if (!room) return null;

  const isClassic = room.config.ruleset === "CLASSIC";
  const me = room.players.find((p) => p.id === playerId);
  const opponents = room.players
    .filter((p) => p.id !== playerId)
    .sort((a, b) => b.score - a.score);

  // Smooth local countdown synced from server remainingMs + serverNow
  const elapsedSinceSync = Math.max(0, now - room.serverNow);
  const liveRemainingMs =
    room.phase === "PLAYING"
      ? Math.max(0, room.remainingMs - elapsedSinceSync)
      : room.remainingMs;
  const totalSec = Math.ceil(liveRemainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const isUrgent = room.phase === "PLAYING" && totalSec <= 15;

  const liveEffects = (me?.activeEffects ?? []).filter(
    (e) => e.expiresAt > now && e.type !== "GRACE_SHIELD"
  );

  const keepFocus = (e: React.PointerEvent) => e.preventDefault();

  return (
    <>
    <div className="shrink-0 w-full z-20 bg-[#241a12]/94 backdrop-blur-md border-b border-[#c9a25a]/45 shadow-[0_6px_18px_rgba(0,0,0,0.35)]">
      <div
        className={`max-w-3xl mx-auto px-2 flex items-center justify-between gap-1.5 ${
          compact ? "h-[38px]" : "h-[48px]"
        }`}
      >
        {/* Left: Timer + My Score + Combo */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            className={`font-mono-num font-extrabold rounded-lg px-2 py-1 text-xs sm:text-sm tabular-nums border ${
              isUrgent
                ? "bg-[#C2394A] text-white border-[#7f1d1d] animate-pulse"
                : "bg-[#120b06] text-amber-200 border-[#c9a25a]/50"
            }`}
          >
            {mins}:{secs.toString().padStart(2, "0")}
          </div>

          <div className="flex items-center gap-1 bg-[#f6eedd] border border-[#d9c7a3] rounded-lg px-2 py-1">
            <span className="text-[10px] font-bold text-[#7b6a55] hidden xs:inline">
              PTS
            </span>
            <span className="font-mono-num font-extrabold text-xs sm:text-sm text-[#241E1A] tabular-nums">
              {me?.score ?? 0}
            </span>
          </div>

          {!isClassic && me?.hasArmedTrap && (
            <div
              className="flex items-center gap-1 rounded-lg border border-fuchsia-300/70 bg-[#3b0764] px-1.5 py-0.5 text-[10px] font-extrabold text-fuchsia-100"
              title="Your face-down trap is set. It springs on its own when a rival aims a curse at you."
            >
              <span className="h-2.5 w-2 rounded-[1px] border border-fuchsia-200 bg-fuchsia-500" aria-hidden="true" />
              Trap set
            </div>
          )}

          {room.config.ruleset === "BOARD_CHAOS" && (
            <span className="hidden sm:inline-flex items-center rounded-md border border-[#b98ad0]/50 bg-[#2a1233]/80 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-[#e6cdf2]">
              Board Chaos
            </span>
          )}

          {isClassic && (
            <span className="hidden sm:inline-flex items-center rounded-md border border-[#c9a25a]/40 bg-[#120b06]/80 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider text-[#e6d3a6]">
              Classic
            </span>
          )}

          {(me?.combo ?? 0) >= 2 && (
            <div className="flex items-center gap-0.5 bg-[#c4841d] border-b-2 border-[#7e520d] text-[#fffdf8] rounded-lg px-1.5 py-0.5 text-[11px] font-extrabold">
              <Flame className="w-3 h-3" />
              <span>x{me?.combo}</span>
            </div>
          )}
        </div>

        {/* Center: Compact Opponent Pills */}
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar px-1">
          {opponents.map((opp) => {
            if (isClassic) {
              return (
                <div
                  key={opp.id}
                  className="flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-lg text-[10.5px] sm:text-[11px] font-bold shrink-0 border bg-[#f6eedd] border-[#d9c7a3] text-[#3d3228]"
                >
                  <WizardAvatar avatar={opp.avatar} size="xs" />
                  <span className="hidden sm:inline max-w-[60px] truncate">
                    {opp.name}
                  </span>
                  <span className="font-mono-num font-extrabold">{opp.score}</span>
                </div>
              );
            }
            const isTarget = selectedTargetId === opp.id;
            return (
              <button
                key={opp.id}
                type="button"
                onPointerDown={keepFocus}
                onClick={() => setSelectedTargetId(opp.id)}
                className={`flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-lg text-[10.5px] sm:text-[11px] font-bold shrink-0 border transition-all ${
                  isTarget
                    ? "bg-[#fbe3e3] border-[#dc2626] text-[#991b1b] ring-1 ring-[#dc2626]/50"
                    : "bg-[#f6eedd] border-[#d9c7a3] text-[#3d3228] hover:bg-[#efe3c8]"
                }`}
                title={`Tap to target ${opp.name} with Curses`}
              >
                <WizardAvatar avatar={opp.avatar} size="xs" />
                <span className="hidden sm:inline max-w-[60px] truncate">
                  {opp.name}
                </span>
                <span className="font-mono-num font-extrabold">{opp.score}</span>
                {opp.hasShield && (
                  <Shield className="w-2.5 h-2.5 text-cyan-600 shrink-0" />
                )}
                {opp.hasArmedTrap && (
                  <span
                    className="w-2 h-2 rotate-45 rounded-[1px] bg-fuchsia-600 border border-fuchsia-200 shrink-0"
                    title="Face-Down Trap Armed"
                  />
                )}
              </button>
            );
          })}
          {opponents.length === 0 && (
            <span className="text-[11px] font-semibold text-[#d9c7a3] truncate mx-auto">
              {isClassic ? "Classic Practice" : "Solo Arcane Run"} • {me?.stats.wordsFound ?? 0} words
            </span>
          )}
        </div>

        {/* Right: Audio + Leave */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={() => setHelpOpen(true)}
            className="p-1.5 rounded-lg bg-[#f6eedd] hover:bg-[#efe3c8] text-[#3d3228]"
            aria-label="How to play"
            title="How to play"
          >
            <CircleHelp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={toggleBgm}
            className={`p-1.5 rounded-lg hover:bg-[#efe3c8] ${
              bgmOn && !muted ? "bg-[#f6eedd] text-[#3d3228]" : "bg-[#3a2c23] text-[#a89678]"
            }`}
            aria-label={bgmOn ? "Turn music off" : "Turn music on"}
            aria-pressed={bgmOn}
            title={bgmOn ? "Music on" : "Music off"}
          >
            {bgmOn ? <Music2 className="w-3.5 h-3.5" /> : <Music className="w-3.5 h-3.5 opacity-60" />}
          </button>
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={toggleMute}
            className="p-1.5 rounded-lg bg-[#f6eedd] hover:bg-[#efe3c8] text-[#3d3228]"
            aria-label={muted ? "Unmute sound" : "Mute sound"}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onPointerDown={keepFocus}
            onClick={leaveRoom}
            className="p-1.5 rounded-lg bg-[#f6eedd] hover:bg-[#fbe3e3] hover:text-[#b91c1c] text-[#3d3228]"
            aria-label="Leave match"
            title="Leave Match"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Ultra-slim live Buff / Debuff ticker strip (only shown when active!) */}
      {liveEffects.length > 0 && (
        <div className="max-w-3xl mx-auto px-2 pb-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {liveEffects.map((eff) => {
            const sec = Math.max(1, Math.ceil((eff.expiresAt - now) / 1000));
            return (
              <span
                key={eff.id}
                className={`px-1.5 py-[1px] rounded-md text-[9.5px] font-extrabold shrink-0 border ${
                  eff.isDebuff
                    ? "bg-rose-100 text-rose-800 border-rose-300"
                    : "bg-emerald-100 text-emerald-800 border-emerald-300"
                }`}
              >
                {eff.label} {sec}s
              </span>
            );
          })}
        </div>
      )}
    </div>
    {helpOpen && (
      <Suspense fallback={null}>
        <HelpModal open onClose={() => setHelpOpen(false)} />
      </Suspense>
    )}
    </>
  );
}
