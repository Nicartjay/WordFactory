import { randomUUID } from "./ids.js";
import {
  applyBoardOp,
  boardSize,
  CARD_CATALOG,
  CARD_MAP,
  changedTiles,
  clearLetterRewrite,
  DEFAULT_BOARD_SIZE,
  drawRandomCardDefinition,
  flavorForCard,
  FACTORY_DICE_5X5,
  generateBoard,
  isBoardOnlyRuleset,
  HARSH_CONSONANTS,
  harshLetter,
  lettersOnly,
  mirrorCopyPick,
  nextLetter,
  isTileLocked,
  MAX_BOARD_SIZE,
  MIN_BOARD_SIZE,
  minVowelsFor,
  randomConsonant,
  randomVowel,
  repeatText,
  resizeBoard,
  rewriteLetters,
  scrambleBoardTiles,
  shuffleArray,
  solveBoardWords,
  stampMotion,
  VOWELS,
  type ActiveStatusEffect,
  type ChaosBoardOp,
  type BattleEvent,
  type BoardTile,
  type CardDefinition,
  type CardInstance,
  type CardRarity,
  type PlayerStatusEffectType,
  type SpecialTileType,
  type TileStatusType,
} from "@wordfactory/shared";
import { getDictionary } from "./dictionary.js";
import type { ServerPlayer, ServerRoom } from "./stateTypes.js";

export interface EffectHooks {
  emitEvent: (event: BattleEvent) => void;
  notifyClearInput: (playerId: string, reason: string) => void;
  rng?: () => number;
  now?: number;
}

export const MAX_HAND_SIZE = 4;
const MAX_LOCKED_TILES = 6;

const DECOY_LETTERS = "ABCDEFGHJKLMNOPRSTUVWXYZ";

/** Rune cubes a rival can lose (or a thief can lift). Plain, Cursed and Ember cubes do not count. */
const STEALABLE_RUNES: readonly SpecialTileType[] = ["2L", "3L", "2W", "WILD", "VOLT", "RUNE"];
/** Every beneficial special, used to aim smash effects at the cubes that matter most. */
const BENEFICIAL_SPECIALS: readonly SpecialTileType[] = [
  "2L", "3L", "2W", "WILD", "EMBER", "FROST", "VOLT", "RUNE", "PORTAL",
];
/** A free chained cast may never be another chain card, so chains cannot loop. */
const CHAIN_CAST_EXCLUDED = new Set(["063", "066", "023", "061"]);

/** Re-rolls one cube with a fresh die face (keeps the tray from running out of vowels) and replays its sky-drop. */
export function rerollTileLetter(player: ServerPlayer, tile: BoardTile, rng: () => number): void {
  const die = FACTORY_DICE_5X5[tile.index % FACTORY_DICE_5X5.length];
  const vowelCount = player.board.filter((t) => (VOWELS as readonly string[]).includes(t.letter)).length;
  tile.letter =
    vowelCount < minVowelsFor(player.board.length)
      ? VOWELS[Math.floor(rng() * VOWELS.length)]
      : die[Math.floor(rng() * die.length)];
  tile.skyDropSeq = (tile.skyDropSeq ?? 0) + 1;
  clearLetterRewrite(tile); // a cube that was re-rolled is simply new: it must not snap back to an older letter
}

/** Strips a temporary special (card-made Cursed cube) so no stale expiry timer lingers on the tile. */
export function clearTempSpecial(tile: BoardTile): void {
  if (tile.specialExpiresAt !== undefined) delete tile.specialExpiresAt;
}

/** A two-player view of the room (defender + attacker) so a reflected area spell can only reach the attacker. */
function duelRoom(room: ServerRoom, a: ServerPlayer, b: ServerPlayer): ServerRoom {
  return {
    ...room,
    playerOrder: [a.id, b.id],
    players: new Map([
      [a.id, a],
      [b.id, b],
    ]),
  };
}

export function createCardInstance(
  cardId: string,
  now = Date.now(),
  rarityOverride?: CardRarity
): CardInstance {
  return {
    instanceId: randomUUID().slice(0, 12),
    cardId,
    rarityOverride,
    drawnAt: now,
  };
}

export function giveCardToPlayer(
  player: ServerPlayer,
  cardDef: CardDefinition,
  now = Date.now(),
  /** Board Chaos never pays points: a full hand just swallows the card */
  scoreFree = false
): { added: CardInstance | null; handFullBonus: number } {
  if (player.hand.length < MAX_HAND_SIZE) {
    const inst = createCardInstance(cardDef.id, now);
    player.hand.push(inst);
    return { added: inst, handFullBonus: 0 };
  }

  // If drawing a 5-Star Mythic while hand is full, replace the lowest-rarity card!
  if (cardDef.rarity === 5) {
    let lowestIdx = 0;
    let lowestRarity = 6;
    player.hand.forEach((ci, idx) => {
      const def = CARD_MAP.get(ci.cardId);
      const r = ci.rarityOverride ?? def?.rarity ?? 1;
      if (r < lowestRarity) {
        lowestRarity = r;
        lowestIdx = idx;
      }
    });
    if (lowestRarity < 5) {
      const inst = createCardInstance(cardDef.id, now);
      player.hand[lowestIdx] = inst;
      return { added: inst, handFullBonus: scoreFree ? 0 : 10 };
    }
  }

  if (scoreFree) return { added: null, handFullBonus: 0 };
  player.score += 15;
  return { added: null, handFullBonus: 15 };
}

export function addStatusEffect(
  player: ServerPlayer,
  effect: Omit<ActiveStatusEffect, "id">
): void {
  // Replace existing non-stacking effect of same type
  const idx = player.activeEffects.findIndex((e) => e.type === effect.type);
  const full: ActiveStatusEffect = {
    id: randomUUID().slice(0, 8),
    ...effect,
  };
  if (idx >= 0) {
    const cur = player.activeEffects[idx];
    // e.g. a 1-charge Ward cast while a 2-charge Aegis Dome is up keeps the 2 charges and only refreshes the timer
    if (
      cur.charges !== undefined &&
      full.charges !== undefined &&
      cur.charges > full.charges &&
      cur.expiresAt > Date.now()
    ) {
      full.charges = cur.charges;
    }
    player.activeEffects[idx] = full;
  } else {
    player.activeEffects.push(full);
  }
}

export function hasActiveStatus(
  player: ServerPlayer,
  type: PlayerStatusEffectType,
  now = Date.now()
): boolean {
  return player.activeEffects.some(
    (e) => e.type === type && e.expiresAt > now
  );
}

export function consumeStatusCharge(
  player: ServerPlayer,
  type: PlayerStatusEffectType,
  now = Date.now()
): ActiveStatusEffect | null {
  const idx = player.activeEffects.findIndex(
    (e) => e.type === type && e.expiresAt > now
  );
  if (idx === -1) return null;
  const eff = player.activeEffects[idx];
  if (eff.charges !== undefined) {
    eff.charges -= 1;
    if (eff.charges <= 0) {
      player.activeEffects.splice(idx, 1);
    }
  }
  return eff;
}

export function applyTileStatuses(
  target: ServerPlayer,
  tileStatus: TileStatusType,
  count: number,
  durationMs: number,
  now: number,
  rng: () => number,
  /** Cubes this returns true for are picked before the others (still random inside each group). */
  prefer?: (tile: BoardTile) => boolean
): number[] {
  const isHeavyLock =
    tileStatus === "FROZEN" ||
    tileStatus === "PETRIFIED" ||
    tileStatus === "DISABLED" ||
    tileStatus === "BLASTED";
  if (isHeavyLock && tileStatus !== "BLASTED" && hasActiveStatus(target, "GRACE_SHIELD", now)) {
    return [];
  }

  const currentLocked = target.board.filter(
    (t) =>
      t.status &&
      t.status.expiresAt > now &&
      (t.status.type === "FROZEN" ||
        t.status.type === "PETRIFIED" ||
        t.status.type === "DISABLED" ||
        t.status.type === "BLASTED")
  ).length;

  let allowed = count;
  if (isHeavyLock) {
    allowed = Math.max(0, Math.min(count, MAX_LOCKED_TILES - currentLocked));
  }
  if (allowed <= 0) return [];

  let pool = shuffleArray(
    target.board.filter((t) => !t.status || t.status.expiresAt <= now),
    rng
  );
  if (prefer) pool = [...pool.filter(prefer), ...pool.filter((t) => !prefer(t))];
  const candidates = pool.slice(0, allowed);

  const effectiveDuration = tileStatus === "BLASTED" ? 5000 : durationMs;
  const affected: number[] = [];

  for (const tile of candidates) {
    tile.status = {
      type: tileStatus,
      expiresAt: now + effectiveDuration,
      decoyLetter:
        tileStatus === "DECOY" || tileStatus === "GLITCHED"
          ? DECOY_LETTERS[Math.floor(rng() * DECOY_LETTERS.length)]
          : undefined,
    };
    if (tileStatus === "BLASTED" && tile.special === "EMBER") {
      tile.special = "none";
      clearTempSpecial(tile);
    }
    affected.push(tile.index);
  }

  if (isHeavyLock && candidates.length > 0) {
    addStatusEffect(target, {
      type: "GRACE_SHIELD",
      label: "Grace Ward",
      isDebuff: false,
      expiresAt: now + 2200,
    });
    // A hinted word that runs through a freshly locked cube can no longer be played: point at a live one.
    refreshHints(target, now);
  }

  return affected;
}

