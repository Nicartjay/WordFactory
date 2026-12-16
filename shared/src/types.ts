export type SpecialTileType =
  | "none"
  | "2L"
  | "3L"
  | "2W"
  | "WILD"
  | "EMBER"
  | "FROST"
  | "VOLT"
  | "RUNE"
  | "PORTAL"
  | "CURSED";

export type TileStatusType =
  | "FROZEN"
  | "INKED"
  | "PETRIFIED"
  | "DECOY"
  | "STATIC"
  | "GLITCHED"
  | "DISABLED"
  | "VOLATILE"
  | "BLASTED";

export interface TileStatusEffect {
  type: TileStatusType;
  expiresAt: number;
  decoyLetter?: string;
}

export interface BoardTile {
  index: number;
  row: number;
  col: number;
  letter: string; // "A"-"Z" or "QU"
  special: SpecialTileType;
  status: TileStatusEffect | null;
  skyDropSeq?: number;
  /** Epoch ms when a temporary special (currently only CURSED from a card) reverts to "none". */
  specialExpiresAt?: number;
}

export type CardCategory =
  | "SPELL"
  | "CURSE"
  | "QUICK_PLAY"
  | "TRAP"
  | "RELIC";

export type CardTargetScope =
  | "SELF"
  | "SINGLE_ENEMY"
  | "ALL_ENEMIES"
  | "GLOBAL_ALL"
  | "TRAP";

export type CardRarity = 1 | 2 | 3 | 4 | 5;

export type CardAttribute =
  | "LIGHT"
  | "FIRE"
  | "FROST"
  | "STORM"
  | "SHADOW"
  | "CHRONO"
  | "VOID"
  | "GOLD";

export type VfxType =
  | "NONE"
  | "GOLD_BEAM"
  | "FROST_NOVA"
  | "METEOR"
  | "LIGHTNING"
  | "GLITCH"
  | "EXPLOSION"
  | "FOG"
  | "INK"
  | "QUAKE"
  | "VORTEX"
  | "SHIELD"
  | "TRAP_FLIP"
  | "PRISM"
  | "BLOOD_MOON"
  | "ZERO_G"
  | "HEAL"
  | "SUPERNOVA";

export interface CardDefinition {
  id: string; // "001" .. "100"
  name: string;
  category: CardCategory;
  targetScope: CardTargetScope;
  rarity: CardRarity;
  attribute: CardAttribute;
  effectKey: string;
  params: Record<string, number | string | boolean>;
  description: string;
  shortTag: string;
  flavor: string;
  iconGlyph: string;
  vfxType: VfxType;
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
  rarityOverride?: CardRarity;
  drawnAt: number;
}

export type PlayerStatusEffectType =
  | "SHIELD"
  | "MIDAS_NEXT"
  | "TWIN_ECHO"
  | "DOUBLE_SCORE"
  | "LONGWORD_BONUS"
  | "ALLOW_TWO_LETTER"
  | "QUANTUM_LEAP"
  | "COMBO_ANCHOR"
  | "EXTENDED_COMBO_WINDOW"
  | "CHAIN_CATALYST"
  | "ADRENALINE"
  | "FLIP_180"
  | "MIRROR_X"
  | "GYRO_SPIN"
  | "CAROUSEL_90"
  | "DIM_LANTERN"
  | "FOG_SCREEN"
  | "SILENCED"
  | "HEAVY_TAX"
  | "WORD_LEECH"
  | "VOWEL_BAN"
  | "SHORT_WORD_HEX"
  | "HIDE_PREVIEW"
  | "SCORE_CAP_10"
  | "SIREN_DECREE"
  | "BLOOD_MOON"
  | "ZERO_GRAVITY"
  | "HYPER_FRENZY"
  | "FINAL_BARRIER"
  | "GRACE_SHIELD"
  | "CARD_ROT"
  | "WILD_RAIN"
  | "GAMBLE_RUSH";

export interface ActiveStatusEffect {
  id: string;
  type: PlayerStatusEffectType;
  label: string;
  isDebuff: boolean;
  expiresAt: number;
  charges?: number;
  value?: number;
  sourcePlayerId?: string;
}

export interface SubmittedWord {
  word: string;
  points: number;
  path: number[];
  timestamp: number;
  specialsUsed: SpecialTileType[];
}

export interface PlayerStats {
  wordsFound: number;
  longestWord: string;
  bestWord: string;
  bestWordScore: number;
  magicCast: number;
  cursesLanded: number;
  spellsBlocked: number;
  trapsTriggered: number;
  maxCombo: number;
  distractionsSent: number;
}

export type BotDifficulty = "APPRENTICE" | "ARCHMAGE" | "CHAOS";

