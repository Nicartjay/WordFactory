import { lazy, Suspense, useRef, useState } from "react";
import {
  BookOpen,
  CircleHelp,
  Copy,
  Check,
  Grid2x2,
  Play,
  Shuffle,
  Sparkles,
  Swords,
  Users,
  Plus,
  Trash2,
  User,
  ArrowRight,
} from "lucide-react";
import { CARD_CATALOG, type BotDifficulty, type ChaosLevel, type Ruleset } from "@wordfactory/shared";
import { runGrimoire, warmGrimoire } from "../transition/grimoireTransition";
import { useGameStore } from "../../store/gameStore";
import { LobbyDemoBoard } from "./LobbyDemoBoard";
import { AvatarVideoShowcase } from "./AvatarVideoShowcase";
import { RoomChat } from "./RoomChat";
import { AVATAR_PRESETS, WizardAvatar, resolveAvatarPreset } from "./WizardAvatar";

// The spellbook and the help screen are big, so they load the first time they are opened.
const loadGrimoire = () => import("../cards/CardGrimoireModal");
const CardGrimoireModal = lazy(() => loadGrimoire().then((m) => ({ default: m.CardGrimoireModal })));
const HelpModal = lazy(() => import("./HelpModal").then((m) => ({ default: m.HelpModal })));