/**
 * Keeps the Oracle path and the Whisper word list honest after the tray changes (shuffle, re-roll,
 * scramble, cubes blasted or refilled). Players who have no hint active are left untouched; players
 * who do get a fresh solve of their NEW letters, so the golden path and the hint chips always point
 * at words that really exist on the board right now.
 */
export function refreshHints(
  player: ServerPlayer,
  now = Date.now(),
  prior?: { oracle: boolean; whispers: number }
): void {
  const hadOracle = prior ? prior.oracle : Boolean(player.oracleHintWord || player.oracleHintPath);
  const whisperCount = prior ? prior.whispers : player.hintWords.length;
  player.oracleHintPath = null;
  player.oracleHintWord = null;
  if (!hadOracle && whisperCount === 0) {
    player.hintWords = [];
    return;
  }
  const dict = getDictionary();
  if (hadOracle) {
    const pool =
      solveBoardWords(player.board, dict.trie, {
        minLength: 5,
        maxResults: 20,
        excludeWords: player.foundWordSet,
        respectLocks: true,
        now,
      })[0] ??
      solveBoardWords(player.board, dict.trie, {
        minLength: 3,
        maxResults: 10,
        excludeWords: player.foundWordSet,
        respectLocks: true,
        now,
      })[0];
    if (pool) {
      player.oracleHintPath = pool.path;
      player.oracleHintWord = pool.word;
    }
  }
  if (whisperCount > 0) {
    const solved = solveBoardWords(player.board, dict.trie, {
      minLength: 4,
      maxResults: 15,
      excludeWords: player.foundWordSet,
      respectLocks: true,
      now,
    });
    player.hintWords = solved.slice(0, whisperCount).map((w) => w.word);
  }
}

function getOpponents(room: ServerRoom, actorId: string): ServerPlayer[] {
  return room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p && p.id !== actorId));
}

function pickLeaderOpponent(
  room: ServerRoom,
  actorId: string
): ServerPlayer | undefined {
  return getOpponents(room, actorId).sort((a, b) => b.score - a.score)[0];
}

function resolveTarget(
  room: ServerRoom,
  caster: ServerPlayer,
  targetPlayerId?: string
): ServerPlayer | undefined {
  if (targetPlayerId && targetPlayerId !== caster.id) {
    const found = room.players.get(targetPlayerId);
    if (found) return found;
  }
  return pickLeaderOpponent(room, caster.id);
}

/**
 * Checks Shields and Face-Down Traps when a hostile effect targets `target`.
 * Returns `true` if the incoming attack was blocked/intercepted.
 */
function interceptHostileSpell(
  room: ServerRoom,
  caster: ServerPlayer,
  target: ServerPlayer,
  card: CardDefinition,
  hooks: EffectHooks,
  recursionDepth: number
): boolean {
  const now = hooks.now ?? Date.now();
  const rng = hooks.rng ?? Math.random;

  // 1. Final Barrier blocks all hostile spells
  if (hasActiveStatus(target, "FINAL_BARRIER", now)) {
    target.stats.spellsBlocked += 1;
    hooks.emitEvent({
      id: randomUUID().slice(0, 10),
      type: "SHIELD_BLOCKED",
      actorId: target.id,
      actorName: target.name,
      targetIds: [target.id, caster.id],
      cardId: card.id,
      vfxType: "SHIELD",
      headline: `${target.name}'s Final Barrier blocked ${card.name}!`,
      detail: "Clutch barrier absorbed the hostile spell.",
      timestamp: now,
    });
    return true;
  }

  // 2. Face-Down Trap interception (only on non-reflected depth 0)
  if (target.armedTrap && recursionDepth === 0) {
    const trapDef = CARD_MAP.get(target.armedTrap.cardId);
    if (trapDef) {
      const triggered = handleDefensiveTrap(
        room,
        caster,
        target,
        card,
        trapDef,
        hooks
      );
      if (triggered) {
        return true;
      }
    }
  }

  // 3. Arcane Shield absorbs 1 attack
  if (hasActiveStatus(target, "SHIELD", now)) {
    consumeStatusCharge(target, "SHIELD", now);
    target.stats.spellsBlocked += 1;
    hooks.emitEvent({
      id: randomUUID().slice(0, 10),
      type: "SHIELD_BLOCKED",
      actorId: target.id,
      actorName: target.name,
      targetIds: [target.id, caster.id],
      cardId: card.id,
      vfxType: "SHIELD",
      headline: `${target.name}'s Aegis Shield blocked ${card.name}!`,
      detail: "Arcane barrier shattered to protect the tray.",
      timestamp: now,
    });
    return true;
  }

  return false;
}

function handleDefensiveTrap(
  room: ServerRoom,
  caster: ServerPlayer,
  defender: ServerPlayer,
  incomingCard: CardDefinition,
  trapDef: CardDefinition,
  hooks: EffectHooks
): boolean {
  const now = hooks.now ?? Date.now();
  const rng = hooks.rng ?? Math.random;

  switch (trapDef.effectKey) {
    case "TRAP_MIRROR_FORCE": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [caster.id, defender.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "TRAP_FLIP",
        headline: `TRAP ACTIVATED! ${defender.name} reflected ${incomingCard.name}!`,
        detail: `Mirror Force bounces ${incomingCard.name} straight back at ${caster.name}!`,
        timestamp: now,
      });
      // Reflect effect back onto original caster!
      // The bounce lives in a two-player view of the room, so an area spell can only ever hit its caster.
      executeCardEffect(duelRoom(room, defender, caster), defender, incomingCard, caster.id, hooks, 1);
      return true;
    }

    case "TRAP_SOLEMN_COUNTER": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      const bonus = Number(trapDef.params.bonusScore ?? 50);
      defender.score += bonus;
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [defender.id, caster.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "TRAP_FLIP",
        headline: `TRAP ACTIVATED! Solemn Counter negated ${incomingCard.name}!`,
        detail: `${defender.name} negated the spell and claimed +${bonus} pts!`,
        timestamp: now,
      });
      return true;
    }

    case "TRAP_SPELL_SNATCHER": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      giveCardToPlayer(defender, incomingCard, now, isBoardOnlyRuleset(room.config.ruleset));
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [defender.id, caster.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "TRAP_FLIP",
        headline: `TRAP ACTIVATED! ${defender.name} snatched ${incomingCard.name}!`,
        detail: `Spell Snatcher negated the attack and copied ${incomingCard.name} into hand!`,
        timestamp: now,
      });
      return true;
    }

    case "TRAP_MAGIC_CYLINDER": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      const bonus = Number(trapDef.params.bonusScore ?? 60);
      defender.score += bonus;
      const backfire = Number(trapDef.params.backfire ?? 40);
      caster.score = Math.max(0, caster.score - backfire);
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [caster.id, defender.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "TRAP_FLIP",
        headline: `TRAP ACTIVATED! Magic Cylinder blasted ${caster.name}!`,
        detail: `${defender.name} gains +${bonus} pts while ${caster.name} loses ${backfire} pts!`,
        timestamp: now,
      });
      return true;
    }

    case "TRAP_ICE_MIRROR": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      const freezeCount = Number(trapDef.params.freezeCount ?? 4);
      applyTileStatuses(caster, "FROZEN", freezeCount, 6000, now, rng);
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [caster.id, defender.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "FROST_NOVA",
        headline: `TRAP ACTIVATED! Ice Mirror froze ${caster.name}'s tray!`,
        detail: `${defender.name} blocked ${incomingCard.name} and froze ${freezeCount} rival cubes!`,
        timestamp: now,
      });
      return true;
    }

    case "TRAP_HOLE": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      defender.stats.spellsBlocked += 1;
      caster.board = scrambleBoardTiles(caster.board, rng);
      caster.shuffleSeq += 1;
      refreshHints(caster, now);
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: [caster.id, defender.id],
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "QUAKE",
        headline: `TRAP ACTIVATED! Arcane Trap Hole scrambled ${caster.name}!`,
        detail: `${incomingCard.name} fizzled and rattled ${caster.name}'s 3D board!`,
        timestamp: now,
      });
      return true;
    }

    case "TRAP_COUNTER_QUAKE": {
      defender.armedTrap = null;
      defender.stats.trapsTriggered += 1;
      const foes = getOpponents(room, defender.id);
      for (const foe of foes) {
        foe.board = scrambleBoardTiles(foe.board, rng);
        foe.shuffleSeq += 1;
        refreshHints(foe, now);
      }
      hooks.emitEvent({
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: defender.id,
        actorName: defender.name,
        targetIds: foes.map((f) => f.id),
        cardId: incomingCard.id,
        trapCardId: trapDef.id,
        vfxType: "QUAKE",
        headline: `TRAP ACTIVATED! Counter Quake shook EVERY rival!`,
        detail: `${defender.name} retaliated by scrambling all opponents' trays!`,
        timestamp: now,
      });
      // Counter Quake retaliates without blocking the initial spell
      return false;
    }

    default:
      return false;
  }
}

