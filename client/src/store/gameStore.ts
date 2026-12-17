import { create } from "zustand";
import { GameSocket, gameSocketUrl } from "../net/gameSocket";
import {
  CARD_MAP,
  findPrefixPath,
  type BattleEvent,
  type BotDifficulty,
  type GameMode,
  type MatchResults,
  type PlayerPrivateState,
  type RoomChatMessage,
  type RoomChatSendAck,
  type RoomConfig,
  type RoomPublicState,
  type Ruleset,
  type VfxType,
  type WordSubmitAck,
} from "@wordfactory/shared";
import { soundEngine } from "../audio/soundEngine";
import { wizardDisplayName } from "../components/hud/WizardAvatar";
import { loadArena } from "../components/scene/loadArena";
import { pageTransition, WALL_WORDS } from "../components/transition/pageTransition";

type ScreenKind = "title" | "lobby" | "arena";
const screenKind = (r: { phase: string } | null, hasResults = false): ScreenKind =>
  !r ? "title" : r.phase === "LOBBY" && !hasResults ? "lobby" : "arena";

/** Solo modes go title -> lobby -> countdown in one breath; the dice wall must not lift on the lobby in between. */
let autoStarting = false;
export const isAutoStarting = () => autoStarting;

/** Guard against double-tapping "Back to room" while transitioning from post-game results to the lobby. */
let returningToLobby = false;

/** While a dice wall is still falling, incoming room states wait behind it (so the screen never changes early). */
let queuedStates: RoomPublicState[] | null = null;

export interface FloatingFeedback {
  id: string;
  text: string;
  subtext?: string;
  tone: "gold" | "emerald" | "crimson" | "violet";
  createdAt: number;
}

export interface VfxBurst {
  id: string;
  vfxType: VfxType;
  /** The card that was cast, so a burst can paint art that matches the spell (not only its generic family). */
  cardId?: string;
  createdAt: number;
  /** Board tile indices the spell struck (empty/undefined = VFX picks tiles itself). */
  affectedTiles?: number[];
  /** True when the local player cast it (caster view); false when it hit the local player. */
  isOutgoing?: boolean;
  /** An attack: at least one target is not the caster. Self-buffs are never hostile, so they never flash or shake. */
  isHostile?: boolean;
}

interface GameStoreState {
  connected: boolean;
  playerId: string | null;
  playerName: string;
  avatar: string;
  preferredRuleset: Ruleset;
  room: RoomPublicState | null;
  privateState: PlayerPrivateState | null;
  results: MatchResults | null;
  chatMessages: RoomChatMessage[];
  unreadChatCount: number;
  errorBanner: string | null;

  // Live typing & 3D swipe input
  typedWord: string;
  swipePath: number[];
  activePath: number[];
  lastSubmitError: string | null;
  inputShakeSeq: number;

  // 3D tray orientation (player-controlled 90° spins)
  trayQuarterTurns: number;
  wordBurstSeq: number;

  // Card targeting & animations
  selectedTargetId: string | null;
  inspectingCardInstanceId: string | null;
  activeBannerEvent: BattleEvent | null;
  /**
   * Every card flight currently on screen. A flight starts the moment its event arrives, so fast chains
   * stack on top of each other instead of waiting in a queue; each one removes itself when it lands.
   */
  activeFlights: ActiveFlight[];
  eventLog: BattleEvent[];
  floatingFeedbacks: FloatingFeedback[];
  vfxBursts: VfxBurst[];
  muted: boolean;
  bgmOn: boolean;

  // Actions
  initSocket: () => void;
  setProfile: (name: string, avatar: string) => void;
  setPreferredRuleset: (ruleset: Ruleset) => void;
  toggleMute: () => void;
  toggleBgm: () => void;
  createRoom: (opts: {
    mode: GameMode;
    botCount?: number;
    botDifficulty?: BotDifficulty;
    config?: Partial<RoomConfig>;
    autoStart?: boolean;
  }) => Promise<boolean>;
  joinRoom: (roomCode: string) => Promise<boolean>;
  updateConfig: (patch: Partial<RoomConfig>) => void;
  addBot: (difficulty: BotDifficulty) => void;
  removeBot: (botId: string) => void;
  startMatch: () => void;
  rematch: () => void;
  returnToRoom: () => void;
  sendChat: (text: string) => Promise<RoomChatSendAck>;
  markChatRead: () => void;
  leaveRoom: () => void;

