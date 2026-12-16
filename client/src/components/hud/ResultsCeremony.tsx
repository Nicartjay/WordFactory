import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  MessageSquare,
  RotateCcw,
  Home,
  Trophy,
  Sparkles,
  BookOpen,
  Crown,
  Flame,
  ScrollText,
  Zap,
  Gauge,
  Shield,
} from "lucide-react";
import { useGameStore } from "../../store/gameStore";
import { soundEngine } from "../../audio/soundEngine";
import { WinnerVictoryBanner, WinnerVictoryIntro } from "./WinnerVictoryVideo";
import { WizardAvatar } from "./WizardAvatar";

function AwardIcon({ name }: { name: string }) {
  const cls = "w-5 h-5 text-amber-800";
  switch (name) {
    case "crown":
      return <Crown className={cls} />;
    case "sparkles":
      return <Sparkles className={cls} />;
    case "flame":
      return <Flame className={cls} />;
    case "scroll":
      return <ScrollText className={cls} />;
    case "zap":
      return <Zap className={cls} />;
    case "gauge":
      return <Gauge className={cls} />;
    case "shield":
      return <Shield className={cls} />;
    default:
      return <Trophy className={cls} />;
  }
}

export function ResultsCeremony() {
  const results = useGameStore((s) => s.results);
  const playerId = useGameStore((s) => s.playerId);
  const room = useGameStore((s) => s.room);
  const unreadChatCount = useGameStore((s) => s.unreadChatCount);
  const rematch = useGameStore((s) => s.rematch);
  const returnToRoom = useGameStore((s) => s.returnToRoom);
  const leaveRoom = useGameStore((s) => s.leaveRoom);

  const [tab, setTab] = useState<"AWARDS" | "WORDS" | "MISSED">("AWARDS");
  const [showVictoryIntro, setShowVictoryIntro] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  });

  // If reduced motion skipped the video intro, play the classic synth fanfare instead
  useEffect(() => {
    if (!results) return;
    if (!showVictoryIntro) {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduced) soundEngine.playVictoryFanfare();
    }
    // Only on initial mount of this results ceremony
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!results) return null;

  const winner = results.rankings[0];
  const me = room?.players.find((p) => p.id === playerId);
  const isHost = Boolean(me?.isHost);
  const isMultiplayerRoom = room?.config.mode === "MULTIPLAYER";
  const isClassic = room?.config.ruleset === "CLASSIC";
  const mySummary = results.rankings.find((r) => r.id === playerId);

  return (
    <>
      <AnimatePresence>
        {showVictoryIntro && winner && (
          <WinnerVictoryIntro
            avatar={winner.avatar}
            winnerName={winner.name}
            score={winner.score}
            isLocalWinner={winner.id === playerId}
            onFinish={() => setShowVictoryIntro(false)}
          />
        )}
      </AnimatePresence>

      {!showVictoryIntro && (
        <div className="fixed inset-0 z-40 bg-[#140c07]/80 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5">
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="awf-modal flex max-h-[92vh] w-full max-w-2xl flex-col"
          >
           <div className="awf-modal-in">
            {/* Golden Ceremony Header */}
            <div className="awf-wood px-5 py-3.5 border-b border-[#c9a25a]/50 text-amber-100 text-center">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-amber-300">
                <Trophy className="w-3.5 h-3.5" /> Final results{room ? ` • ${isClassic ? "Classic" : room.config.ruleset === "BOARD_CHAOS" ? "Board Chaos" : "Magic"}` : ""}
              </div>
              {winner && (
                <WinnerVictoryBanner
                  avatar={winner.avatar}
                  winnerName={winner.name}
                  onOpenFullscreen={() => setShowVictoryIntro(true)}
                />
              )}
              <h2 className="font-display font-extrabold text-xl sm:text-2xl mt-2 text-white">
                {winner?.name} Wins!
              </h2>
              <p className="text-xs text-amber-200/85 mt-0.5 font-mono-num">
                Top Score: {winner?.score.toLocaleString()} pts
              </p>
            </div>

        {/* Navigation Tabs */}
        <div className="awf-strip flex border-b border-[#ded0b4] px-3 pt-2 gap-1.5">
          {[
            { id: "AWARDS" as const, label: "Podium & Awards" },
            { id: "WORDS" as const, label: `Your Words (${mySummary?.words.length ?? 0})` },
            { id: "MISSED" as const, label: `Missed Gems (${results.missedWords.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 py-2 px-2 rounded-t-lg text-xs font-extrabold transition-colors ${
                tab === t.id
                  ? "bg-[#f6eedd] text-[#241e1a] border-t border-x border-[#c9a25a]/60"
                  : "text-[#7b6a55] hover:text-[#241e1a]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === "AWARDS" && (
            <>
              {/* Leaderboard Podium */}
              <div className="space-y-1.5">
                {results.rankings.map((p) => {
                  const isMe = p.id === playerId;
                  return (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between px-3.5 py-2.5 rounded-lg border ${
                        p.rank === 1
                          ? "bg-[#f7e7bd] border-[#c9a25a]"
                          : isMe
                          ? "bg-emerald-50/70 border-emerald-300"
                          : "bg-[#F7F2E8] border-[#E6DAC6]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center font-mono-num font-extrabold text-xs shrink-0 ${
                            p.rank === 1
                              ? "bg-amber-500 text-white"
                              : p.rank === 2
                              ? "bg-slate-400 text-white"
                              : p.rank === 3
                              ? "bg-amber-700 text-white"
                              : "bg-[#E2D6C1] text-[#5B4F42]"
                          }`}
                        >
                          #{p.rank}
                        </span>
                        <WizardAvatar avatar={p.avatar} size="md" />
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-[#241E1A] truncate">
                            {p.name} {isMe && <span className="text-emerald-700 text-xs">(You)</span>}
                          </div>
                          <div className="text-[10.5px] text-[#786A5B]">
                            {p.stats.wordsFound} words
                            {!isClassic && ` • ${p.stats.magicCast} spells`} • Best:{" "}
                            <span className="font-mono-num font-bold">
                              {p.stats.bestWord || "—"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="font-mono-num font-extrabold text-lg text-[#241E1A] shrink-0">
                        {p.score.toLocaleString()}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Superlative Trophies Grid */}
              <div>
                <h3 className="font-display font-bold text-xs uppercase tracking-widest text-[#8B6B38] mb-2 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" /> Match Superlative Awards
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {results.awards.map((award) => (
                    <div
                      key={award.id}
                      className={`p-3 rounded-lg border flex items-center gap-3 ${
                        award.tier === "MVP"
                          ? "bg-[#f7e7bd] border-[#c9a25a] sm:col-span-2"
                          : "bg-[#FAF5EB] border-[#E3D6C0]"
                      }`}
                    >
                      <div className="w-11 h-11 rounded-lg bg-amber-50 border border-[#DFC798] flex items-center justify-center shrink-0 shadow-xs">
                        <AwardIcon name={award.icon} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-display font-extrabold text-xs text-[#241E1A] uppercase tracking-wide">
                          {award.title}
                        </div>
                        <div className="text-xs font-bold text-amber-800 truncate flex items-center gap-1.5 mt-0.5">
                          <WizardAvatar avatar={award.avatar} size="xs" />
                          <span>{award.playerName} •</span>
                          <span className="font-mono-num">{award.statValue}</span>
                        </div>
                        <div className="text-[10.5px] text-[#756758] truncate">
                          {award.subtitle}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === "WORDS" && (
            <div className="space-y-2">
              {mySummary && mySummary.words.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {mySummary.words.map((w, idx) => (
                    <div
                      key={`${w.word}-${idx}`}
                      className="px-3 py-2 rounded-lg bg-[#F7F1E5] border border-[#E5D9C3] flex items-center justify-between"
                    >
                      <span className="font-mono-num font-extrabold text-xs text-[#241E1A]">
                        {w.word}
                      </span>
                      <span className="font-mono-num font-bold text-xs text-emerald-700">
                        +{w.points}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-8 text-xs text-[#7B6E5F]">
                  No words this round. Forge a few next match.
                </div>
              )}
            </div>
          )}

          {tab === "MISSED" && (
            <div>
              <p className="text-xs text-[#6E6357] mb-3 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-amber-700 shrink-0" />
                Highest-scoring words hidden on this 5x5 factory board that nobody forged:
              </p>
              <div className="grid grid-cols-2 gap-2">
                {results.missedWords.map((mw) => (
                  <div
                    key={mw.word}
                    className="px-3 py-2.5 rounded-lg bg-[#efe4cc] border border-[#d9c7a3] flex items-center justify-between"
                  >
                    <span className="font-mono-num font-extrabold text-sm text-[#241E1A]">
                      {mw.word}
                    </span>
                    <span className="font-mono-num font-bold text-xs px-2 py-0.5 rounded-md bg-amber-200/80 text-amber-900">
                      ~{mw.points} pts
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Actions */}
        <div className="awf-strip p-3.5 border-t border-[#ded0b4] flex gap-2">
          <button
            type="button"
            onClick={leaveRoom}
            className="px-4 py-3 rounded-lg bg-[#f6eedd] hover:bg-[#fff8e8] border-b-[3px] border-[#bfa97f] text-[#3d3228] font-bold text-xs flex items-center justify-center gap-1.5 active:translate-y-[2px] active:border-b-[1px] transition-all"
          >
            <Home className="w-4 h-4" /> Menu
          </button>

          {isMultiplayerRoom ? (
            <button
              type="button"
              onClick={returnToRoom}
              className="flex-1 py-3 px-5 rounded-lg bg-[#c4841d] hover:bg-[#b87a18] border-b-[4px] border-[#7e520d] text-[#fffdf8] font-display font-extrabold text-sm tracking-wider active:translate-y-[2px] active:border-b-[2px] transition-all flex items-center justify-center gap-2"
            >
              <ArrowLeft className="w-4 h-4" /> Back to room
              {unreadChatCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#241e1a] px-2 py-0.5 font-sans text-[11px] font-bold text-amber-200">
                  <MessageSquare className="w-3 h-3" /> {unreadChatCount}
                </span>
              )}
            </button>
          ) : isHost ? (
            <button
              type="button"
              onClick={rematch}
              className="flex-1 py-3 px-5 rounded-lg bg-[#c4841d] hover:bg-[#b87a18] border-b-[4px] border-[#7e520d] text-[#fffdf8] font-display font-extrabold text-sm tracking-wider active:translate-y-[2px] active:border-b-[2px] transition-all flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-4 h-4" /> Play rematch
            </button>
          ) : (
            <div className="flex-1 py-3 px-4 rounded-lg bg-[#EFE7D7] text-[#6E6051] font-bold text-xs text-center">
              Waiting for the host to start a rematch
            </div>
          )}
        </div>
       </div>
      </motion.div>
    </div>
      )}
    </>
  );
}