export function LobbyScreen({ initialJoinCode = "" }: { initialJoinCode?: string }) {
  const connected = useGameStore((s) => s.connected);
  const playerId = useGameStore((s) => s.playerId);
  const playerName = useGameStore((s) => s.playerName);
  const avatar = useGameStore((s) => s.avatar);
  const preferredRuleset = useGameStore((s) => s.preferredRuleset);
  const room = useGameStore((s) => s.room);
  const errorBanner = useGameStore((s) => s.errorBanner);

  const setProfile = useGameStore((s) => s.setProfile);
  const setPreferredRuleset = useGameStore((s) => s.setPreferredRuleset);
  const createRoom = useGameStore((s) => s.createRoom);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const updateConfig = useGameStore((s) => s.updateConfig);
  const addBot = useGameStore((s) => s.addBot);
  const removeBot = useGameStore((s) => s.removeBot);
  const startMatch = useGameStore((s) => s.startMatch);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const clearErrorBanner = useGameStore((s) => s.clearErrorBanner);

  const [joinCode, setJoinCode] = useState(initialJoinCode);
  // Arrived through an invite link (?room=CODE): the only sensible move is Join, so the other ways in are locked
  // until the join works, fails, or the player chooses to play on their own.
  const [inviteActive, setInviteActive] = useState(initialJoinCode.length === 4);
  const dismissInvite = () => {
    setInviteActive(false);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("room")) {
        url.searchParams.delete("room");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch {
      /* a locked-down browser may refuse history changes: the lock is already off */
    }
  };
  const [grimoireOpen, setGrimoireOpen] = useState(false);
  // Opening and closing the spellbook runs its own page storm (see transition/grimoireTransition.ts)
  const openGrimoire = () => runGrimoire("OPEN", () => setGrimoireOpen(true), warmGrimoire(loadGrimoire));
  const closeGrimoire = () => runGrimoire("CLOSE", () => setGrimoireOpen(false));
  const [helpOpen, setHelpOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatarPickSeq, setAvatarPickSeq] = useState(0);
  const avatarButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const pickAvatar = (nextAvatarId: string) => {
    setProfile(playerName, nextAvatarId);
    setAvatarPickSeq((n) => n + 1);
  };

  const me = room?.players.find((p) => p.id === playerId);
  const isHost = Boolean(me?.isHost);

  const copyInvite = () => {
    if (!room) return;
    const url = `${window.location.origin}/?room=${room.code}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  // ==================== INSIDE MULTIPLAYER ROOM LOBBY ====================
  if (room && room.phase === "LOBBY") {
    const isClassicRoom = room.config.ruleset === "CLASSIC";
    return (
      <div className="w-full h-full arcane-table-bg overflow-y-auto px-3 py-4 sm:py-6 flex flex-col items-center justify-center">
        {/* Walnut-framed tabletop room board */}
        <div className="relative w-full max-w-4xl bg-[#3A281E] p-1.5 rounded-2xl shadow-2xl border-b-[5px] border-[#221610]">
          <div className="bg-[#FAF5EB] rounded-xl border border-[#C99B42]/70 p-4 sm:p-5">
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E3D6C0]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[#8E6A32]">
                    Factory Room
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wider ${
                      isClassicRoom
                        ? "bg-[#241E1A] text-[#F4E9D2]"
                        : "bg-[#B87D1E] text-white"
                    }`}
                  >
                    {isClassicRoom ? (
                      <>
                        <Grid2x2 className="w-2.5 h-2.5" /> Classic
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-2.5 h-2.5" /> Magic
                      </>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className="font-mono-num font-extrabold text-3xl tracking-[0.18em] text-[#241E1A]">
                    {room.code}
                  </span>
                  <button
                    type="button"
                    onClick={copyInvite}
                    className="px-2.5 py-1.5 rounded-lg bg-[#EDE3D0] hover:bg-[#E2D4BC] border-b-2 border-[#CFC0A5] text-xs font-bold text-[#3B2E24] flex items-center gap-1 active:translate-y-[1px]"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Invite
                      </>
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={leaveRoom}
                className="px-3 py-1.5 rounded-lg bg-[#EFE6D6] hover:bg-rose-100 hover:text-rose-800 border-b-2 border-[#D4C6AE] text-xs font-bold text-[#4F4236]"
              >
                Leave
              </button>
            </div>

            {/* Two-column desktop layout: Duelists & Rules on left, Room Chat spanning right */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[minmax(0,1fr)_350px] gap-4">
              {/* Players & Rules */}
              <div className="min-w-0 flex flex-col">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 className="font-display font-bold text-xs uppercase tracking-wider text-[#3A2D23]">
                      Duelists ({room.players.length}/8)
                    </h3>
                    {isHost && room.players.length < 8 && (
                      <div className="flex items-center gap-1">
                        {(["APPRENTICE", "ARCHMAGE", "CHAOS"] as BotDifficulty[]).map(
                          (diff) => (
                            <button
                              key={diff}
                              type="button"
                              onClick={() => addBot(diff)}
                              className="px-2 py-1 rounded-md bg-[#EDE4D3] hover:bg-[#E0D3BC] border border-[#D4C4A8] text-[10px] font-bold text-[#3D3127] flex items-center gap-0.5"
                            >
                              <Plus className="w-3 h-3" /> {diff[0] + diff.slice(1).toLowerCase()}
                            </button>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {room.players.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-[#F1E9DA] border border-[#DFD1B8]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <WizardAvatar avatar={p.avatar} size="md" />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#241E1A] truncate flex items-center gap-1.5">
                              <span>{p.name}</span>
                              {p.isHost && (
                                <span className="text-[8.5px] bg-[#241E1A] text-amber-200 px-1.5 py-0.5 rounded-sm font-bold">
                                  HOST
                                </span>
                              )}
                            </div>
                            <div
                              className={`text-[10px] ${
                                !p.isBot && p.id !== playerId && p.viewingResults
                                  ? "font-semibold text-[#A16812]"
                                  : "text-[#7A6B5A]"
                              }`}
                            >
                              {p.isBot
                                ? `AI • ${p.botDifficulty}`
                                : p.id === playerId
                                ? "You"
                                : p.viewingResults
                                ? "Viewing results"
                                : "Connected"}
                            </div>
                          </div>
                        </div>

                        {isHost && p.isBot && (
                          <button
                            type="button"
                            onClick={() => removeBot(p.id)}
                            className="p-1.5 rounded-md text-[#8D7D6C] hover:bg-rose-100 hover:text-rose-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Rules */}
                <div className="mt-4 pt-3.5 border-t border-[#E3D6C0] space-y-3">
                  <div>
                    <label className="block text-[9.5px] font-extrabold uppercase tracking-wider text-[#7B6D5D] mb-1">
                      Game Mode
                    </label>
                    <div className="grid grid-cols-1 gap-1.5 min-[420px]:grid-cols-2">
                      {(
                        [
                          {
                            id: "MAGIC" as Ruleset,
                            label: "Magic",
                            hint: "Spells & special cubes",
                            icon: Sparkles,
                          },
                          {
                            id: "BOARD_CHAOS" as Ruleset,
                            label: "Board Chaos",
                            hint: "Spells that only warp the board",
                            icon: Shuffle,
                          },
                          {
                            id: "CLASSIC" as Ruleset,
                            label: "Classic",
                            hint: "No spells, normal game",
                            icon: Grid2x2,
                          },
                        ] as const
                      ).map((opt) => {
                        const active = room.config.ruleset === opt.id;
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!isHost}
                            onClick={() => updateConfig({ ruleset: opt.id })}
                            className={`flex items-center gap-2 rounded-lg px-2.5 py-2 text-left border transition-colors ${
                              active
                                ? opt.id === "MAGIC"
                                  ? "bg-[#B87D1E] text-white border-[#8E5F12]"
                                  : opt.id === "BOARD_CHAOS"
                                  ? "bg-[#6E3B86] text-white border-[#4F2A63]"
                                  : "bg-[#241E1A] text-amber-100 border-[#241E1A]"
                                : "bg-[#F2EAD9] text-[#4C4034] border-[#DACCB3] hover:bg-[#EAE0CB]"
                            } disabled:opacity-90`}
                          >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="min-w-0">
                              <span className="block font-display text-xs font-extrabold leading-tight">
                                {opt.label}
                              </span>
                              <span
                                className={`block text-[10px] leading-tight truncate ${
                                  active ? "opacity-90" : "text-[#7A6B5A]"
                                }`}
                              >
                                {opt.hint}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className={`grid gap-2 ${
                      isClassicRoom ? "grid-cols-2" : "grid-cols-3"
                    }`}
                  >
                    <div>
                      <label className="block text-[9.5px] font-extrabold uppercase tracking-wider text-[#7B6D5D] mb-1">
                        Round
                      </label>
                      <div className="flex gap-1">
                        {([90, 120, 180] as const).map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            disabled={!isHost}
                            onClick={() => updateConfig({ durationSeconds: sec })}
                            className={`flex-1 py-1.5 rounded-md text-xs font-bold border ${
                              room.config.durationSeconds === sec
                                ? "bg-[#241E1A] text-amber-200 border-[#241E1A]"
                                : "bg-[#F2EAD9] text-[#4C4034] border-[#DACCB3]"
                            }`}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[9.5px] font-extrabold uppercase tracking-wider text-[#7B6D5D] mb-1">
                        Letters
                      </label>
                      <div className="flex gap-1">
                        {([3, 4] as const).map((len) => (
                          <button
                            key={len}
                            type="button"
                            disabled={!isHost}
                            onClick={() => updateConfig({ minWordLength: len })}
                            className={`flex-1 py-1.5 rounded-md text-xs font-bold border ${
                              room.config.minWordLength === len
                                ? "bg-[#241E1A] text-amber-200 border-[#241E1A]"
                                : "bg-[#F2EAD9] text-[#4C4034] border-[#DACCB3]"
                            }`}
                          >
                            {len}+
                          </button>
                        ))}
                      </div>
                    </div>

                    {!isClassicRoom && (
                      <div>
                        <label className="block text-[9.5px] font-extrabold uppercase tracking-wider text-[#7B6D5D] mb-1">
                          Chaos
                        </label>
                        <div className="flex gap-1">
                          {(
                            [
                              { id: "CLASSIC" as ChaosLevel, label: "Low" },
                              { id: "ARCANE" as ChaosLevel, label: "Arc" },
                              { id: "MAYHEM" as ChaosLevel, label: "May" },
                            ] as const
                          ).map((lvl) => (
                            <button
                              key={lvl.id}
                              type="button"
                              disabled={!isHost}
                              onClick={() => updateConfig({ chaosLevel: lvl.id })}
                              className={`flex-1 py-1.5 rounded-md text-[10px] font-bold border ${
                                room.config.chaosLevel === lvl.id
                                  ? "bg-[#B87D1E] text-white border-[#8E5F12]"
                                  : "bg-[#F2EAD9] text-[#4C4034] border-[#DACCB3]"
                              }`}
                            >
                              {lvl.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Room Chat (spans full height on desktop; sits cleanly above Start on mobile) */}
              <div className="md:row-span-2 flex flex-col">
                <RoomChat />
              </div>

              {/* Footer actions */}
              <div className="flex flex-col sm:flex-row gap-2 md:self-end">
                {!isClassicRoom && (
                  <button
                    type="button"
                    onClick={openGrimoire}
                    onPointerEnter={() => void warmGrimoire(loadGrimoire)}
                    className="sm:w-36 py-2.5 px-3 rounded-lg bg-[#EDE3D0] hover:bg-[#E2D5BE] border-b-[3px] border-[#CEBE9F] text-[#2B221B] font-display font-bold text-xs flex items-center justify-center gap-1.5 active:translate-y-[1px]"
                  >
                    <BookOpen className="w-4 h-4 text-[#8C611B]" /> {CARD_CATALOG.length} Cards
                  </button>
                )}

                {isHost ? (
                  <button
                    type="button"
                    onClick={startMatch}
                    className="flex-1 py-2.5 px-5 rounded-lg bg-[#C4841D] hover:bg-[#B77917] border-b-[4px] border-[#7E520D] text-[#FFFDF8] font-display font-extrabold text-sm tracking-wider shadow-md active:translate-y-[2px] active:border-b-[2px] transition-all flex items-center justify-center gap-2"
                  >
                    <Play className="w-4 h-4 fill-current" /> START FACTORY
                  </button>
                ) : (
                  <div className="flex-1 py-2.5 px-4 rounded-lg bg-[#EFE7D7] text-[#6E6153] font-bold text-xs text-center border border-[#DDD0B8]">
                    Waiting for host...
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {grimoireOpen && (
          <Suspense fallback={null}>
            <CardGrimoireModal open onClose={closeGrimoire} />
          </Suspense>
        )}
      </div>
    );
  }

  // ==================== TITLE SCREEN ====================
  const isClassic = preferredRuleset === "CLASSIC";
  const startSolo = async (mode: "SOLO_BOTS" | "SOLO_ARCADE") => {
    setBusy(true);
    await createRoom(
      mode === "SOLO_BOTS"
        ? {
            mode,
            botCount: 2,
            botDifficulty: "ARCHMAGE",
            config: { ruleset: preferredRuleset },
            autoStart: true,
          }
        : { mode, config: { ruleset: preferredRuleset }, autoStart: true }
    );
    setBusy(false);
  };

  return (
    <div
      className="relative h-full w-full overflow-y-auto bg-[#1a110b] bg-cover bg-center text-[#f4e9d2]"
      style={{
        backgroundImage:
          "linear-gradient(180deg, rgba(20,12,7,0.72) 0%, rgba(20,12,7,0.55) 45%, rgba(20,12,7,0.82) 100%), url(/lobby-table.webp)",
      }}
    >
      <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col justify-center gap-7 px-5 py-8 sm:px-8 lg:flex-row lg:items-center lg:gap-14">
        {/* Left: what the game is, in plain words, with a live demo of it */}
        <section className="flex flex-1 flex-col items-center gap-5 lg:items-start">
          <img
            src="/logo.webp"
            alt="Arcane Word Factory"
            draggable={false}
            className="h-auto w-[min(84vw,400px)] select-none drop-shadow-[0_8px_18px_rgba(0,0,0,0.55)]"
          />
          <p className="max-w-[34ch] text-center text-[15px] leading-relaxed text-[#e9dcc0] lg:text-left">
            {isClassic
              ? "Swipe through a tray of 25 classic letter cubes to spell words. Pure word-forging speed and streaks — no spells, no curses."
              : "Swipe through a tray of 25 cubes to spell words. Every word you forge draws a spell card, and you can cast it on whoever is winning."}
          </p>
          <LobbyDemoBoard />
        </section>

        {/* Right: the controls */}
        <section className="w-full max-w-[420px] self-center">
          <div className="rounded-xl bg-[#f6eedd] p-4 text-[#241e1a] shadow-[0_22px_44px_rgba(0,0,0,0.5)] ring-1 ring-[#c9a25a]/60 sm:p-5">
            <AvatarVideoShowcase
              avatar={avatar}
              pickSeq={avatarPickSeq}
              onReplay={() => setAvatarPickSeq((n) => n + 1)}
            />

            <div className="grid grid-cols-8 gap-1 pb-3" role="radiogroup" aria-label="Choose your wizard">
              {AVATAR_PRESETS.map((av, idx) => {
                const selected = avatar === av.id;
                return (
                  <button
                    key={av.id}
                    ref={(el) => {
                      avatarButtonRefs.current[idx] = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={av.label}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => pickAvatar(av.id)}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                        e.preventDefault();
                        const nextIdx = (idx + 1) % AVATAR_PRESETS.length;
                        pickAvatar(AVATAR_PRESETS[nextIdx].id);
                        avatarButtonRefs.current[nextIdx]?.focus();
                      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                        e.preventDefault();
                        const prevIdx =
                          (idx - 1 + AVATAR_PRESETS.length) % AVATAR_PRESETS.length;
                        pickAvatar(AVATAR_PRESETS[prevIdx].id);
                        avatarButtonRefs.current[prevIdx]?.focus();
                      }
                    }}
                    title={av.label}
                    className={`flex items-center justify-center rounded-lg p-0.5 transition-all ${
                      selected
                        ? "bg-[#ecd9ad] ring-2 ring-[#b87d1e] shadow-xs"
                        : "opacity-75 hover:bg-[#ece2cd] hover:opacity-100"
                    }`}
                  >
                    <WizardAvatar avatar={av.id} size="md" />
                  </button>
                );
              })}
            </div>

            <div className="mb-3 border-y border-[#ded0b4] py-2.5">
              <label
                htmlFor="duelist-name"
                className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7b6a55]"
              >
                Your name
                <span className="inline-flex items-center gap-1 normal-case tracking-normal">
                  <span
                    className={`h-1.5 w-1.5 rounded-[1px] ${
                      connected ? "bg-emerald-600" : "bg-amber-500 animate-pulse"
                    }`}
                  />
                  {connected ? "Connected" : "Connecting"}
                </span>
              </label>
              <input
                id="duelist-name"
                type="text"
                value={playerName}
                onChange={(e) => setProfile(e.target.value, avatar)}
                maxLength={18}
                autoComplete="nickname"
                placeholder={`Enter your name (default: ${resolveAvatarPreset(avatar).label})`}
                className="w-full rounded-lg border border-[#d4c4a8] bg-[#fffaf0] px-3 py-2 font-display text-[15px] font-bold text-[#241e1a] shadow-inner placeholder:font-sans placeholder:text-[12.5px] placeholder:font-medium placeholder:text-[#85755f] focus:border-[#b87d1e] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#b87d1e]/20"
              />
            </div>

            {/* Game Mode: Magic, Board Chaos or Classic */}
            <div className="mb-3">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7b6a55]">
                Game mode
              </span>
              <div
                role="radiogroup"
                aria-label="Game mode"
                className="grid grid-cols-1 gap-1.5 rounded-lg border border-[#d4c4a8] bg-[#ece2cd] p-1 min-[420px]:grid-cols-3"
              >
                {(
                  [
                    {
                      id: "MAGIC" as Ruleset,
                      label: "Magic",
                      hint: "Spells & special cubes",
                      icon: Sparkles,
                    },
                    {
                      id: "BOARD_CHAOS" as Ruleset,
                      label: "Board Chaos",
                      hint: "Spells only warp the board",
                      icon: Shuffle,
                    },
                    {
                      id: "CLASSIC" as Ruleset,
                      label: "Classic",
                      hint: "No spells, normal game",
                      icon: Grid2x2,
                    },
                  ] as const
                ).map((opt) => {
                  const selected = preferredRuleset === opt.id;
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setPreferredRuleset(opt.id)}
                      disabled={inviteActive}
                      className={`flex items-center gap-2 rounded-md px-2.5 py-2 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                        selected
                          ? opt.id === "MAGIC"
                            ? "bg-[#b87d1e] text-[#fffdf8] shadow-xs"
                            : opt.id === "BOARD_CHAOS"
                            ? "bg-[#6e3b86] text-[#fffdf8] shadow-xs"
                            : "bg-[#241e1a] text-[#f7e6be] shadow-xs"
                          : "text-[#4a3d30] hover:bg-[#e3d7be]"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block font-display text-xs font-extrabold leading-tight">
                          {opt.label}
                        </span>
                        <span
                          className={`block text-[10px] leading-tight truncate ${
                            selected ? "opacity-90" : "text-[#7a6a57]"
                          }`}
                        >
                          {opt.hint}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {inviteActive && (
              <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-[#c9a25a] bg-[#fff3d6] px-3 py-2 text-xs text-[#5b4217]">
                <span>
                  You were invited to room{" "}
                  <strong className="font-mono-num tracking-[0.16em]">{initialJoinCode}</strong>. Press Join to
                  step inside.
                </span>
                <button type="button" onClick={dismissInvite} className="shrink-0 font-bold underline">
                  Play on my own
                </button>
              </div>
            )}

            {errorBanner && (
              <div
                role="alert"
                className="mb-3 flex items-center justify-between rounded-lg border border-rose-300 bg-rose-100 px-3 py-2 text-xs font-bold text-rose-900"
              >
                <span>{errorBanner}</span>
                <button type="button" onClick={clearErrorBanner} className="ml-2 underline">
                  Close
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={!connected || busy || inviteActive}
                onClick={() => startSolo("SOLO_BOTS")}
                className="flex w-full items-center justify-between rounded-lg border-b-[4px] border-[#7e520d] bg-[#c4841d] px-4 py-3 text-left text-[#fffdf8] transition-all hover:bg-[#b87a18] active:translate-y-[2px] active:border-b-[2px] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex items-center gap-2.5">
                  <Swords className="h-4 w-4 shrink-0" />
                  <span>
                    <span className="block font-display text-sm font-extrabold tracking-wide">
                      Duel two AI wizards
                    </span>
                    <span className="block text-[11px] font-medium text-amber-50/90">
                      {isClassic
                        ? "2 minutes, pure word battle"
                        : "2 minutes, they cast spells back"}
                    </span>
                  </span>
                </span>
                <Play className="h-4 w-4 shrink-0 fill-current" />
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!connected || busy || inviteActive}
                  onClick={() => startSolo("SOLO_ARCADE")}
                  className="rounded-lg border-b-[4px] border-[#0c3f30] bg-[#186b52] px-3 py-2.5 text-left text-[#f5fdf9] transition-all hover:bg-[#145c46] active:translate-y-[2px] active:border-b-[2px] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 font-display text-[13px] font-bold">
                    <User className="h-3.5 w-3.5" /> Practice
                  </span>
                  <span className="mt-0.5 block text-[10.5px] font-medium text-emerald-50/85">
                    {isClassic ? "Classic tray, no spells" : "Just you and the clock"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!connected || busy || inviteActive}
                  onClick={async () => {
                    setBusy(true);
                    await createRoom({
                      mode: "MULTIPLAYER",
                      config: { ruleset: preferredRuleset },
                      autoStart: false,
                    });
                    setBusy(false);
                  }}
                  className="rounded-lg border-b-[4px] border-[#130d0a] bg-[#2b2019] px-3 py-2.5 text-left text-[#f7e6be] transition-all hover:bg-[#3a2c23] active:translate-y-[2px] active:border-b-[2px] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 font-display text-[13px] font-bold">
                    <Users className="h-3.5 w-3.5 text-[#dfb256]" /> Host a room
                  </span>
                  <span className="mt-0.5 block text-[10.5px] font-medium text-[#e6d3a6]/85">
                    {isClassic ? "Classic room, up to 7 friends" : "Invite up to 7 friends"}
                  </span>
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (joinCode.length < 4 || !connected || busy) return;
                  setBusy(true);
                  await joinRoom(joinCode);
                  setBusy(false);
                  // Worked or not, the invite has done its job: a stale or full room must never leave the player stuck
                  dismissInvite();
                }}
                className="flex gap-1.5 rounded-lg border border-[#d4c4a8] bg-[#ece2cd] p-1"
              >
                <label htmlFor="room-code" className="sr-only">
                  Room code
                </label>
                <input
                  id="room-code"
                  type="text"
                  value={joinCode}
                  autoCapitalize="characters"
                  autoComplete="off"
                  onChange={(e) =>
                    setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4))
                  }
                  placeholder="Friend's room code"
                  className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 font-mono-num text-sm font-extrabold uppercase tracking-[0.2em] text-[#241e1a] placeholder:font-sans placeholder:text-[12px] placeholder:font-semibold placeholder:normal-case placeholder:tracking-normal placeholder:text-[#85755f] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={joinCode.length < 4 || !connected || busy}
                  className={`flex items-center gap-1 rounded-md border-b-2 border-[#1e140e] bg-[#3b2a20] px-3.5 py-1.5 font-display text-xs font-bold text-amber-100 transition-colors hover:bg-[#4d382b] active:translate-y-[1px] disabled:opacity-40 ${
                    inviteActive && joinCode.length === 4 && connected && !busy ? "animate-invite-pulse" : ""
                  }`}
                >
                  Join <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#ded0b4] pt-3">
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[#ece2cd] px-3 py-2 text-[12.5px] font-semibold text-[#3d3228] transition-colors hover:bg-[#e2d5ba]"
              >
                <CircleHelp className="h-4 w-4 text-[#9c6c1e]" />
                How to play
              </button>
              <button
                type="button"
                onClick={openGrimoire}
                onPointerEnter={() => void warmGrimoire(loadGrimoire)}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-[#ece2cd] px-3 py-2 text-[12.5px] font-semibold text-[#3d3228] transition-colors hover:bg-[#e2d5ba]"
              >
                <BookOpen className="h-4 w-4 text-[#9c6c1e]" />
                All {CARD_CATALOG.length} cards
              </button>
            </div>
          </div>
        </section>
      </div>

      {grimoireOpen && (
        <Suspense fallback={null}>
          <CardGrimoireModal open onClose={closeGrimoire} />
        </Suspense>
      )}
      {helpOpen && (
        <Suspense fallback={null}>
          <HelpModal open onClose={() => setHelpOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