  setTypedWord: (raw: string) => void;
  setSwipePath: (path: number[]) => void;
  clearInput: () => void;
  submitCurrentWord: (explicitPath?: number[]) => Promise<WordSubmitAck | null>;
  rotateTray90: () => void;

  setSelectedTargetId: (id: string | null) => void;
  setInspectingCard: (instanceId: string | null) => void;
  castCard: (instanceId: string, targetPlayerId?: string) => Promise<boolean>;
  clearErrorBanner: () => void;
}

export interface ActiveFlight {
  event: BattleEvent;
  /** How long this flight is on screen, ms; the card animation is timed to it. */
  ms: number;
  /** Stack position (0 = front lane centre). The lowest free slot is reused so cards never jump. */
  slot: number;
  /** Increasing counter so newer flights paint over older ones. */
  seq: number;
}

/** At most this many cards fly at once; the oldest is retired early when a new one would exceed it. */
const MAX_STACKED_FLIGHTS = 4;

let socket: GameSocket | null = null;
let bannerTimer: ReturnType<typeof setTimeout> | null = null;
const flightTimers = new Map<string, ReturnType<typeof setTimeout>>();
let flightSeq = 0;

/** Drops every card flight and toast at once (match over, room closed, back to the lobby). */
function clearAllFlights(): void {
  for (const t of flightTimers.values()) clearTimeout(t);
  flightTimers.clear();
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
}

function computeActivePath(
  privateState: PlayerPrivateState | null,
  room: RoomPublicState | null,
  playerId: string | null,
  typedWord: string,
  swipePath: number[]
): number[] {
  if (swipePath.length > 0) return swipePath;
  if (!privateState || !typedWord.trim()) return [];
  const me = room?.players.find((p) => p.id === playerId);
  const now = Date.now();
  const hidePreview = me?.activeEffects.some(
    (e) => e.type === "HIDE_PREVIEW" && e.expiresAt > now
  );
  if (hidePreview) return [];

  const allowQuantumSkip = me?.activeEffects.some(
    (e) => e.type === "QUANTUM_LEAP" && e.expiresAt > now
  );
  return (
    findPrefixPath(privateState.board, typedWord, {
      allowQuantumSkip,
      now,
    }) ?? []
  );
}

const savedBgmOn = (() => {
  try {
    return localStorage.getItem("awf_bgm") !== "off";
  } catch {
    return true;
  }
})();
soundEngine.setBgmEnabled(savedBgmOn);

// The name field starts blank (the character's own name is used then). "Arcanist" was the old auto-filled
// default that got saved whenever a wizard was picked, so it counts as blank too.
const savedName = (() => {
  if (typeof localStorage === "undefined") return "";
  const v = localStorage.getItem("awf_name") ?? "";
  return v === "Arcanist" ? "" : v;
})();
const savedAvatar =
  typeof localStorage !== "undefined"
    ? localStorage.getItem("awf_avatar") || "arcanist"
    : "arcanist";
const savedRuleset: Ruleset = (() => {
  try {
    const saved = localStorage.getItem("awf_ruleset");
    return saved === "CLASSIC" || saved === "BOARD_CHAOS" ? saved : "MAGIC";
  } catch {
    return "MAGIC";
  }
})();