export interface PlayerPublicState {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  isHost: boolean;
  connected: boolean;
  score: number;
  combo: number;
  comboExpiresAt: number;
  surgeMeter: number; // 0..100
  handCount: number;
  hasArmedTrap: boolean;
  hasShield: boolean;
  activeEffects: ActiveStatusEffect[];
  stats: PlayerStats;
}

export interface PlayerPrivateState {
  playerId: string;
  board: BoardTile[];
  shuffleSeq: number;
  hand: CardInstance[];
  armedTrap: CardInstance | null;
  foundWords: SubmittedWord[];
  oracleHintPath: number[] | null;
  oracleHintWord: string | null;
  hintWords: string[];
}

export type ChaosLevel = "CLASSIC" | "ARCANE" | "MAYHEM";
export type GameMode = "SOLO_ARCADE" | "SOLO_BOTS" | "MULTIPLAYER";
export type MatchPhase = "LOBBY" | "COUNTDOWN" | "PLAYING" | "FINISHED";

export interface RoomConfig {
  durationSeconds: 90 | 120 | 180;
  minWordLength: 3 | 4;
  chaosLevel: ChaosLevel;
  mode: GameMode;
}

export interface RoomPublicState {
  code: string;
  phase: MatchPhase;
  config: RoomConfig;
  players: PlayerPublicState[];
  countdownEndsAt: number | null;
  matchEndsAt: number | null;
  remainingMs: number;
  serverNow: number;
}

export interface BattleEvent {
  id: string;
  type:
    | "CARD_CAST"
    | "TRAP_TRIGGERED"
    | "SHIELD_BLOCKED"
    | "COMBO_DISTRACTION"
    | "SPECIAL_TILE"
    | "SYSTEM";
  actorId: string;
  actorName: string;
  targetIds: string[];
  cardId?: string;
  trapCardId?: string;
  vfxType: VfxType;
  affectedTiles?: number[];
  headline: string;
  detail: string;
  timestamp: number;
}

export interface AwardBadge {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  playerId: string;
  playerName: string;
  avatar: string;
  statValue: string;
  tier: "MVP" | "GOLD" | "SILVER";
}

export interface MissedWord {
  word: string;
  points: number;
  path: number[];
}

export interface PlayerFinalSummary {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  rank: number;
  score: number;
  stats: PlayerStats;
  words: SubmittedWord[];
}

export interface MatchResults {
  roomCode: string;
  rankings: PlayerFinalSummary[];
  awards: AwardBadge[];
  missedWords: MissedWord[];
  initialBoard: BoardTile[];
  durationSeconds: number;
}

export interface WordSubmitAck {
  ok: boolean;
  word?: string;
  points?: number;
  combo?: number;
  path?: number[];
  drawnCard?: CardInstance | null;
  handFullBonus?: number;
  reason?:
    | "TOO_SHORT"
    | "NOT_IN_DICTIONARY"
    | "NOT_ON_BOARD"
    | "ALREADY_FOUND"
    | "VOWEL_BANNED"
    | "NOT_PLAYING"
    | "INVALID";
}

export interface CardCastAck {
  ok: boolean;
  reason?: string;
  cardId?: string;
}

export interface RoomJoinAck {
  ok: boolean;
  roomCode?: string;
  playerId?: string;
  error?: string;
}

// Socket.IO typed events
export interface ClientToServerEvents {
  "room:create": (
    payload: {
      playerName: string;
      avatar: string;
      mode: GameMode;
      botCount?: number;
      botDifficulty?: BotDifficulty;
      config?: Partial<RoomConfig>;
    },
    ack: (res: RoomJoinAck) => void
  ) => void;
  "room:join": (
    payload: {
      roomCode: string;
      playerName: string;
      avatar: string;
    },
    ack: (res: RoomJoinAck) => void
  ) => void;
  "room:updateConfig": (payload: Partial<RoomConfig>) => void;
  "room:addBot": (payload: { difficulty: BotDifficulty }) => void;
  "room:removeBot": (payload: { botId: string }) => void;
  "room:start": () => void;
  "room:rematch": () => void;
  "room:leave": () => void;
  "game:submitWord": (
    payload: { word: string; explicitPath?: number[] },
    ack: (res: WordSubmitAck) => void
  ) => void;
  "game:castCard": (
    payload: { instanceId: string; targetPlayerId?: string },
    ack: (res: CardCastAck) => void
  ) => void;
}

export interface ServerToClientEvents {
  "room:state": (state: RoomPublicState) => void;
  "player:private": (state: PlayerPrivateState) => void;
  "game:event": (event: BattleEvent) => void;
  "game:clearInput": (payload: { reason: string }) => void;
  "match:results": (results: MatchResults) => void;
  "room:error": (payload: { message: string }) => void;
}
