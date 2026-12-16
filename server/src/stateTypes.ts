import type {
  ActiveStatusEffect,
  BoardTile,
  BotDifficulty,
  CardInstance,
  MatchPhase,
  MatchResults,
  PlayerPrivateState,
  PlayerPublicState,
  PlayerStats,
  RoomChatMessage,
  RoomConfig,
  RoomPublicState,
  SubmittedWord,
} from "@wordfactory/shared";

export const MAX_ROOM_CHAT_HISTORY = 80;

export interface ServerPlayer {
  id: string;
  socketId: string | null; // null for AI bots or disconnected humans
  name: string;
  avatar: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  isHost: boolean;
  connected: boolean;
  viewingResults: boolean;
  score: number;
  combo: number;
  comboExpiresAt: number;
  surgeMeter: number;
  board: BoardTile[];
  shuffleSeq: number;
  hand: CardInstance[];
  armedTrap: CardInstance | null;
  foundWords: SubmittedWord[];
  foundWordSet: Set<string>;
  activeEffects: ActiveStatusEffect[];
  oracleHintPath: number[] | null;
  oracleHintWord: string | null;
  hintWords: string[];
  stats: PlayerStats;
}

export interface ServerRoom {
  code: string;
  phase: MatchPhase;
  config: RoomConfig;
  players: Map<string, ServerPlayer>;
  playerOrder: string[];
  initialBoard: BoardTile[];
  seed: number;
  countdownEndsAt: number | null;
  matchEndsAt: number | null;
  tickInterval: ReturnType<typeof setInterval> | null;
  botTimers: Map<string, ReturnType<typeof setTimeout>>;
  lastResults: MatchResults | null;
  chatMessages: RoomChatMessage[];
  createdAt: number;
}

export function appendRoomChat(
  room: ServerRoom,
  message: RoomChatMessage
): RoomChatMessage {
  room.chatMessages.push(message);
  if (room.chatMessages.length > MAX_ROOM_CHAT_HISTORY) {
    room.chatMessages.splice(0, room.chatMessages.length - MAX_ROOM_CHAT_HISTORY);
  }
  return message;
}

export function createEmptyStats(): PlayerStats {
  return {
    wordsFound: 0,
    longestWord: "",
    bestWord: "",
    bestWordScore: 0,
    magicCast: 0,
    cursesLanded: 0,
    spellsBlocked: 0,
    trapsTriggered: 0,
    maxCombo: 0,
    distractionsSent: 0,
  };
}

export function toPublicPlayer(
  p: ServerPlayer,
  now = Date.now()
): PlayerPublicState {
  const liveEffects = p.activeEffects.filter((e) => e.expiresAt > now);
  return {
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    isBot: p.isBot,
    botDifficulty: p.botDifficulty,
    isHost: p.isHost,
    connected: p.connected,
    viewingResults: p.viewingResults,
    score: p.score,
    combo: p.combo,
    comboExpiresAt: p.comboExpiresAt,
    surgeMeter: p.surgeMeter,
    handCount: p.hand.length,
    hasArmedTrap: p.armedTrap !== null,
    hasShield: liveEffects.some(
      (e) => e.type === "SHIELD" || e.type === "FINAL_BARRIER"
    ),
    activeEffects: liveEffects,
    stats: { ...p.stats },
  };
}

export function toPrivatePlayer(p: ServerPlayer): PlayerPrivateState {
  return {
    playerId: p.id,
    board: p.board,
    shuffleSeq: p.shuffleSeq,
    hand: p.hand,
    armedTrap: p.armedTrap,
    foundWords: p.foundWords,
    oracleHintPath: p.oracleHintPath,
    oracleHintWord: p.oracleHintWord,
    hintWords: p.hintWords,
  };
}

export function toPublicRoom(room: ServerRoom, now = Date.now()): RoomPublicState {
  const remainingMs =
    room.phase === "PLAYING" && room.matchEndsAt
      ? Math.max(0, room.matchEndsAt - now)
      : room.phase === "COUNTDOWN" && room.countdownEndsAt
      ? Math.max(0, room.countdownEndsAt - now)
      : room.config.durationSeconds * 1000;

  return {
    code: room.code,
    phase: room.phase,
    config: { ...room.config },
    players: room.playerOrder
      .map((id) => room.players.get(id))
      .filter((p): p is ServerPlayer => Boolean(p))
      .map((p) => toPublicPlayer(p, now)),
    countdownEndsAt: room.countdownEndsAt,
    matchEndsAt: room.matchEndsAt,
    remainingMs,
    serverNow: now,
  };
}