export const useGameStore = create<GameStoreState>((set, get) => ({
  connected: false,
  playerId: null,
  playerName: savedName,
  avatar: savedAvatar,
  preferredRuleset: savedRuleset,
  room: null,
  privateState: null,
  results: null,
  chatMessages: [],
  unreadChatCount: 0,
  errorBanner: null,

  typedWord: "",
  swipePath: [],
  activePath: [],
  lastSubmitError: null,
  inputShakeSeq: 0,

  trayQuarterTurns: 0,
  wordBurstSeq: 0,

  selectedTargetId: null,
  inspectingCardInstanceId: null,
  activeBannerEvent: null,
  activeFlights: [],
  eventLog: [],
  floatingFeedbacks: [],
  vfxBursts: [],
  muted: false,
  bgmOn: savedBgmOn,

  initSocket() {
    if (socket) return;
    socket = new GameSocket({ url: gameSocketUrl(), maxReconnects: 10 });

    socket.onOpen(() => {
      set({ connected: true, errorBanner: null });
    });

    socket.onClose(() => {
      set({ connected: false });
    });

    const applyRoomState = (roomState: RoomPublicState) => {
      const prevPhase = get().room?.phase;
      if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") {
        autoStarting = false;
        returningToLobby = false;
      }
      if (prevPhase === "COUNTDOWN" && roomState.phase === "PLAYING") {
        soundEngine.playCountdownTick(true);
      } else if (prevPhase !== "COUNTDOWN" && roomState.phase === "COUNTDOWN") {
        soundEngine.playDiceShake();
      }

      // Leaving an active match (finished, back to the lobby, or a fresh countdown) wipes every flight.
      if (
        roomState.phase === "FINISHED" ||
        roomState.phase === "LOBBY" ||
        (prevPhase === "PLAYING" && roomState.phase === "COUNTDOWN")
      ) {
        if (get().activeFlights.length > 0 || get().activeBannerEvent) {
          clearAllFlights();
          set({ activeFlights: [], activeBannerEvent: null });
        }
      }

      // Background music: the waiting room has its own calm loop, the match (countdown to the final bell) another
      if (roomState.phase === "COUNTDOWN" || roomState.phase === "PLAYING") {
        soundEngine.startBgm("game");
        // Tension rises for the final 30 seconds
        soundEngine.setBgmTense(
          roomState.phase === "PLAYING" && roomState.remainingMs <= 30000
        );
      } else if (roomState.phase === "LOBBY" && roomState.config.mode === "MULTIPLAYER") {
        soundEngine.startBgm("room");
      } else {
        soundEngine.stopBgm();
      }

      // Auto-pick a valid opponent target if none selected
      const { playerId, selectedTargetId, privateState, typedWord, swipePath } = get();
      const enemies = roomState.players.filter((p) => p.id !== playerId);
      let nextTarget = selectedTargetId;
      if (!enemies.some((e) => e.id === nextTarget)) {
        nextTarget = enemies[0]?.id ?? null;
      }

      const activePath = computeActivePath(
        privateState,
        roomState,
        playerId,
        typedWord,
        swipePath
      );

      set({
        room: roomState,
        selectedTargetId: nextTarget,
        activePath,
        results: roomState.phase === "PLAYING" || roomState.phase === "COUNTDOWN" ? null : get().results,
      });
    };

    socket.on("room:state", (roomState) => {
      if (queuedStates) {
        queuedStates.push(roomState);
        return;
      }
      const cur = get().room;
      const curResults = get().results;
      const nextResults =
        roomState.phase === "PLAYING" || roomState.phase === "COUNTDOWN"
          ? null
          : curResults;
      const from = screenKind(cur, Boolean(curResults));
      const to = screenKind(roomState, Boolean(nextResults));
      const rematched =
        (cur?.phase === "FINISHED" || Boolean(curResults)) &&
        roomState.phase === "COUNTDOWN";
      if ((from !== to || rematched) && pageTransition.isEnabled()) {
        const word = WALL_WORDS[to];
        const phase = pageTransition.getSnapshot().phase;
        if (phase === "idle" || phase === "revealing") {
          // a screen change nobody on this device asked for (the host started the match): the wall is just there
          pageTransition.instantCover(word);
        } else if (phase === "covering") {
          queuedStates = [roomState];
          void pageTransition.cover(word).then(() => {
            const queue = queuedStates ?? [];
            queuedStates = null;
            queue.forEach(applyRoomState);
          });
          return;
        }
      }
      applyRoomState(roomState);
    });

    socket.on("player:private", (priv) => {
      const prevPriv = get().privateState;
      const prevSeq = prevPriv?.shuffleSeq ?? 0;
      if (priv.shuffleSeq > prevSeq) {
        soundEngine.playDiceShake();
      } else if (prevPriv && prevPriv.board.length === priv.board.length) {
        // Letters hopping, mutating or being rewritten without a full shake: a quick riffle of ticks
        let moved = 0;
        for (let i = 0; i < priv.board.length; i++) {
          if (priv.board[i].letter !== prevPriv.board[i].letter) moved++;
        }
        if (moved >= 3) soundEngine.playLetterRiffle();
      }
      const { room, playerId, typedWord, swipePath } = get();
      const activePath = computeActivePath(
        priv,
        room,
        playerId,
        typedWord,
        swipePath
      );
      set({ privateState: priv, activePath });
    });

    socket.on("game:event", (event) => {
      const { playerId } = get();
      const affectsMe =
        event.targetIds.includes(playerId ?? "") ||
        event.actorId === playerId ||
        event.type === "TRAP_TRIGGERED";

      const isHostile = event.targetIds.some((id) => id !== event.actorId);
      if (affectsMe && event.vfxType !== "NONE") {
        soundEngine.playSpellVfx(event.vfxType, { selfCast: !isHostile });
      }

      // BOTH the caster and the victim(s) see the spell land (lightning, meteors, frost, glitch...)
      const isCaster = event.actorId === playerId;
      const isVictim = event.targetIds.includes(playerId ?? "");
      const newBurst: VfxBurst | null =
        (isVictim || isCaster) && event.vfxType !== "NONE"
          ? {
              id: event.id,
              vfxType: event.vfxType,
              cardId: event.cardId,
              createdAt: Date.now(),
              affectedTiles: event.affectedTiles,
              isOutgoing: isCaster && !isVictim,
              isHostile,
            }
          : null;

      // AOE card announcer (#081-#200): heard by everyone in the room, on every activation
      if (event.type === "CARD_CAST" && event.cardId) {
        const def = CARD_MAP.get(event.cardId);
        if (
          def &&
          (def.targetScope === "ALL_ENEMIES" || def.targetScope === "GLOBAL_ALL")
        ) {
          soundEngine.playAoeCardVoice(def.id, def.name);
        }
      }

      const isCardFlight =
        event.type === "CARD_CAST" || event.type === "TRAP_TRIGGERED";

      // A card crosses the screen in about 3s with a slow-motion beat in the middle. It starts at the
      // moment the spell fires, and flights that arrive close together stack on top of each other
      // (each with its own slot) instead of waiting in line, so the screen always matches the match.
      if (isCardFlight) {
        // A late event that arrives after the match is over must never put a card back on screen.
        const phase = get().room?.phase;
        if (phase === "FINISHED" || phase === "LOBBY" || get().results) return;

        const busy = get().activeFlights.length;
        const ms = event.type === "TRAP_TRIGGERED" ? 3400 : busy > 0 ? 2600 : 3100;
        const taken = new Set(get().activeFlights.map((f) => f.slot));
        let slot = 0;
        while (taken.has(slot)) slot++;
        flightSeq += 1;
        const flight: ActiveFlight = { event, ms, slot, seq: flightSeq };

        set((state) => {
          let list = [...state.activeFlights, flight];
          while (list.length > MAX_STACKED_FLIGHTS) {
            const oldest = list[0];
            const t = flightTimers.get(oldest.event.id);
            if (t) clearTimeout(t);
            flightTimers.delete(oldest.event.id);
            list = list.slice(1);
          }
          return { activeFlights: list };
        });

        const id = event.id;
        flightTimers.set(
          id,
          setTimeout(() => {
            flightTimers.delete(id);
            set((state) => ({
              activeFlights: state.activeFlights.filter((f) => f.event.id !== id),
            }));
          }, ms)
        );
      } else {
        if (bannerTimer) clearTimeout(bannerTimer);
        bannerTimer = setTimeout(() => {
          set({ activeBannerEvent: null });
        }, 1850);
        set({ activeBannerEvent: event });
      }

      set((state) => ({
        eventLog: [event, ...state.eventLog].slice(0, 20),
        vfxBursts: newBurst
          ? [...state.vfxBursts.slice(-4), newBurst]
          : state.vfxBursts,
      }));
    });

    socket.on("game:clearInput", ({ reason }) => {
      soundEngine.playWordInvalid();
      set((state) => ({
        typedWord: "",
        swipePath: [],
        activePath: [],
        lastSubmitError: reason,
        inputShakeSeq: state.inputShakeSeq + 1,
      }));
    });

    socket.on("match:results", (results) => {
      soundEngine.stopBgm();
      // The winner's victory video carries its own orchestral fanfare (ResultsCeremony falls back to playVictoryFanfare if skipped/errored).
      // The match is over: no spell card, toast or flight timer may linger behind the results.
      clearAllFlights();
      set({
        activeFlights: [],
        activeBannerEvent: null,
        results,
        inspectingCardInstanceId: null,
        typedWord: "",
        swipePath: [],
        activePath: [],
      });
    });

    socket.on("room:chatHistory", ({ messages }) => {
      set({
        chatMessages: messages.slice(-80),
        unreadChatCount: 0,
      });
    });

    socket.on("room:chat", (message) => {
      const { playerId, room, results } = get();
      const isOtherUser = message.kind === "USER" && message.playerId !== playerId;
      const viewingLobby = room?.phase === "LOBBY" && !results;
      if (isOtherUser) {
        soundEngine.playChatMessage();
      }
      set((state) => {
        if (state.chatMessages.some((m) => m.id === message.id)) {
          return state;
        }
        return {
          chatMessages: [...state.chatMessages, message].slice(-80),
          unreadChatCount:
            isOtherUser && !viewingLobby
              ? state.unreadChatCount + 1
              : state.unreadChatCount,
        };
      });
    });

    socket.on("room:error", ({ message }) => {
      set({ errorBanner: message });
    });
  },

  setProfile(name, avatar) {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("awf_name", name);
      localStorage.setItem("awf_avatar", avatar);
    }
    set({ playerName: name, avatar });
  },

  setPreferredRuleset(ruleset) {
    try {
      localStorage.setItem("awf_ruleset", ruleset);
    } catch {
      /* storage unavailable */
    }
    set({ preferredRuleset: ruleset });
  },

  toggleMute() {
    const next = !get().muted;
    soundEngine.setMuted(next);
    set({ muted: next });
  },

  toggleBgm() {
    const next = !get().bgmOn;
    soundEngine.setBgmEnabled(next);
    try {
      localStorage.setItem("awf_bgm", next ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
    set({ bgmOn: next });
  },

  async createRoom(opts) {
    get().initSocket();
    if (!socket) return false;
    const { playerName, avatar, preferredRuleset } = get();
    if (opts.autoStart) {
      autoStarting = true;
      void loadArena();
    }
    await pageTransition.cover(opts.autoStart ? WALL_WORDS.arena : WALL_WORDS.lobby);
    return new Promise((resolve) => {
      socket!.emit(
        "room:create",
        {
          playerName: wizardDisplayName(playerName, avatar),
          avatar,
          mode: opts.mode,
          botCount: opts.botCount,
          botDifficulty: opts.botDifficulty,
          config: { ruleset: preferredRuleset, ...opts.config },
        },
        (res) => {
          if (!res.ok) {
            autoStarting = false;
            set({ errorBanner: res.error ?? "Could not create room." });
            pageTransition.settle();
            resolve(false);
            return;
          }
          set({
            playerId: res.playerId ?? null,
            errorBanner: null,
            results: null,
            chatMessages: [],
            unreadChatCount: 0,
            eventLog: [],
            trayQuarterTurns: 0,
          });
          if (opts.autoStart) {
            socket?.emit("room:start");
          }
          resolve(true);
        }
      );
    });
  },

  async joinRoom(roomCode) {
    get().initSocket();
    if (!socket) return false;
    const { playerName, avatar } = get();
    await pageTransition.cover(WALL_WORDS.lobby);
    return new Promise((resolve) => {
      socket!.emit(
        "room:join",
        {
          roomCode: roomCode.trim().toUpperCase(),
          playerName: wizardDisplayName(playerName, avatar),
          avatar,
        },
        (res) => {
          if (!res.ok) {
            set({ errorBanner: res.error ?? "Failed to join room." });
            pageTransition.settle();
            resolve(false);
            return;
          }
          set({
            playerId: res.playerId ?? null,
            errorBanner: null,
            results: null,
            chatMessages: [],
            unreadChatCount: 0,
            eventLog: [],
            trayQuarterTurns: 0,
          });
          resolve(true);
        }
      );
    });
  },

  updateConfig(patch) {
    socket?.emit("room:updateConfig", patch);
  },

  addBot(difficulty) {
    socket?.emit("room:addBot", { difficulty });
  },

  removeBot(botId) {
    socket?.emit("room:removeBot", { botId });
  },

  startMatch() {
    void loadArena();
    void pageTransition.cover(WALL_WORDS.arena).then(() => {
      socket?.emit("room:start");
      // the server said no (or is slow): never leave the wall standing
      setTimeout(() => pageTransition.settle(), 3500);
    });
  },

  rematch() {
    void pageTransition.cover(WALL_WORDS.arena).then(() => {
      set({ results: null, eventLog: [], typedWord: "", swipePath: [], activePath: [] });
      socket?.emit("room:rematch");
      setTimeout(() => pageTransition.settle({ waitForArena: true }), 3500);
    });
  },

  returnToRoom() {
    if (returningToLobby) return;
    if (!get().room) return;
    returningToLobby = true;
    clearAllFlights();

    const finishLocal = () => {
      returningToLobby = false;
      const phase = get().room?.phase;
      if (phase === "COUNTDOWN" || phase === "PLAYING") return;
      set({
        results: null,
        unreadChatCount: 0,
        eventLog: [],
        typedWord: "",
        swipePath: [],
        activePath: [],
        inspectingCardInstanceId: null,
        activeBannerEvent: null,
        activeFlights: [],
      });
    };

    void pageTransition.cover(WALL_WORDS.lobby).then(() => {
      const curPhase = get().room?.phase;
      if (curPhase === "COUNTDOWN" || curPhase === "PLAYING") {
        returningToLobby = false;
        return;
      }
      if (curPhase === "LOBBY") {
        socket?.emit("room:returnToLobby");
        finishLocal();
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        finishLocal();
      };
      socket?.emit("room:returnToLobby", () => {
        done();
      });
      setTimeout(() => {
        done();
        pageTransition.settle();
      }, 3500);
    });
  },

  async sendChat(text) {
    if (!socket || !get().connected) {
      return { ok: false, error: "Not connected." };
    }
    const trimmed = text.trim();
    if (!trimmed) {
      return { ok: false, error: "Message cannot be empty." };
    }
    return new Promise((resolve) => {
      socket!.emit("room:sendChat", { text: trimmed }, (res) => {
        resolve(res);
      });
    });
  },

  markChatRead() {
    if (get().unreadChatCount > 0) {
      set({ unreadChatCount: 0 });
    }
  },

  leaveRoom() {
    clearAllFlights();
    socket?.emit("room:leave");
    soundEngine.stopBgm();
    autoStarting = false;
    returningToLobby = false;
    const finish = () => {
      queuedStates = null;
      set({
        room: null,
        privateState: null,
        results: null,
        chatMessages: [],
        unreadChatCount: 0,
        typedWord: "",
        swipePath: [],
        activePath: [],
        inspectingCardInstanceId: null,
        activeBannerEvent: null,
        activeFlights: [],
        eventLog: [],
      });
    };
    if (get().room && pageTransition.isEnabled()) void pageTransition.cover(WALL_WORDS.title).then(finish);
    else finish();
  },

  setTypedWord(raw) {
    const clean = raw.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 16);
    const prev = get().typedWord;
    const { privateState, room, playerId } = get();
    const nextPath = computeActivePath(privateState, room, playerId, clean, []);

    if (clean.length > prev.length && nextPath.length > 0) {
      soundEngine.playTileStep(nextPath.length - 1);
    }

    set({
      typedWord: clean,
      swipePath: [],
      activePath: nextPath,
      lastSubmitError: null,
    });
  },

  setSwipePath(path) {
    const { privateState } = get();
    if (!privateState) return;
    const prevLen = get().swipePath.length;
    if (path.length > prevLen) {
      soundEngine.playTileStep(path.length - 1);
    }
    const wordFromSwipe = path
      .map((idx) => {
        const tile = privateState.board[idx];
        if (!tile) return "";
        return tile.special === "WILD" ? "E" : tile.letter;
      })
      .join("");
    set({
      swipePath: path,
      activePath: path,
      typedWord: wordFromSwipe,
      lastSubmitError: null,
    });
  },

  clearInput() {
    set({
      typedWord: "",
      swipePath: [],
      activePath: [],
      lastSubmitError: null,
    });
  },

  async submitCurrentWord(explicitPath) {
    const { typedWord, swipePath } = get();
    const word = typedWord.trim().toUpperCase();
    if (!word || !socket) return null;

    const pathToUse = explicitPath ?? (swipePath.length > 0 ? swipePath : undefined);

    return new Promise((resolve) => {
      socket!.emit(
        "game:submitWord",
        { word, explicitPath: pathToUse },
        (res) => {
          if (!res.ok) {
            soundEngine.playWordInvalid();
            const labelMap: Record<string, string> = {
              TOO_SHORT: "Too short!",
              NOT_IN_DICTIONARY: `"${word}" not in dictionary`,
              NOT_ON_BOARD: `"${word}" not traceable on board`,
              ALREADY_FOUND: `"${word}" already forged!`,
              VOWEL_BANNED: "Vowel start is cursed!",
              NOT_PLAYING: "Wait for round start!",
            };
            set((state) => ({
              lastSubmitError: labelMap[res.reason ?? ""] ?? "Invalid word",
              inputShakeSeq: state.inputShakeSeq + 1,
              typedWord: "",
              swipePath: [],
              activePath: [],
            }));
            resolve(res);
            return;
          }

          soundEngine.playWordValid(res.combo ?? 1);
          if (res.drawnCard) {
            const def = CARD_MAP.get(res.drawnCard.cardId);
            soundEngine.playCardDraw(def?.rarity ?? 1);
          }

          const drawnDef = res.drawnCard ? CARD_MAP.get(res.drawnCard.cardId) : null;
          const fb: FloatingFeedback = {
            id: `${Date.now()}-${Math.random()}`,
            text: `+${res.points ?? 0} ${res.word}`,
            subtext: drawnDef
              ? `Card: ${drawnDef.name}`
              : res.handFullBonus
              ? `+${res.handFullBonus} Full Hand Bonus`
              : undefined,
            tone: (res.combo ?? 1) >= 3 ? "gold" : "emerald",
            createdAt: Date.now(),
          };

          set((state) => ({
            typedWord: "",
            swipePath: [],
            activePath: [],
            lastSubmitError: null,
            wordBurstSeq: state.wordBurstSeq + 1,
            floatingFeedbacks: [...state.floatingFeedbacks.slice(-3), fb],
          }));

          setTimeout(() => {
            set((state) => ({
              floatingFeedbacks: state.floatingFeedbacks.filter((f) => f.id !== fb.id),
            }));
          }, 1500);

          resolve(res);
        }
      );
    });
  },

  rotateTray90() {
    soundEngine.playTileStep(2);
    set((state) => ({ trayQuarterTurns: state.trayQuarterTurns + 1 }));
  },

  setSelectedTargetId(id) {
    set({ selectedTargetId: id });
  },

  setInspectingCard(instanceId) {
    set({ inspectingCardInstanceId: instanceId });
  },

  async castCard(instanceId, targetPlayerId) {
    if (!socket) return false;
    const { privateState, selectedTargetId } = get();
    const inst = privateState?.hand.find((c) => c.instanceId === instanceId);
    const def = inst ? CARD_MAP.get(inst.cardId) : undefined;

    return new Promise((resolve) => {
      socket!.emit(
        "game:castCard",
        {
          instanceId,
          targetPlayerId: targetPlayerId ?? selectedTargetId ?? undefined,
        },
        (res) => {
          if (!res.ok) {
            soundEngine.playWordInvalid();
            set({ lastSubmitError: res.reason ?? "Cannot cast card." });
            resolve(false);
            return;
          }
          if (def) {
            soundEngine.playCardActivate(def.category);
          }
          set({ inspectingCardInstanceId: null, lastSubmitError: null });
          resolve(true);
        }
      );
    });
  },

  clearErrorBanner() {
    set({ errorBanner: null });
  },
}));