/**
 * Executes any of the 150 Magic Cards deterministically on `room`.
 */
export function executeCardEffect(
  room: ServerRoom,
  caster: ServerPlayer,
  card: CardDefinition,
  targetPlayerId: string | undefined,
  hooks: EffectHooks,
  recursionDepth = 0
): { ok: boolean; reason?: string } {
  const now = hooks.now ?? Date.now();
  const rng = hooks.rng ?? Math.random;
  const allPlayers = room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p));
  const hasOpponents = allPlayers.length > 1;
  // Board Chaos: spells only ever reshape trays, so every card drawn comes from the score-free pool
  const boardOnly = isBoardOnlyRuleset(room.config.ruleset);

  // Chaos cards (randomTarget) pick any rival at random; everything else hunts the leader unless told otherwise
  const resolveT = (): ServerPlayer | undefined => {
    // An explicit target (a bot or a manual cast) always wins; auto-cast passes none, so the dice roll
    if (card.params.randomTarget && !(targetPlayerId && room.players.has(targetPlayerId) && targetPlayerId !== caster.id)) {
      const foes = getOpponents(room, caster.id);
      if (foes.length > 0) return foes[Math.floor(rng() * foes.length)];
    }
    return resolveTarget(room, caster, targetPlayerId);
  };

  // Handle TRAP cards: arm face-down in trap slot!
  if (card.targetScope === "TRAP") {
    caster.armedTrap = createCardInstance(card.id, now);
    hooks.emitEvent({
      id: randomUUID().slice(0, 10),
      type: "CARD_CAST",
      actorId: caster.id,
      actorName: caster.name,
      targetIds: [caster.id],
      // Hide exact trap cardId from public event so opponents only see face-down mystery!
      vfxType: "SHIELD",
      headline: `${caster.name} set a Face-Down Trap Card!`,
      detail: "A mysterious violet rune awaits its trigger...",
      timestamp: now,
    });
    return { ok: true };
  }

  // Trigger rivals' Greed Snare trap when the caster plays a card that only affects themselves
  if (card.targetScope === "SELF" && card.effectKey !== "STEAL_FROM_LEADER" && recursionDepth === 0) {
    for (const foe of getOpponents(room, caster.id)) {
      if (foe.armedTrap) {
        const trap = CARD_MAP.get(foe.armedTrap.cardId);
        if (trap?.effectKey === "TRAP_GREED_SNARE") {
          foe.armedTrap = null;
          foe.stats.trapsTriggered += 1;
          for (let i = 0; i < 2; i++) {
            const drawn = drawRandomCardDefinition({
              wordLength: 5,
              combo: foe.combo,
              hasOpponents,
              boardOnly,
              rng,
            });
            giveCardToPlayer(foe, drawn, now, boardOnly);
          }
          hooks.emitEvent({
            id: randomUUID().slice(0, 10),
            type: "TRAP_TRIGGERED",
            actorId: foe.id,
            actorName: foe.name,
            targetIds: [foe.id],
            trapCardId: trap.id,
            vfxType: "TRAP_FLIP",
            headline: `TRAP ACTIVATED! ${foe.name}'s Greed Snare drew 2 cards!`,
            detail: `Triggered by ${caster.name}'s ${card.name}!`,
            timestamp: now,
          });
        }
      }
    }
  }

  // Check Chain Catalyst (Double Cast!) on non-nested cast
  const doubleCast =
    recursionDepth === 0 &&
    card.effectKey !== "SELF_STATUS_CHAIN" &&
    card.id !== "066" &&
    hasActiveStatus(caster, "CHAIN_CATALYST", now);
  if (doubleCast) {
    consumeStatusCharge(caster, "CHAIN_CATALYST", now);
  }

  const runOnce = () => {
    switch (card.effectKey) {
      // ==================== SELF SPELLS & QUICK-PLAY ====================
      case "SELF_STATUS": {
        const status = card.params.status as PlayerStatusEffectType;
        const durationMs = Number(card.params.durationMs ?? 12000);
        const charges =
          card.params.charges !== undefined
            ? Number(card.params.charges)
            : undefined;
        const label = String(card.params.label ?? card.name);
        addStatusEffect(caster, {
          type: status,
          label,
          isDebuff: false,
          expiresAt: now + durationMs,
          charges,
        });
        emitCast(hooks, caster, [caster.id], card, `${caster.name} activated ${card.name}!`, card.description, now);
        break;
      }

      case "GAIN_SCORE": {
        const amount = Number(card.params.amount ?? 40);
        caster.score += amount;
        emitCast(hooks, caster, [caster.id], card, `${caster.name} cast ${card.name} (+${amount} pts)!`, card.description, now);
        break;
      }

      case "SCORE_PER_WORD": {
        const base = Number(card.params.base ?? 15);
        const perWord = Number(card.params.perWord ?? 5);
        const cap = Number(card.params.cap ?? 90);
        const words = caster.foundWords.length;
        const gain = Math.min(cap, base + perWord * words);
        caster.score += gain;
        emitCast(hooks, caster, [caster.id], card, `${caster.name} transmuted ${words} word${words === 1 ? "" : "s"} into +${gain} pts!`, card.description, now);
        break;
      }

      case "RANDOM_SCORE": {
        const min = Number(card.params.min ?? 25);
        const max = Number(card.params.max ?? 95);
        const jackpot = Number(card.params.jackpot ?? 0);
        const odds = Number(card.params.jackpotOdds ?? 0);
        if (jackpot > 0 && odds > 0 && Math.floor(rng() * odds) === 0) {
          caster.score += jackpot;
          emitCast(hooks, caster, [caster.id], card, `JACKPOT! ${caster.name} hit the +${jackpot} Arcane Jackpot!`, card.description, now);
        } else {
          const gain = min + Math.floor(rng() * (max - min + 1));
          caster.score += gain;
          emitCast(hooks, caster, [caster.id], card, `${caster.name} hit Arcane Jackpot (+${gain} pts)!`, card.description, now);
        }
        break;
      }

      case "SCORE_PER_VOWEL": {
        const perVowel = Number(card.params.perVowel ?? 10);
        const vowels = caster.board.filter((t) =>
          (VOWELS as readonly string[]).includes(t.letter)
        ).length;
        const gain = vowels * perVowel;
        caster.score += gain;
        emitCast(hooks, caster, [caster.id], card, `${caster.name} harvested ${vowels} vowels (+${gain} pts)!`, card.description, now);
        break;
      }

      case "SELF_CONVERT_SPECIAL": {
        const special = card.params.special as SpecialTileType;
        const count = Number(card.params.count ?? 2);
        const pool = shuffleArray(
          caster.board.filter((t) => t.special !== special),
          rng
        ).slice(0, count);
        for (const t of pool) {
          t.special = special;
          t.status = null;
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} cast ${card.name}!`, card.description, now);
        break;
      }

      case "SELF_CONVERT_VOWELS": {
        const count = Number(card.params.count ?? 3);
        const consonants = shuffleArray(
          caster.board.filter(
            (t) => !(VOWELS as readonly string[]).includes(t.letter)
          ),
          rng
        ).slice(0, count);
        for (const t of consonants) {
          t.letter = VOWELS[Math.floor(rng() * VOWELS.length)];
        }
        refreshHints(caster, now);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} blessed ${consonants.length} cubes into vowels!`, card.description, now);
        break;
      }

      case "SELF_SPAWN_PORTALS": {
        const candidates = shuffleArray(
          caster.board.filter((t) => t.special !== "PORTAL"),
          rng
        );
        if (candidates.length >= 2) {
          const a = candidates[0];
          const b =
            candidates.find(
              (t, idx) =>
                idx > 0 && (Math.abs(t.row - a.row) > 1 || Math.abs(t.col - a.col) > 1)
            ) ?? candidates[1];
          a.special = "PORTAL";
          b.special = "PORTAL";
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} opened linked 3D Portals!`, card.description, now);
        break;
      }

      case "SELF_RANDOM_SPECIALS": {
        const count = Number(card.params.count ?? 3);
        const goods: SpecialTileType[] = ["2L", "3L", "2W", "VOLT", "RUNE", "EMBER", "FROST"];
        const chosen = shuffleArray(
          caster.board.filter((t) => t.special === "none"),
          rng
        ).slice(0, count);
        for (const t of chosen) {
          t.special = goods[Math.floor(rng() * goods.length)];
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} magnetized ${chosen.length} arcane runes!`, card.description, now);
        break;
      }

      case "SELF_REROLL_BOARD": {
        caster.board = generateBoard(
          Math.floor(rng() * 1_000_000_000),
          room.config.chaosLevel,
          room.config.ruleset,
          boardSize(caster.board)
        );
        caster.shuffleSeq += 1;
        refreshHints(caster, now);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} refreshed their 3D factory tray!`, card.description, now);
        break;
      }

      case "SELF_PURGE_TO_GOLD": {
        let converted = 0;
        for (const t of caster.board) {
          if (t.special === "CURSED" || (t.status && t.status.expiresAt > now)) {
            if (t.status?.type === "BLASTED") {
              t.skyDropSeq = (t.skyDropSeq ?? 0) + 1;
            }
            t.special = "2W";
            clearTempSpecial(t);
            t.status = null;
            converted++;
          }
        }
        if (converted === 0) {
          // Still reward the player by gilding 1 random cube!
          const pick = caster.board[Math.floor(rng() * caster.board.length)];
          if (pick) {
            pick.special = "2W";
            clearTempSpecial(pick);
          }
        }
        caster.activeEffects = caster.activeEffects.filter((e) => !e.isDebuff);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} purged curses into Gold 2W!`, card.description, now);
        break;
      }

      case "ORACLE_REVEAL": {
        const dict = getDictionary();
        const minLen = Number(card.params.minLength ?? 5);
        const solved = solveBoardWords(caster.board, dict.trie, {
          minLength: minLen,
          maxResults: 20,
          excludeWords: caster.foundWordSet,
          respectLocks: true,
          now,
        });
        const best = solved[0] ?? solveBoardWords(caster.board, dict.trie, {
          minLength: 3,
          maxResults: 10,
          excludeWords: caster.foundWordSet,
          respectLocks: true,
          now,
        })[0];
        if (best) {
          caster.oracleHintPath = best.path;
          caster.oracleHintWord = best.word;
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} peered through Oracle's Vision!`, best ? `Golden path revealed on tray!` : "Scanned the tray for hidden words.", now);
        break;
      }

      case "WHISPER_HINTS": {
        const dict = getDictionary();
        const count = Number(card.params.count ?? 3);
        const solved = solveBoardWords(caster.board, dict.trie, {
          minLength: 4,
          maxResults: 15,
          excludeWords: caster.foundWordSet,
          respectLocks: true,
          now,
        });
        caster.hintWords = solved.slice(0, count).map((w) => w.word);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} heard Lexicon Whispers!`, `${caster.hintWords.length} hidden words revealed.`, now);
        break;
      }

      case "RESET_RECENT_WORDS": {
        const count = Number(card.params.count ?? 5);
        const recent = caster.foundWords.slice(-count);
        for (const sw of recent) {
          caster.foundWordSet.delete(sw.word);
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} triggered Deja Vu!`, `Last ${recent.length} words unlocked to score again!`, now);
        break;
      }

      case "DRAW_CARDS": {
        const count = Number(card.params.count ?? 2);
        const minRarity = Number(card.params.minRarity ?? 1) as CardRarity;
        for (let i = 0; i < count; i++) {
          const def = drawRandomCardDefinition({
            wordLength: 5,
            combo: caster.combo,
            minRarity,
            hasOpponents,
            boardOnly,
            rng,
          });
          giveCardToPlayer(caster, def, now, boardOnly);
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} activated ${card.name}!`, `Drew ${count} fresh magic cards, cast at once!`, now);
        break;
      }

      case "UPGRADE_RUNES": {
        const count = Number(card.params.count ?? 4);
        const ladder: Partial<Record<SpecialTileType, SpecialTileType>> = { none: "2L", "2L": "3L", "3L": "2W" };
        const picks = shuffleArray(
          caster.board.filter((t) => ladder[t.special] !== undefined && t.status?.type !== "BLASTED"),
          rng
        ).slice(0, count);
        for (const t of picks) {
          t.special = ladder[t.special]!;
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} promoted ${picks.length} cubes up the rune ladder!`, card.description, now, picks.map((t) => t.index));
        break;
      }

      case "BOOST_COMBO_WINDOW": {
        const comboAdd = Number(card.params.comboAdd ?? 2);
        const durationMs = Number(card.params.durationMs ?? 14000);
        caster.combo += comboAdd;
        caster.stats.maxCombo = Math.max(caster.stats.maxCombo, caster.combo);
        caster.comboExpiresAt = now + 12000;
        addStatusEffect(caster, {
          type: "EXTENDED_COMBO_WINDOW",
          label: "12s Combo",
          isDebuff: false,
          expiresAt: now + durationMs,
        });
        emitCast(hooks, caster, [caster.id], card, `${caster.name} soared with Phoenix Feather!`, card.description, now);
        break;
      }

      case "RITUAL_MYTHIC": {
        caster.score += 35;
        const mythic = drawRandomCardDefinition({
          minRarity: 5,
          hasOpponents,
          boardOnly,
          rng,
        });
        giveCardToPlayer(caster, mythic, now, boardOnly);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} completed the Grand Ritual!`, `Summoned a top-tier card + 35 pts!`, now);
        break;
      }

      case "SELF_CLEANSE": {
        const bonus = Number(card.params.bonusScore ?? 20);
        caster.activeEffects = caster.activeEffects.filter((e) => !e.isDebuff);
        for (const t of caster.board) {
          if (t.status?.type === "BLASTED") {
            t.skyDropSeq = (t.skyDropSeq ?? 0) + 1;
          }
          t.status = null;
          if (t.special === "CURSED") t.special = "none";
          clearTempSpecial(t);
        }
        caster.score += bonus;
        if (card.params.addShield) {
          addStatusEffect(caster, {
            type: "SHIELD",
            label: "Shield",
            isDebuff: false,
            expiresAt: now + 20000,
            charges: 1,
          });
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} cast ${card.name}!`, card.description, now);
        break;
      }

      case "ADD_COMBO": {
        const amount = Number(card.params.amount ?? 3);
        caster.combo += amount;
        caster.stats.maxCombo = Math.max(caster.stats.maxCombo, caster.combo);
        caster.comboExpiresAt = now + 7000;
        caster.surgeMeter = Math.min(100, caster.surgeMeter + 25);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} ignited +${amount} Combo!`, card.description, now);
        break;
      }

      case "REROLL_PLAIN": {
        const count = Number(card.params.count ?? 8);
        const draw = Number(card.params.draw ?? 1);
        const plain = shuffleArray(
          caster.board.filter((t) => t.special === "none" && (!t.status || t.status.expiresAt <= now)),
          rng
        ).slice(0, count);
        for (const t of plain) rerollTileLetter(caster, t, rng);
        if (plain.length > 0) refreshHints(caster, now);
        if (caster.combo > 0) caster.comboExpiresAt = now + 6500;
        for (let i = 0; i < draw; i++) {
          const def = drawRandomCardDefinition({
            wordLength: 4,
            combo: caster.combo,
            hasOpponents,
            boardOnly,
            rng,
          });
          giveCardToPlayer(caster, def, now, boardOnly);
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} re-rolled ${plain.length} cubes & drew ${draw} card!`, card.description, now, plain.map((t) => t.index));
        break;
      }

      case "SHIELD_AND_DRAW": {
        addStatusEffect(caster, {
          type: "SHIELD",
          label: "Shield",
          isDebuff: false,
          expiresAt: now + Number(card.params.durationMs ?? 20000),
          charges: Number(card.params.charges ?? 1),
        });
        const def = drawRandomCardDefinition({
          wordLength: 4,
          combo: caster.combo,
          hasOpponents,
          boardOnly,
          rng,
        });
        giveCardToPlayer(caster, def, now, boardOnly);
        emitCast(hooks, caster, [caster.id], card, `${caster.name} pulsed a Shield & drew 1 card!`, card.description, now);
        break;
      }

      case "CENTER_WILD": {
        const centerSize = boardSize(caster.board);
        const center = caster.board[Math.floor(centerSize / 2) * centerSize + Math.floor(centerSize / 2)];
        if (center) {
          center.special = "WILD";
          clearTempSpecial(center);
          center.status = null;
        }
        const rainMs = Number(card.params.rainMs ?? 0);
        if (rainMs > 0) {
          addStatusEffect(caster, {
            type: "WILD_RAIN",
            label: "Wild Rain",
            isDebuff: false,
            expiresAt: now + rainMs,
            value: Number(card.params.maxWilds ?? 4),
          });
        }
        emitCast(hooks, caster, [caster.id], card, `${caster.name} ignited a Center Wild (?) cube and called a Wild Rain!`, card.description, now);
        break;
      }

      case "EXTEND_BUFFS": {
        const extraMs = Number(card.params.extraMs ?? 7000);
        const bonus = Number(card.params.bonusScore ?? 20);
        for (const eff of caster.activeEffects) {
          if (!eff.isDebuff && eff.expiresAt > now) {
            eff.expiresAt += extraMs;
          }
        }
        caster.score += bonus;
        emitCast(hooks, caster, [caster.id], card, `${caster.name} stitched +${Math.round(extraMs / 1000)}s onto active buffs!`, card.description, now);
        if (card.params.chainCast) {
          // Chain reaction: a random self-boosting card is cast for free (never another chain card)
          const pool = CARD_CATALOG.filter(
            (c) =>
              c.targetScope === "SELF" &&
              c.rarity <= 3 &&
              !CHAIN_CAST_EXCLUDED.has(c.id) &&
              c.id !== card.id
          );
          const free = pool[Math.floor(rng() * pool.length)];
          if (free) {
            caster.stats.magicCast += 1;
            executeCardEffect(room, caster, free, undefined, hooks, recursionDepth + 1);
          }
        }
        break;
      }

      case "STEAL_FROM_LEADER": {
        const amount = Number(card.params.amount ?? 30);
        const leader = pickLeaderOpponent(room, caster.id);
        if (leader) {
          if (interceptHostileSpell(room, caster, leader, card, hooks, recursionDepth)) break;
          const stolen = Math.min(amount, leader.score);
          leader.score -= stolen;
          caster.score += stolen;
          caster.stats.cursesLanded += 1;
          emitCast(hooks, caster, [caster.id, leader.id], card, `${caster.name} robbed ${stolen} pts from ${leader.name}!`, card.description, now);
        } else {
          caster.score += amount;
          emitCast(hooks, caster, [caster.id], card, `${caster.name} claimed +${amount} pts!`, card.description, now);
        }
        break;
      }

      case "LUCKY_COIN": {
        if (rng() < 0.5) {
          caster.score += 80;
          emitCast(hooks, caster, [caster.id], card, `HEADS! ${caster.name} won +80 pts!`, "Lucky Coin landed gold side up!", now);
        } else {
          for (let i = 0; i < 2; i++) {
            const def = drawRandomCardDefinition({ minRarity: 2, hasOpponents, boardOnly, rng });
            giveCardToPlayer(caster, def, now, boardOnly);
          }
          emitCast(hooks, caster, [caster.id], card, `TAILS! ${caster.name} drew 2 better cards!`, "Lucky Coin dealt arcane fortune!", now);
        }
        break;
      }

      // ==================== SINGLE-ENEMY CURSES ====================
      case "SPARK_BOLT": {
        const gain = Number(card.params.gain ?? 25);
        const drain = Number(card.params.drain ?? 15);
        caster.score += gain;
        const target = resolveT();
        if (target && !interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) {
          target.score = Math.max(0, target.score - drain);
          const hit = applyTileStatuses(target, "STATIC", 3, 4500, now, rng);
          caster.stats.cursesLanded += 1;
          emitCast(hooks, caster, [caster.id, target.id], card, `${caster.name} zapped ${target.name} with Spark Bolt!`, card.description, now, hit);
        } else {
          emitCast(hooks, caster, [caster.id], card, `${caster.name} cast Spark Bolt (+${gain} pts)!`, card.description, now);
        }
        break;
      }

      case "TARGET_TILE_STATUS": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const tileStatus = card.params.tileStatus as TileStatusType;
        const count = Number(card.params.count ?? 4);
        const durationMs = Number(card.params.durationMs ?? 6000);
        const hit = applyTileStatuses(target, tileStatus, count, durationMs, now, rng);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} hit ${target.name} with ${card.name}!`, card.description, now, hit);
        break;
      }

      case "TARGET_PETRIFY_CROSS": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const durationMs = Number(card.params.durationMs ?? 5500);
        const hit: number[] = [];
        if (!hasActiveStatus(target, "GRACE_SHIELD", now)) {
          // The plus shape around the middle cube, whatever size the tray is right now
          const n = boardSize(target.board);
          const mid = Math.floor(n / 2);
          const cross = [
            (mid - 1) * n + mid,
            mid * n + (mid - 1),
            mid * n + mid,
            mid * n + (mid + 1),
            (mid + 1) * n + mid,
          ].filter((i) => i >= 0 && i < target.board.length && Math.abs(Math.floor(i / n) - mid) <= 1 && (i % n) >= mid - 1 && (i % n) <= mid + 1);
          let locked = target.board.filter(
            (t) =>
              t.status &&
              t.status.expiresAt > now &&
              (t.status.type === "FROZEN" ||
                t.status.type === "PETRIFIED" ||
                t.status.type === "DISABLED" ||
                t.status.type === "BLASTED")
          ).length;
          for (const idx of cross) {
            if (locked >= MAX_LOCKED_TILES) break;
            target.board[idx].status = { type: "PETRIFIED", expiresAt: now + durationMs };
            hit.push(idx);
            locked++;
          }
          addStatusEffect(target, {
            type: "GRACE_SHIELD",
            label: "Grace Ward",
            isDebuff: false,
            expiresAt: now + 2200,
          });
        }
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} petrified ${target.name}'s center cross!`, card.description, now, hit);
        break;
      }

      case "TARGET_CORRUPT_VOWELS": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const count = Number(card.params.count ?? 3);
        const bads = ["QU", "X", "Z"];
        const vowels = shuffleArray(
          target.board.filter((t) => (VOWELS as readonly string[]).includes(t.letter)),
          rng
        ).slice(0, count);
        for (const t of vowels) {
          t.letter = bads[Math.floor(rng() * bads.length)];
        }
        refreshHints(target, now);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} corrupted ${target.name}'s vowels!`, card.description, now, vowels.map((t) => t.index));
        break;
      }

      case "TARGET_STATUS": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const durationMs = Number(card.params.durationMs ?? 7000);
        addStatusEffect(target, {
          type: card.params.status as PlayerStatusEffectType,
          label: String(card.params.label ?? card.name),
          isDebuff: true,
          expiresAt: now + durationMs,
          charges: card.params.charges !== undefined ? Number(card.params.charges) : undefined,
        });
        const hit: number[] = [];
        if (card.params.disableCount) {
          hit.push(
            ...applyTileStatuses(
              target,
              "DISABLED",
              Number(card.params.disableCount),
              Math.min(durationMs, 6500),
              now,
              rng
            )
          );
        }
        if (card.params.glitchCount) {
          hit.push(
            ...applyTileStatuses(
              target,
              "GLITCHED",
              Number(card.params.glitchCount),
              durationMs,
              now,
              rng
            )
          );
        }
        const swapCount = Number(card.params.swapCount ?? 0);
        if (swapCount > 0) {
          // Letter swap: the same cube positions trade letters between the two trays (specials and statuses stay put)
          const swappable = shuffleArray(
            caster.board.filter(
              (t) => !isTileLocked(t, now) && !isTileLocked(target.board[t.index], now)
            ),
            rng
          ).slice(0, swapCount);
          for (const mine of swappable) {
            const theirs = target.board[mine.index];
            const letter = mine.letter;
            mine.letter = theirs.letter;
            theirs.letter = letter;
            mine.skyDropSeq = (mine.skyDropSeq ?? 0) + 1;
            theirs.skyDropSeq = (theirs.skyDropSeq ?? 0) + 1;
            hit.push(theirs.index);
          }
          if (swappable.length > 0) {
            refreshHints(caster, now);
            refreshHints(target, now);
          }
        }
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} cursed ${target.name} with ${card.name}!`, card.description, now, hit);
        break;
      }

      case "TARGET_STRIP_SPECIALS": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        for (const t of target.board) {
          if (t.special !== "CURSED") t.special = "none";
        }
        const disableCount = Number(card.params.disableCount ?? 4);
        const durationMs = Number(card.params.durationMs ?? 6500);
        const hit = applyTileStatuses(target, "DISABLED", disableCount, durationMs, now, rng);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} rusted runes & disabled ${hit.length} cubes on ${target.name}'s tray!`, card.description, now, hit);
        break;
      }

      case "TARGET_ADD_CURSED": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const count = Number(card.params.count ?? 3);
        const curseMs = Number(card.params.curseMs ?? 15000);
        // Only plain cubes are branded, so a rival never loses a rune to the curse. The brand fades on its own.
        const picks = shuffleArray(
          target.board.filter((t) => t.special === "none" && t.status?.type !== "BLASTED"),
          rng
        ).slice(0, count);
        for (const t of picks) {
          t.special = "CURSED";
          t.specialExpiresAt = now + curseMs;
        }
        const volatileCount = Number(card.params.volatileCount ?? 4);
        const durationMs = Number(card.params.durationMs ?? 12000);
        const armed = applyTileStatuses(target, "VOLATILE", volatileCount, durationMs, now, rng);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} branded ${picks.length} Cursed cubes & rigged ${armed.length} explosive cubes on ${target.name}'s tray!`, card.description, now, [...picks.map((t) => t.index), ...armed]);
        break;
      }

      case "TARGET_SCRAMBLE": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        target.board = scrambleBoardTiles(target.board, rng);
        target.shuffleSeq += 1;
        refreshHints(target, now);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} scrambled ${target.name}'s 3D tray!`, card.description, now);
        break;
      }

      case "TARGET_CLEAR_INPUT": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const drain = Number(card.params.drain ?? 15);
        target.score = Math.max(0, target.score - drain);
        const volatileCount = Number(card.params.volatileCount ?? 3);
        const durationMs = Number(card.params.durationMs ?? 11000);
        const armed = applyTileStatuses(target, "VOLATILE", volatileCount, durationMs, now, rng);
        hooks.notifyClearInput(target.id, `${caster.name}'s Mini-Quake rattled your input!`);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} rattled ${target.name} & armed ${armed.length} explosive cubes!`, card.description, now, armed);
        break;
      }

      case "STEAL_SCORE": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const amount = Number(card.params.amount ?? 40);
        const stolen = Math.min(amount, target.score);
        target.score -= stolen;
        caster.score += stolen;
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [caster.id, target.id], card, `${caster.name} siphoned ${stolen} pts from ${target.name}!`, card.description, now);
        break;
      }

      case "TARGET_SMASH_RUNES": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const blastCount = Number(card.params.blastCount ?? 4);
        // Rune cubes go first (their runes are lost when the cube sky-drops back as a plain one)
        const blasted = applyTileStatuses(
          target,
          "BLASTED",
          blastCount,
          5000,
          now,
          rng,
          (t) => BENEFICIAL_SPECIALS.includes(t.special)
        );
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} smashed ${blasted.length} cubes off ${target.name}'s tray!`, card.description, now, blasted);
        break;
      }

      case "STEAL_RUNES": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const count = Number(card.params.count ?? 2);
        const victims = shuffleArray(
          target.board.filter((t) => STEALABLE_RUNES.includes(t.special) && t.status?.type !== "BLASTED"),
          rng
        ).slice(0, count);
        const homes = shuffleArray(
          caster.board.filter((t) => t.special === "none" && (!t.status || t.status.expiresAt <= now)),
          rng
        );
        const landed: number[] = [];
        for (const victim of victims) {
          const home = homes[landed.length];
          if (!home) break;
          home.special = victim.special;
          clearTempSpecial(home);
          victim.special = "none";
          clearTempSpecial(victim);
          landed.push(home.index);
        }
        let detail = `Lifted ${landed.length} rune cube${landed.length === 1 ? "" : "s"} onto your tray!`;
        if (landed.length === 0) {
          const fallback = Number(card.params.fallbackScore ?? 20);
          caster.score += fallback;
          detail = `No runes to steal - pocketed +${fallback} pts instead.`;
        }
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [caster.id, target.id], card, `${caster.name} stole ${landed.length} rune cubes from ${target.name}!`, detail, now, landed);
        break;
      }

      case "TARGET_BREAK_COMBO": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const broken = target.combo;
        target.combo = 0;
        target.comboExpiresAt = 0;
        const bonus = broken * Number(card.params.bonusPerStack ?? 8);
        caster.score += bonus;
        const disableCount = Number(card.params.disableCount ?? 2);
        const durationMs = Number(card.params.durationMs ?? 5500);
        const hit = applyTileStatuses(target, "DISABLED", disableCount, durationMs, now, rng);
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [caster.id, target.id], card, `${caster.name} struck ${target.name} with Combo Breaker (+${bonus} pts)!`, card.description, now, hit);
        break;
      }

      case "TARGET_LEECH": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        addStatusEffect(target, {
          type: "WORD_LEECH",
          label: "Word Leech",
          isDebuff: true,
          expiresAt: now + Number(card.params.durationMs ?? 18000),
          charges: Number(card.params.charges ?? 2),
          sourcePlayerId: caster.id,
        });
        caster.stats.cursesLanded += 1;
        emitCast(hooks, caster, [target.id], card, `${caster.name} attached Word Leech to ${target.name}!`, card.description, now);
        break;
      }

      case "CLONE_BEST_WORD": {
        const target = resolveT();
        if (!target) break;
        if (interceptHostileSpell(room, caster, target, card, hooks, recursionDepth)) break;
        const fraction = Number(card.params.fraction ?? 0.5);
        const min = Number(card.params.min ?? 15);
        const max = Number(card.params.max ?? 70);
        const best = target.stats.bestWordScore;
        const gain = Math.max(min, Math.min(max, Math.round(best * fraction)));
        caster.score += gain;
        caster.stats.cursesLanded += 1;
        const named = target.stats.bestWord ? ` "${target.stats.bestWord}"` : "";
        emitCast(hooks, caster, [caster.id, target.id], card, `${caster.name} cloned ${target.name}'s best word${named} (+${gain} pts)!`, card.description, now);
        break;
      }

      // ==================== AOE ALL ENEMIES (EXCEPT CASTER) ====================
      case "AOE_ENEMIES_SCRAMBLE": {
        const foes = getOpponents(room, caster.id);
        const hitIds: string[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          foe.board = scrambleBoardTiles(foe.board, rng, flavorForCard(card));
          foe.shuffleSeq += 1;
          refreshHints(foe, now);
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} unleashed Dragon's Roar on ALL rivals!`, card.description, now);
        break;
      }

      case "AOE_ENEMIES_TILE_STATUS": {
        const foes = getOpponents(room, caster.id);
        const tileStatus = card.params.tileStatus as TileStatusType;
        const count = Number(card.params.count ?? 3);
        const durationMs = Number(card.params.durationMs ?? 6000);
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          const hit = applyTileStatuses(foe, tileStatus, count, durationMs, now, rng);
          if (sampleTiles.length === 0) sampleTiles = hit;
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} swept ALL rivals with ${card.name}!`, card.description, now, sampleTiles);
        break;
      }

      case "AOE_ENEMIES_STATUS": {
        const foes = getOpponents(room, caster.id);
        const status = card.params.status as PlayerStatusEffectType;
        const durationMs = Number(card.params.durationMs ?? 7000);
        const label = String(card.params.label ?? card.name);
        const hitIds: string[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          addStatusEffect(foe, {
            type: status,
            label,
            isDebuff: true,
            expiresAt: now + durationMs,
          });
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} cast ${card.name} on ALL rivals!`, card.description, now);
        break;
      }

      case "AOE_ENEMIES_EMP": {
        const foes = getOpponents(room, caster.id);
        const drain = Number(card.params.drain ?? 20);
        const disableCount = Number(card.params.disableCount ?? 3);
        const durationMs = Number(card.params.durationMs ?? 6000);
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const foe of foes) {
          foe.armedTrap = null;
          foe.activeEffects = foe.activeEffects.filter((e) => e.type !== "SHIELD");
          foe.score = Math.max(0, foe.score - drain);
          const disabled = applyTileStatuses(foe, "DISABLED", disableCount, durationMs, now, rng);
          if (sampleTiles.length === 0) sampleTiles = disabled;
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} detonated Arcane EMP across ALL rivals!`, card.description, now, sampleTiles);
        break;
      }

      case "AOE_ENEMIES_PLAGUE_Q": {
        const foes = getOpponents(room, caster.id);
        const count = Number(card.params.count ?? 2);
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          const picks = shuffleArray(foe.board, rng).slice(0, count);
          for (const t of picks) {
            t.letter = rng() < 0.65 ? "QU" : "Z";
          }
          stampMotion(foe.board, picks.map((t) => t.index), flavorForCard(card) ?? "PLAGUE");
          refreshHints(foe, now);
          if (sampleTiles.length === 0) sampleTiles = picks.map((p) => p.index);
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} unleashed Plague of Q's on ALL rivals!`, card.description, now, sampleTiles);
        break;
      }

      case "AOE_ENEMIES_METEOR": {
        const foes = getOpponents(room, caster.id);
        const count = Number(card.params.count ?? 3);
        const volatileCount = Number(card.params.volatileCount ?? 2);
        const drain = Number(card.params.drain ?? 25);
        const volatileMs = Number(card.params.volatileMs ?? 12000);
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          foe.score = Math.max(0, foe.score - drain);
          const blasted = applyTileStatuses(foe, "BLASTED", count, 5000, now, rng);
          applyTileStatuses(foe, "VOLATILE", volatileCount, volatileMs, now, rng);
          if (sampleTiles.length === 0) sampleTiles = blasted;
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} summoned METEOR BARRAGE on ALL rivals!`, card.description, now, sampleTiles);
        break;
      }

      case "AOE_ENEMIES_CHAIN_LIGHTNING": {
        const foes = getOpponents(room, caster.id);
        const drain = Number(card.params.drain ?? 20);
        const glitchCount = Number(card.params.glitchCount ?? 3);
        const disableCount = Number(card.params.disableCount ?? 2);
        const durationMs = Number(card.params.durationMs ?? 5500);
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          foe.score = Math.max(0, foe.score - drain);
          foe.combo = 0;
          foe.comboExpiresAt = 0;
          const glitched = applyTileStatuses(foe, "GLITCHED", glitchCount, durationMs, now, rng);
          const disabled = applyTileStatuses(foe, "DISABLED", disableCount, durationMs, now, rng);
          if (sampleTiles.length === 0) sampleTiles = [...glitched, ...disabled];
          hitIds.push(foe.id);
        }
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, hitIds, card, `${caster.name} struck ALL rivals with Chain Lightning!`, card.description, now, sampleTiles);
        break;
      }

      case "AOE_ENEMIES_TITHE": {
        const foes = getOpponents(room, caster.id);
        const perEnemy = Number(card.params.perEnemy ?? 22);
        let collected = 0;
        const hitIds: string[] = [];
        for (const foe of foes) {
          if (interceptHostileSpell(room, caster, foe, card, hooks, recursionDepth)) continue;
          const take = Math.min(perEnemy, foe.score);
          foe.score -= take;
          collected += take;
          hitIds.push(foe.id);
        }
        caster.score += collected;
        if (hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(hooks, caster, [caster.id, ...hitIds], card, `${caster.name} claimed Tithe of the Crown (+${collected} pts)!`, card.description, now);
        break;
      }

      // ==================== GLOBAL AOE (EVERYONE INCLUDING CASTER) ====================
      case "GLOBAL_REROLL_ALL": {
        const newSeed = Math.floor(rng() * 1_000_000_000);
        const volatileCount = Number(card.params.volatileCount ?? 3);
        const durationMs = Number(card.params.durationMs ?? 12000);
        for (const p of allPlayers) {
          const oldTop = p.board.reduce((top, t) => Math.max(top, t.flightSeq ?? 0), 0);
          p.board = generateBoard(newSeed, room.config.chaosLevel, room.config.ruleset, boardSize(p.board));
          stampMotion(p.board, p.board.map((t) => t.index), flavorForCard(card) ?? "CATACLYSM", oldTop);
          applyTileStatuses(p, "VOLATILE", volatileCount, durationMs, now, rng);
          p.shuffleSeq += 1;
          refreshHints(p, now);
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL CHAOS! ${caster.name} triggered Cataclysmic Shake!`, card.description, now);
        break;
      }

      case "GLOBAL_STATUS": {
        const status = card.params.status as PlayerStatusEffectType;
        const durationMs = Number(card.params.durationMs ?? 10000);
        const label = String(card.params.label ?? card.name);
        const isDebuff = status === "ZERO_GRAVITY" || status === "CAROUSEL_90";
        for (const p of allPlayers) {
          addStatusEffect(p, {
            type: status,
            label,
            isDebuff,
            expiresAt: now + durationMs,
          });
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL FIELD! ${caster.name} activated ${card.name}!`, card.description, now);
        break;
      }

      case "GLOBAL_ROTATE_TRAYS": {
        if (allPlayers.length > 1) {
          const boards = allPlayers.map((p) => p.board);
          // each seat's cubes have already shown the flights of their own tray, so the new number must beat every tray at the table
          const top = boards.reduce((m, b) => b.reduce((mm, t) => Math.max(mm, t.flightSeq ?? 0), m), 0);
          for (let i = 0; i < allPlayers.length; i++) {
            const handed = boards[(i + 1) % allPlayers.length];
            allPlayers[i].board = handed;
            // every cube fades in on the tray it is handed (the card's own dimension-hop look)
            stampMotion(handed, handed.map((t) => t.index), flavorForCard(card) ?? "DIMENSION", top);
          }
        } else {
          // Solo fallback: the tray just re-shuffles
          caster.board = scrambleBoardTiles(caster.board, rng, flavorForCard(card));
        }
        for (const p of allPlayers) {
          p.shuffleSeq += 1;
          refreshHints(p, now);
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL CHAOS! Dimensional Swap passed every tray one seat left!`, card.description, now);
        break;
      }

      case "GLOBAL_GOLD_RUSH": {
        const count = Number(card.params.count ?? 6);
        for (const p of allPlayers) {
          const picks = shuffleArray(p.board, rng).slice(0, count);
          for (const t of picks) {
            t.special = rng() < 0.55 ? "2W" : "WILD";
            clearTempSpecial(t);
            t.status = null;
          }
          stampMotion(p.board, picks.map((t) => t.index), flavorForCard(card) ?? "GOLD");
          const rainMs = Number(card.params.rainMs ?? 0);
          if (rainMs > 0) {
            addStatusEffect(p, {
              type: "WILD_RAIN",
              label: "Wild Rain",
              isDebuff: false,
              expiresAt: now + rainMs,
              value: Number(card.params.maxWilds ?? 3),
            });
          }
          refreshHints(p, now);
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL BLESSING! Golden Age gilded every board!`, card.description, now);
        break;
      }

      case "GLOBAL_LOTTERY": {
        const winnerPts = Number(card.params.winnerPts ?? 70);
        const consolation = Number(card.params.consolation ?? 10);
        const winner = allPlayers[Math.floor(rng() * allPlayers.length)];
        for (const p of allPlayers) {
          p.score += p.id === winner.id ? winnerPts : consolation;
          const def = drawRandomCardDefinition({ hasOpponents, boardOnly, rng });
          giveCardToPlayer(p, def, now, boardOnly);
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL LOTTERY! ${winner.name} drew the winning ticket (+${winnerPts} pts)!`, card.description, now);
        break;
      }

      case "GLOBAL_EQUILIBRIUM": {
        const ratio = Number(card.params.pullRatio ?? 0.2);
        const avg =
          allPlayers.reduce((s, p) => s + p.score, 0) / Math.max(1, allPlayers.length);
        for (const p of allPlayers) {
          p.score = Math.max(0, Math.round(p.score + (avg - p.score) * ratio));
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL SINGULARITY! Black Hole Equilibrium shifted all scores!`, card.description, now);
        break;
      }

      case "GLOBAL_SUPERNOVA": {
        const highRunes: SpecialTileType[] = ["2W", "3L", "WILD", "VOLT", "RUNE"];
        for (const p of allPlayers) {
          const picks = shuffleArray(p.board, rng).slice(0, 6);
          for (const t of picks) {
            t.special = highRunes[Math.floor(rng() * highRunes.length)];
            t.status = null;
          }
          const ultra = drawRandomCardDefinition({ minRarity: 4, hasOpponents, boardOnly, rng });
          giveCardToPlayer(p, ultra, now, boardOnly);
          addStatusEffect(p, {
            type: "DOUBLE_SCORE",
            label: "Supernova 2x",
            isDebuff: false,
            expiresAt: now + 10000,
          });
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `CARD #100 - ARCANE SUPERNOVA ERUPTED!`, card.description, now);
        break;
      }

      // ==================== CHAOS RELICS (#101-#200): board changes and visual mayhem, never score ====================
      case "CHAOS_BOARD_OP": {
        const op = card.params.op as ChaosBoardOp;
        const global = card.targetScope === "GLOBAL_ALL";
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const p of global ? allPlayers : getOpponents(room, caster.id)) {
          if (!global && interceptHostileSpell(room, caster, p, card, hooks, recursionDepth)) continue;
          const before = p.board;
          p.board = applyBoardOp(before, op, rng, {
            count: card.params.count === undefined ? undefined : Number(card.params.count),
            flavor: flavorForCard(card),
          });
          p.shuffleSeq += 1; // the whole tray tumbles so everyone watches the letters land
          refreshHints(p, now);
          if (sampleTiles.length === 0) sampleTiles = changedTiles(before, p.board);
          hitIds.push(p.id);
        }
        if (!global && hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(
          hooks,
          caster,
          global ? allPlayers.map((p) => p.id) : hitIds,
          card,
          global
            ? `GLOBAL CHAOS! ${caster.name} cast ${card.name}!`
            : `${caster.name} cast ${card.name} on ALL rivals!`,
          card.description,
          now,
          sampleTiles
        );
        break;
      }

      case "CHAOS_NAME_BOARD": {
        const mode = String(card.params.mode ?? "CASTER");
        const durationMs = Number(card.params.durationMs ?? 8000);
        const label = String(card.params.label ?? card.name);
        const global = card.targetScope === "GLOBAL_ALL";
        const seats = room.playerOrder
          .map((id) => room.players.get(id))
          .filter((p): p is ServerPlayer => Boolean(p));
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const p of global ? allPlayers : getOpponents(room, caster.id)) {
          if (!global && interceptHostileSpell(room, caster, p, card, hooks, recursionDepth)) continue;
          let text = caster.name;
          if (mode === "TEXT") text = String(card.params.text ?? caster.name);
          else if (mode === "BACKWARDS") text = [...lettersOnly(caster.name)].reverse().join("");
          else if (mode === "OWN") text = p.name;
          else if (mode === "NEXT") {
            const seat = seats.findIndex((q) => q.id === p.id);
            text = seats[(seat + 1) % seats.length]?.name ?? p.name;
          } else if (mode === "ALL") text = seats.map((q) => q.name).join("");
          const changed = rewriteLetters(p.board, repeatText(text), now, durationMs, flavorForCard(card));
          addStatusEffect(p, { type: "LETTERS_REWRITTEN", label, isDebuff: true, expiresAt: now + durationMs });
          refreshHints(p, now);
          if (sampleTiles.length === 0) sampleTiles = changed;
          hitIds.push(p.id);
        }
        if (!global && hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(
          hooks,
          caster,
          global ? allPlayers.map((p) => p.id) : hitIds,
          card,
          global
            ? `GLOBAL CHAOS! ${caster.name} cast ${card.name}!`
            : `${caster.name} cast ${card.name} on ALL rivals!`,
          card.description,
          now,
          sampleTiles
        );
        break;
      }

      case "CHAOS_RESIZE": {
        const durationMs = Number(card.params.durationMs ?? 9000);
        const stepMs = Number(card.params.stepMs ?? 0);
        const sizes =
          card.params.sizes !== undefined
            ? String(card.params.sizes)
                .split(",")
                .map((n) => Number(n))
                .filter((n) => Number.isFinite(n))
            : [];
        const global = card.targetScope === "GLOBAL_ALL";
        const hitIds: string[] = [];
        for (const p of global ? allPlayers : getOpponents(room, caster.id)) {
          if (!global && interceptHostileSpell(room, caster, p, card, hooks, recursionDepth)) continue;
          const current = boardSize(p.board);
          let size = Number(card.params.size ?? 3);
          if (sizes.length > 0) {
            size = sizes[0];
          } else if (card.params.size === "random") {
            const options: number[] = [];
            for (let n = MIN_BOARD_SIZE; n <= MAX_BOARD_SIZE; n++) {
              if (n !== current && n !== DEFAULT_BOARD_SIZE) options.push(n);
            }
            size = options[Math.floor(rng() * options.length)];
          }
          size = Math.max(MIN_BOARD_SIZE, Math.min(MAX_BOARD_SIZE, Math.round(size)));
          p.board = resizeBoard(p.board, size, rng, flavorForCard(card));
          p.shuffleSeq += 1;
          addStatusEffect(p, {
            type: "BOARD_RESIZED",
            label: `${card.name} ${size}x${size}`,
            isDebuff: true,
            expiresAt: now + durationMs,
            value: size,
            motion: flavorForCard(card),
            sizes: sizes.length > 1 ? sizes : undefined,
            step: 0,
            stepMs: sizes.length > 1 && stepMs > 0 ? stepMs : undefined,
            nextAt: sizes.length > 1 && stepMs > 0 ? now + stepMs : undefined,
          });
          refreshHints(p, now);
          hooks.notifyClearInput(p.id, `${card.name} changed the size of your tray!`);
          hitIds.push(p.id);
        }
        if (!global && hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(
          hooks,
          caster,
          global ? allPlayers.map((p) => p.id) : hitIds,
          card,
          global
            ? `GLOBAL CHAOS! ${caster.name} cast ${card.name}!`
            : `${caster.name} cast ${card.name} on ALL rivals!`,
          card.description,
          now
        );
        break;
      }

      case "CHAOS_REWRITE": {
        const kind = String(card.params.kind);
        const ratio = Number(card.params.ratio ?? 0.5);
        const durationMs = Number(card.params.durationMs ?? 7000);
        const label = String(card.params.label ?? card.name);
        const global = card.targetScope === "GLOBAL_ALL";
        const hitIds: string[] = [];
        let sampleTiles: number[] = [];
        for (const p of global ? allPlayers : getOpponents(room, caster.id)) {
          if (!global && interceptHostileSpell(room, caster, p, card, hooks, recursionDepth)) continue;
          const chosen = new Map<number, string>();
          const isVowelTile = (t: BoardTile) => (VOWELS as readonly string[]).includes(t.letter);
          if (kind === "CONSONANT_STORM") {
            const vowels = shuffleArray(p.board.filter(isVowelTile), rng);
            const take = Math.ceil(vowels.length * ratio);
            for (const t of vowels.slice(0, take)) chosen.set(t.index, randomConsonant(rng));
          } else if (kind === "VOWEL_FLOOD") {
            const consonants = shuffleArray(p.board.filter((t) => !isVowelTile(t)), rng);
            const take = Math.ceil(consonants.length * ratio);
            for (const t of consonants.slice(0, take)) chosen.set(t.index, randomVowel(rng));
          } else if (kind === "CAESAR") {
            for (const t of p.board) chosen.set(t.index, nextLetter(t.letter));
          } else if (kind === "MIRROR_COPY") {
            const pick = mirrorCopyPick(p.board);
            p.board.forEach((t, i) => {
              const letter = pick(t, i);
              if (letter !== null) chosen.set(i, letter);
            });
          } else {
            const take = Math.ceil(p.board.length * ratio);
            const echo = card.params.letter !== undefined ? String(card.params.letter) : "AEIOSTRN"[Math.floor(rng() * 8)];
            for (const t of shuffleArray(p.board, rng).slice(0, take)) {
              chosen.set(t.index, kind === "HARSH_RAIN" ? harshLetter(rng) : echo);
            }
          }
          const changed = rewriteLetters(p.board, (_t, i) => chosen.get(i) ?? null, now, durationMs, flavorForCard(card));
          addStatusEffect(p, { type: "LETTERS_REWRITTEN", label, isDebuff: true, expiresAt: now + durationMs });
          refreshHints(p, now);
          if (sampleTiles.length === 0) sampleTiles = changed;
          hitIds.push(p.id);
        }
        if (!global && hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(
          hooks,
          caster,
          hitIds,
          card,
          global ? `GLOBAL CHAOS! ${caster.name} cast ${card.name}!` : `${caster.name} cast ${card.name} on ALL rivals!`,
          card.description,
          now,
          sampleTiles
        );
        break;
      }

      case "CHAOS_SPECIALS": {
        const special = card.params.special as SpecialTileType;
        const durationMs = Number(card.params.durationMs ?? 9000);
        let count = Number(card.params.count ?? 6);
        if (special === "PORTAL" && count % 2 === 1) count += 1; // portals come in linked pairs
        let sampleTiles: number[] = [];
        for (const p of allPlayers) {
          const pool = shuffleArray(
            p.board.filter((t) => t.special === "none" && !isTileLocked(t, now)),
            rng
          );
          const picks = pool.slice(0, special === "PORTAL" ? Math.min(count, pool.length - (pool.length % 2)) : count);
          for (const t of picks) {
            t.special = special;
            t.specialExpiresAt = now + durationMs;
          }
          stampMotion(p.board, picks.map((t) => t.index), flavorForCard(card) ?? "PORTAL_PARTY");
          refreshHints(p, now);
          if (sampleTiles.length === 0) sampleTiles = picks.map((t) => t.index);
        }
        emitCast(hooks, caster, allPlayers.map((p) => p.id), card, `GLOBAL CHAOS! ${caster.name} cast ${card.name}!`, card.description, now, sampleTiles);
        break;
      }

      case "CHAOS_STATUS": {
        const status = card.params.status as PlayerStatusEffectType;
        const durationMs = Number(card.params.durationMs ?? 9000);
        const stepMs = card.params.stepMs !== undefined ? Number(card.params.stepMs) : undefined;
        const label = String(card.params.label ?? card.name);
        const global = card.targetScope === "GLOBAL_ALL";
        const hitIds: string[] = [];
        for (const p of global ? allPlayers : getOpponents(room, caster.id)) {
          if (!global && interceptHostileSpell(room, caster, p, card, hooks, recursionDepth)) continue;
          addStatusEffect(p, {
            type: status,
            label,
            isDebuff: true,
            expiresAt: now + durationMs,
            stepMs,
            nextAt: stepMs ? now + stepMs : undefined,
            motion: flavorForCard(card),
          });
          hitIds.push(p.id);
        }
        if (!global && hitIds.length) caster.stats.cursesLanded += hitIds.length;
        emitCast(
          hooks,
          caster,
          global ? allPlayers.map((p) => p.id) : hitIds,
          card,
          global
            ? `GLOBAL CHAOS! ${caster.name} cast ${card.name}!`
            : `${caster.name} cast ${card.name} on ALL rivals!`,
          card.description,
          now
        );
        break;
      }

      default: {
        // Safety fallback (never hit: the all-cards unit test fails on any SYSTEM event)
        hooks.emitEvent({
          id: randomUUID().slice(0, 10),
          type: "SYSTEM",
          actorId: caster.id,
          actorName: caster.name,
          targetIds: [caster.id],
          cardId: card.id,
          vfxType: "NONE",
          headline: `UNHANDLED effect ${card.effectKey} on ${card.name}`,
          detail: card.description,
          timestamp: now,
        });
        break;
      }
    }
  };

  runOnce();
  if (doubleCast) {
    runOnce();
  }

  return { ok: true };
}

function emitCast(
  hooks: EffectHooks,
  caster: ServerPlayer,
  targetIds: string[],
  card: CardDefinition,
  headline: string,
  detail: string,
  now: number,
  affectedTiles?: number[]
) {
  hooks.emitEvent({
    id: randomUUID().slice(0, 10),
    type: "CARD_CAST",
    actorId: caster.id,
    actorName: caster.name,
    targetIds,
    cardId: card.id,
    vfxType: card.vfxType,
    affectedTiles: affectedTiles && affectedTiles.length > 0 ? affectedTiles : undefined,
    headline,
    detail,
    timestamp: now,
  });
}

// Keep unused import guard clean
export { HARSH_CONSONANTS };
