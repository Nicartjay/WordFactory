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
  /**
   * Set when a board trick (Diagonal Flip, Row Slide ...) moved this cube: the tray square it came from. The cube
   * itself rides along with its rune, so a client can fly it from there to where it now sits.
   */
  flightFrom?: number;
  /** Counts board tricks: every cube moved by the same trick shares one value, and a newer trick always has a bigger one. */
  flightSeq?: number;
  /**
   * Names the choreography the cube plays for the trick that stamped `flightSeq` (see cubeMotion.ts): a flavor such as
   * LAZY_SUSAN or SLOT, or a plain board trick name. A cube with no `flightFrom` that carries one changes in place.
   */
  flightOp?: string;
  /** Epoch ms when a temporary special (a card-made Cursed, Portal or Wild cube) reverts to "none". */
  specialExpiresAt?: number;
  /**
   * While a chaos card has rewritten this cube's letter (Name Takeover, Vowel Flood ...), the letter it had
   * before. When `letterExpiresAt` passes, the cube turns back into `baseLetter`.
   */
  baseLetter?: string;
  letterExpiresAt?: number;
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
  | "ECLIPSE"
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
  /** Share of the normal draw chance (default 1). The chaos relics use less so they do not drown the other cards. */
  drawWeight?: number;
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
  | "ECLIPSE"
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
  | "GAMBLE_RUSH"
  // --- chaos relics (#101-#200): they change the board or how it looks, never the score ---
  | "LETTERS_REWRITTEN" // the cubes spell something else for a while (a name, a vowel flood)
  | "BOARD_RESIZED" // the tray is a different size for a while
  | "LETTER_HOP" // letters swap places every few seconds
  | "LETTER_MUTATE" // cubes change into new letters every few seconds
  | "BOARD_TWIRL" // the letters rotate a quarter turn every few seconds
  | "MUSICAL_CHAIRS" // every letter steps one seat along the tray every few seconds
  | "TIPSY_TRAY" // the tray sways like a drunk
  | "ROLLING_SEAS" // the tray rolls on waves
  | "TRAY_PULSE" // the tray swells with a heartbeat
  | "TRAMPOLINE" // the tray bounces
  | "MIRROR_Y" // the tray is flipped top to bottom
  | "JELLY_CUBES" // the cubes wobble like jelly
  | "DISCO_CUBES" // the cubes flash through every colour
  | "CHUBBY_CUBES" // the cubes swell until they crowd each other
  | "SCREEN_INVERT" // the whole picture goes photo-negative
  // --- second wave (#151-#200): more board tricks on a beat, and more ways to bend the picture ---
  | "TRAY_FLIPFLOP" // the tray flips top to bottom every few seconds
  | "ROW_RUMBA" // every row slides sideways every few seconds
  | "CONGA_LINE" // every column slides up or down every few seconds
  | "ROUNDABOUT" // the rings of the tray spin against each other every few seconds
  | "RIFFLE_HOUR" // the tray is riffled like a deck of cards every few seconds
  | "CUBE_WAVE" // a wave of bouncing cubes rolls across the tray
  | "CUBE_SPIN" // every cube twirls on the spot
  | "CUBES_TINY" // the cubes shrink to half size
  | "CUBES_DUCK" // cubes duck into the tray and pop back up
  | "CUBES_ROCK" // the cubes rock like dice about to land
  | "TRAY_LEAN" // the tray tilts to one side
  | "TRAY_RUMBLE" // the tray shudders and rattles
  | "SCREEN_HUE" // the whole picture slides through the rainbow
  | "SCREEN_SEPIA" // the whole picture turns into an old brown photograph
  | "SCREEN_NOIR" // the whole picture turns black and white
  | "SCREEN_POP" // the whole picture turns loud and over-saturated
  | "SCREEN_BLUR"; // the whole picture goes soft and blurry

export interface ActiveStatusEffect {
  id: string;
  type: PlayerStatusEffectType;
  label: string;
  isDebuff: boolean;
  expiresAt: number;
  charges?: number;
  value?: number;
  /** Epoch ms of the next tick of a repeating chaos effect (LETTER_HOP, BOARD_TWIRL ...). */
  nextAt?: number;
  /** How often a repeating chaos effect ticks, in ms. */
  stepMs?: number;
  /** BOARD_RESIZED only: the tray sizes it walks through, one per step (`step` is the one it is on). */
  sizes?: number[];
  step?: number;
  /** The choreography of the card that made this effect (see cubeMotion.ts): its beats and resizes move cubes in its style. */
  motion?: string;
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

export const AVATAR_DEFAULT_NAMES: Readonly<Record<string, string>> = {
  arcanist: "Oracle",
  dragonlord: "Wyrm",
  alchemist: "Midas",
  chrono: "Chrono",
  mirage: "Mirror",
  shadow: "Trickster",
  phoenix: "Phoenix",
  sovereign: "Sovereign",
};

export function defaultNameForAvatar(avatarId: string): string {
  return AVATAR_DEFAULT_NAMES[avatarId] ?? "Oracle";
}

export interface PlayerPublicState {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  isHost: boolean;
  connected: boolean;
  viewingResults?: boolean;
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
/** CLASSIC: no spells. MAGIC: every spell. BOARD_CHAOS: only spells that reshape the board, none that touch a score. */
export type Ruleset = "CLASSIC" | "MAGIC" | "BOARD_CHAOS";
export type GameMode = "SOLO_ARCADE" | "SOLO_BOTS" | "MULTIPLAYER";
export type MatchPhase = "LOBBY" | "COUNTDOWN" | "PLAYING" | "FINISHED";

export interface RoomConfig {
  durationSeconds: 90 | 120 | 180;
  minWordLength: 3 | 4;
  chaosLevel: ChaosLevel;
  ruleset: Ruleset;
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

export interface RoomChatMessage {
  id: string;
  kind: "USER" | "SYSTEM";
  playerId?: string;
  playerName?: string;
  avatar?: string;
  text: string;
  timestamp: number;
}

export interface RoomChatSendAck {
  ok: boolean;
  error?: string;
}

export interface RoomReturnAck {
  ok: boolean;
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
  "room:returnToLobby": (ack?: (res: RoomReturnAck) => void) => void;
  "room:sendChat": (
    payload: { text: string },
    ack?: (res: RoomChatSendAck) => void
  ) => void;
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
  "room:chat": (message: RoomChatMessage) => void;
  "room:chatHistory": (payload: { messages: RoomChatMessage[] }) => void;
  "player:private": (state: PlayerPrivateState) => void;
  "game:event": (event: BattleEvent) => void;
  "game:clearInput": (payload: { reason: string }) => void;
  "match:results": (results: MatchResults) => void;
  "room:error": (payload: { message: string }) => void;
}
