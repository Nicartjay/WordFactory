import {
  CARD_MAP,
  rulesetHasSpells,
  solveBoardWords,
  validateExplicitPath,
  type BotDifficulty,
} from "@wordfactory/shared";
import { getDictionary } from "./dictionary.js";
import { castCard, submitWord, type EngineCallbacks } from "./gameEngine.js";
import type { ServerPlayer, ServerRoom } from "./stateTypes.js";

interface BotProfile {
  /** "Scanning the tray" pause before the bot starts spelling a word. */
  minDelayMs: number;
  maxDelayMs: number;
  minWordLen: number;
  maxWordLen: number;
  cardChance: number;
  /** Time the bot needs per letter while it traces the word, roughly 20 / 30 / 45 words per minute. */
  perLetterMinMs: number;
  perLetterMaxMs: number;
}

/**
 * How long a bot "types" a word. A human needs to find each cube, move onto it and press the key,
 * so a bot never submits a word the instant it picks one: the total is a per-letter cadence plus a
 * small reaction time, a rhythm wobble, and an occasional hesitation before the last letters.
 */
export function botTypingMs(
  wordLength: number,
  profile: Pick<BotProfile, "perLetterMinMs" | "perLetterMaxMs">,
  rng: () => number = Math.random
): number {
  let total = 320 + rng() * 380; // reaction time before the first key
  for (let i = 0; i < wordLength; i++) {
    const span = profile.perLetterMaxMs - profile.perLetterMinMs;
    let stroke = profile.perLetterMinMs + rng() * span;
    if (i === 0) stroke *= 1.25; // finding the first cube is the slowest part
    if (rng() < 0.12) stroke += 220 + rng() * 380; // small stumble or a re-read of the tray
    total += stroke;
  }
  total += 180 + rng() * 360; // moment before pressing enter
  return Math.round(total);
}

const BOT_PROFILES: Record<BotDifficulty, BotProfile> = {
  APPRENTICE: {
    minDelayMs: 4200,
    maxDelayMs: 7400,
    minWordLen: 3,
    maxWordLen: 5,
    cardChance: 0.35,
    perLetterMinMs: 430,
    perLetterMaxMs: 760,
  },
  ARCHMAGE: {
    minDelayMs: 2800,
    maxDelayMs: 5200,
    minWordLen: 3,
    maxWordLen: 7,
    cardChance: 0.55,
    perLetterMinMs: 320,
    perLetterMaxMs: 560,
  },
  CHAOS: {
    minDelayMs: 2100,
    maxDelayMs: 4100,
    minWordLen: 4,
    maxWordLen: 8,
    cardChance: 0.78,
    perLetterMinMs: 240,
    perLetterMaxMs: 420,
  },
};

export function startRoomBots(
  room: ServerRoom,
  callbacks: EngineCallbacks
): void {
  stopRoomBots(room);

  for (const player of room.players.values()) {
    if (!player.isBot) continue;
    scheduleBotAction(room, player.id, callbacks, 1800 + Math.random() * 2000);
  }
}

export function stopRoomBots(room: ServerRoom): void {
  for (const timer of room.botTimers.values()) {
    clearTimeout(timer);
  }
  room.botTimers.clear();
}

function scheduleBotAction(
  room: ServerRoom,
  botId: string,
  callbacks: EngineCallbacks,
  initialDelayMs?: number
): void {
  if (room.phase !== "PLAYING") return;
  const bot = room.players.get(botId);
  if (!bot || !bot.isBot) return;

  const profile = BOT_PROFILES[bot.botDifficulty ?? "ARCHMAGE"];
  const delay =
    initialDelayMs ??
    profile.minDelayMs +
      Math.random() * (profile.maxDelayMs - profile.minDelayMs);

  const timer = setTimeout(() => {
    room.botTimers.delete(botId);
    if (room.phase !== "PLAYING") return;
    const plan = runBotStep(room, bot, profile, callbacks);
    if (!plan) {
      scheduleBotAction(room, botId, callbacks);
      return;
    }

    // The bot now "types" the word. The same timer slot is used, so stopRoomBots() cancels it too.
    const typingMs = botTypingMs(plan.word.length, profile);
    const typing = setTimeout(() => {
      room.botTimers.delete(botId);
      if (room.phase !== "PLAYING" || !room.players.has(botId)) return;
      const stillValid =
        !bot.foundWordSet.has(plan.word) &&
        validateExplicitPath(bot.board, plan.path, plan.word, { now: Date.now() });
      if (stillValid) {
        submitWord(room, bot.id, plan.word, plan.path, callbacks);
        scheduleBotAction(room, botId, callbacks);
      } else {
        // The tray changed while the bot was typing (shuffle, freeze, crater): look again shortly.
        scheduleBotAction(room, botId, callbacks, 700 + Math.random() * 900);
      }
    }, typingMs);
    room.botTimers.set(botId, typing);
  }, delay);

  room.botTimers.set(botId, timer);
}

interface BotWordPlan {
  word: string;
  path: number[];
}

function runBotStep(
  room: ServerRoom,
  bot: ServerPlayer,
  profile: BotProfile,
  callbacks: EngineCallbacks
): BotWordPlan | null {
  const now = Date.now();

  // 1. Occasionally cast a held magic card (Magic mode only)
  if (
    rulesetHasSpells(room.config.ruleset) &&
    bot.hand.length > 0 &&
    Math.random() < profile.cardChance
  ) {
    const chosen = bot.hand[Math.floor(Math.random() * bot.hand.length)];
    const def = CARD_MAP.get(chosen.cardId);
    if (def) {
      let targetId: string | undefined;
      if (def.targetScope === "SINGLE_ENEMY") {
        // Prioritize leading human or highest-score opponent
        const rivals = Array.from(room.players.values())
          .filter((p) => p.id !== bot.id)
          .sort((a, b) => b.score - a.score);
        targetId = rivals[0]?.id;
      }
      castCard(room, bot.id, chosen.instanceId, targetId, callbacks);
      return null;
    }
  }

  // 2. Solve a real word from the bot's live 5x5 board
  const dict = getDictionary();
  const minLen = Math.max(room.config.minWordLength, profile.minWordLen);
  const candidates = solveBoardWords(bot.board, dict.trie, {
    minLength: minLen,
    maxLength: profile.maxWordLen,
    maxResults: 40,
    excludeWords: bot.foundWordSet,
    respectLocks: true,
    now,
  });

  if (candidates.length === 0) return null;

  // Apprentice picks random lower/mid words; Archmage/Chaos pick stronger words
  let pickIdx = 0;
  if (bot.botDifficulty === "APPRENTICE") {
    pickIdx = Math.floor(
      Math.min(candidates.length - 1, candidates.length * 0.4 + Math.random() * candidates.length * 0.6)
    );
  } else if (bot.botDifficulty === "ARCHMAGE") {
    pickIdx = Math.floor(Math.random() * Math.min(12, candidates.length));
  } else {
    pickIdx = Math.floor(Math.random() * Math.min(6, candidates.length));
  }

  const pick = candidates[pickIdx];
  return pick ? { word: pick.word, path: pick.path } : null;
}
