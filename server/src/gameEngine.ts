import { randomUUID } from "./ids.js";
import {
  calculateWordScore,
  CARD_MAP,
  cloneBoard,
  computeMatchAwards,
  drawRandomCardDefinition,
  FACTORY_DICE_5X5,
  findBestWordPath,
  generateBoard,
  scrambleBoardTiles,
  shuffleArray,
  solveBoardWords,
  validateExplicitPath,
  VOWELS,
  type BattleEvent,
  type BoardTile,
  type CardCastAck,
  type CardInstance,
  type MatchResults,
  type PlayerFinalSummary,
  type WordSubmitAck,
} from "@wordfactory/shared";
import { getDictionary } from "./dictionary.js";
import {
  addStatusEffect,
  applyTileStatuses,
  clearTempSpecial,
  consumeStatusCharge,
  executeCardEffect,
  giveCardToPlayer,
  hasActiveStatus,
  refreshHints,
} from "./effectEngine.js";
import {
  createEmptyStats,
  toPrivatePlayer,
  toPublicRoom,
  type ServerPlayer,
  type ServerRoom,
} from "./stateTypes.js";

export interface EngineCallbacks {
  broadcastRoom: (room: ServerRoom) => void;
  sendPrivate: (room: ServerRoom, player: ServerPlayer) => void;
  broadcastAllPrivates: (room: ServerRoom) => void;
  emitEvent: (room: ServerRoom, event: BattleEvent) => void;
  notifyClearInput: (room: ServerRoom, playerId: string, reason: string) => void;
  emitResults: (room: ServerRoom, results: MatchResults) => void;
  startBots: (room: ServerRoom) => void;
  stopBots: (room: ServerRoom) => void;
}

export function startMatch(
  room: ServerRoom,
  callbacks: EngineCallbacks,
  countdownMs = 3800
): void {
  stopRoomTimers(room, callbacks);

  const now = Date.now();
  room.seed = Math.floor(Math.random() * 2_000_000_000);
  room.initialBoard = generateBoard(room.seed, room.config.chaosLevel);
  room.lastResults = null;

  const hasOpponents = room.players.size > 1;

  for (const player of room.players.values()) {
    player.score = 0;
    player.combo = 0;
    player.comboExpiresAt = 0;
    player.surgeMeter = 0;
    player.board = cloneBoard(room.initialBoard);
    player.shuffleSeq += 1;
    player.hand = [];
    player.armedTrap = null;
    player.foundWords = [];
    player.foundWordSet = new Set();
    player.activeEffects = [];
    player.oracleHintPath = null;
    player.oracleHintWord = null;
    player.hintWords = [];
    player.stats = createEmptyStats();

    // Deal 1 starter card so players can duel with magic right away!
    const starter = drawRandomCardDefinition({
      wordLength: 4,
      combo: 1,
      hasOpponents,
    });
    giveCardToPlayer(player, starter, now);
  }

  if (countdownMs <= 0) {
    room.phase = "PLAYING";
    room.countdownEndsAt = null;
    room.matchEndsAt = now + room.config.durationSeconds * 1000;
    callbacks.startBots(room);
  } else {
    room.phase = "COUNTDOWN";
    room.countdownEndsAt = now + countdownMs;
    room.matchEndsAt = null;
  }

  callbacks.broadcastRoom(room);
  callbacks.broadcastAllPrivates(room);

  room.tickInterval = setInterval(() => {
    tickRoom(room, callbacks);
  }, 250);
}

export function stopRoomTimers(
  room: ServerRoom,
  callbacks: Pick<EngineCallbacks, "stopBots">
): void {
  if (room.tickInterval) {
    clearInterval(room.tickInterval);
    room.tickInterval = null;
  }
  callbacks.stopBots(room);
}

/**
 * Re-rolls a cube in place with a fresh letter (keeping the tray's vowel balance healthy) and
 * bumps `skyDropSeq` so every client plays the "new cube falls from the sky" animation.
 */
function rollFreshLetter(player: ServerPlayer, tile: BoardTile): void {
  const die = FACTORY_DICE_5X5[tile.index % FACTORY_DICE_5X5.length];
  const vowelCount = player.board.filter((t) =>
    (VOWELS as readonly string[]).includes(t.letter)
  ).length;
  tile.letter =
    vowelCount < 6
      ? VOWELS[Math.floor(Math.random() * VOWELS.length)]
      : die[Math.floor(Math.random() * die.length)];
  tile.special = Math.random() < 0.14 ? "2L" : "none";
  clearTempSpecial(tile);
  tile.skyDropSeq = (tile.skyDropSeq ?? 0) + 1;
}

/**
 * Chaos mode: every card a player receives is cast immediately at the current leader
 * (or armed, for traps). Cards stay in hand only while the player is Silenced, or when
 * a trap is already armed (a second trap waits so it never overwrites the first).
 */
function autoCastHand(room: ServerRoom, player: ServerPlayer, callbacks: EngineCallbacks): void {
  if (room.phase !== "PLAYING" || player.hand.length === 0) return;
  // Casting a card can hand out more cards (draw spells), so keep going until the hand settles.
  // The pass cap guarantees a card chain can never spin forever.
  for (let pass = 0; pass < 6; pass++) {
    if (hasActiveStatus(player, "SILENCED", Date.now())) return;
    let castAny = false;
    for (const inst of [...player.hand]) {
      const def = CARD_MAP.get(inst.cardId);
      if (!def) continue;
      if (def.targetScope === "TRAP" && player.armedTrap) continue;
      if (castCard(room, player.id, inst.instanceId, undefined, callbacks).ok) castAny = true;
    }
    if (!castAny) return;
  }
}

export function tickRoom(room: ServerRoom, callbacks: EngineCallbacks): void {
  const now = Date.now();

  if (room.phase === "COUNTDOWN") {
    if (room.countdownEndsAt && now >= room.countdownEndsAt) {
      room.phase = "PLAYING";
      room.countdownEndsAt = null;
      room.matchEndsAt = now + room.config.durationSeconds * 1000;
      callbacks.startBots(room);
      callbacks.broadcastRoom(room);
    }
    return;
  }

  if (room.phase !== "PLAYING") return;

  const remainingMs = room.matchEndsAt ? room.matchEndsAt - now : 0;
  let privateDirty = false;

  for (const player of room.players.values()) {
    // 0. Cards received (starter card, queued traps, cards held through a Silence) fire automatically
    autoCastHand(room, player, callbacks);

    // 1. Clean expired tile statuses & sky-drop fresh letters into 5s BLASTED craters!
    let skyDropped = false;
    for (const tile of player.board) {
      if (tile.status && tile.status.expiresAt <= now) {
        const wasBlasted = tile.status.type === "BLASTED";
        tile.status = null;
        if (wasBlasted) {
          rollFreshLetter(player, tile);
          skyDropped = true;
        }
        privateDirty = true;
      }
      // Card-made Cursed cubes are temporary: they fade back to plain cubes when their timer ends
      if (tile.specialExpiresAt !== undefined && tile.specialExpiresAt <= now) {
        if (tile.special === "CURSED") tile.special = "none";
        clearTempSpecial(tile);
        privateDirty = true;
      }
    }
    if (skyDropped) refreshHints(player, now);

    // 2. Clean expired player status effects
    const prevEffLen = player.activeEffects.length;
    player.activeEffects = player.activeEffects.filter((e) => e.expiresAt > now);
    if (player.activeEffects.length !== prevEffLen) {
      privateDirty = true;
    }

    // 3. Combo decay (with Combo Anchor & Phoenix Ward Trap check!)
    if (
      player.combo > 0 &&
      player.comboExpiresAt > 0 &&
      now >= player.comboExpiresAt &&
      !hasActiveStatus(player, "COMBO_ANCHOR", now)
    ) {
      const trapDef = player.armedTrap
        ? CARD_MAP.get(player.armedTrap.cardId)
        : undefined;
      if (trapDef?.effectKey === "TRAP_PHOENIX_WARD") {
        player.armedTrap = null;
        player.stats.trapsTriggered += 1;
        player.comboExpiresAt = now + 8000;
        const bonus = Number(trapDef.params.bonusScore ?? 35);
        player.score += bonus;
        privateDirty = true;
        callbacks.emitEvent(room, {
          id: randomUUID().slice(0, 10),
          type: "TRAP_TRIGGERED",
          actorId: player.id,
          actorName: player.name,
          targetIds: [player.id],
          trapCardId: trapDef.id,
          vfxType: "TRAP_FLIP",
          headline: `TRAP ACTIVATED! Phoenix Ward saved ${player.name}'s ${player.combo}x combo!`,
          detail: `Combo preserved & +${bonus} bonus pts!`,
          timestamp: now,
        });
      } else {
        player.combo = 0;
        player.comboExpiresAt = 0;
      }
    }

    // 4. Final Barrier Trap auto-triggers at <= 20s remaining
    if (remainingMs <= 20000 && remainingMs > 0 && player.armedTrap) {
      const trapDef = CARD_MAP.get(player.armedTrap.cardId);
      if (trapDef?.effectKey === "TRAP_FINAL_BARRIER") {
        player.armedTrap = null;
        player.stats.trapsTriggered += 1;
        addStatusEffect(player, {
          type: "FINAL_BARRIER",
          label: "Final Barrier 1.5x",
          isDebuff: false,
          expiresAt: now + 22000,
        });
        privateDirty = true;
        callbacks.emitEvent(room, {
          id: randomUUID().slice(0, 10),
          type: "TRAP_TRIGGERED",
          actorId: player.id,
          actorName: player.name,
          targetIds: [player.id],
          trapCardId: trapDef.id,
          vfxType: "SUPERNOVA",
          headline: `TRAP ACTIVATED! ${player.name} raised Final Barrier!`,
          detail: "Immune to all curses & 1.5x score until the buzzer!",
          timestamp: now,
        });
      }
    }
  }

  if (remainingMs <= 0) {
    finishMatch(room, callbacks);
    return;
  }

  callbacks.broadcastRoom(room);
  if (privateDirty) {
    callbacks.broadcastAllPrivates(room);
  }
}

export function submitWord(
  room: ServerRoom,
  playerId: string,
  rawWord: string,
  explicitPath: number[] | undefined,
  callbacks: EngineCallbacks
): WordSubmitAck {
  if (room.phase !== "PLAYING") {
    return { ok: false, reason: "NOT_PLAYING" };
  }
  const player = room.players.get(playerId);
  if (!player) return { ok: false, reason: "INVALID" };

  const now = Date.now();
  const word = rawWord.trim().toUpperCase().replace(/[^A-Z]/g, "");
  const allowTwo = hasActiveStatus(player, "ALLOW_TWO_LETTER", now);
  const minLen = allowTwo ? 2 : room.config.minWordLength;

  if (word.length < minLen) {
    return { ok: false, reason: "TOO_SHORT" };
  }

  if (
    hasActiveStatus(player, "VOWEL_BAN", now) &&
    (VOWELS as readonly string[]).includes(word[0])
  ) {
    return { ok: false, reason: "VOWEL_BANNED" };
  }

  if (player.foundWordSet.has(word)) {
    return { ok: false, reason: "ALREADY_FOUND" };
  }

  const dict = getDictionary();
  if (!dict.isValidWord(word, minLen)) {
    return { ok: false, reason: "NOT_IN_DICTIONARY" };
  }

  const allowQuantumSkip = hasActiveStatus(player, "QUANTUM_LEAP", now);
  let resolvedPath: number[] | null = null;
  let usedSkip = false;

  if (
    explicitPath &&
    explicitPath.length > 0 &&
    validateExplicitPath(player.board, explicitPath, word, {
      allowQuantumSkip,
      now,
    })
  ) {
    resolvedPath = explicitPath;
    // Detect if explicit path required a non-adjacent skip
    const normalValid = validateExplicitPath(player.board, explicitPath, word, {
      allowQuantumSkip: false,
      now,
    });
    usedSkip = !normalValid;
  } else {
    const best = findBestWordPath(player.board, word, {
      allowQuantumSkip,
      now,
    });
    if (best) {
      resolvedPath = best.path;
      usedSkip = best.usedQuantumSkip;
    }
  }

  if (!resolvedPath) {
    return { ok: false, reason: "NOT_ON_BOARD" };
  }

  // Track who held 1st place BEFORE this score for Vengeance Rune trap!
  const prevLeader = getCurrentLeader(room);

  // Update combo streak
  const comboWindowMs = hasActiveStatus(player, "HYPER_FRENZY", now)
    ? 3200
    : hasActiveStatus(player, "EXTENDED_COMBO_WINDOW", now)
    ? 12000
    : 6500;

  if (
    player.combo > 0 &&
    (player.comboExpiresAt > now || hasActiveStatus(player, "COMBO_ANCHOR", now))
  ) {
    player.combo += 1;
  } else {
    player.combo = 1;
  }
  player.comboExpiresAt = now + comboWindowMs;
  player.stats.maxCombo = Math.max(player.stats.maxCombo, player.combo);

  // Calculate points
  const calc = calculateWordScore({
    word,
    board: player.board,
    path: resolvedPath,
    combo: player.combo,
    activeEffects: player.activeEffects,
    now,
  });

  // Consume single-word buffs/debuffs
  if (usedSkip) consumeStatusCharge(player, "QUANTUM_LEAP", now);
  consumeStatusCharge(player, "MIDAS_NEXT", now);
  consumeStatusCharge(player, "TWIN_ECHO", now);
  consumeStatusCharge(player, "HEAVY_TAX", now);

  // Coin Rush: each word flips a coin, 2.5x on heads and half on tails
  if (consumeStatusCharge(player, "GAMBLE_RUSH", now) && calc.points > 0) {
    const heads = Math.random() < 0.5;
    calc.points = Math.round(calc.points * (heads ? 2.5 : 0.5));
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "SPECIAL_TILE",
      actorId: player.id,
      actorName: player.name,
      targetIds: [player.id],
      vfxType: "GOLD_BEAM",
      headline: heads
        ? `HEADS! ${player.name}'s coin doubled "${word}" up to +${calc.points} pts!`
        : `TAILS! ${player.name}'s coin halved "${word}" to +${calc.points} pts.`,
      detail: "Coin Rush flips every word: 2.5x on heads, half on tails.",
      timestamp: now,
    });
  }

  // Check Word Leech debuff
  const leech = consumeStatusCharge(player, "WORD_LEECH", now);
  if (leech?.sourcePlayerId && calc.points > 0) {
    const leecher = room.players.get(leech.sourcePlayerId);
    if (leecher) {
      const share = Math.round(calc.points * 0.5);
      leecher.score += share;
      callbacks.emitEvent(room, {
        id: randomUUID().slice(0, 10),
        type: "SPECIAL_TILE",
        actorId: leecher.id,
        actorName: leecher.name,
        targetIds: [leecher.id, player.id],
        vfxType: "VORTEX",
        headline: `${leecher.name} leeched +${share} pts from ${player.name}'s "${word}"!`,
        detail: "Word Leech siphoned half the forged score.",
        timestamp: now,
      });
    }
  }

  player.score = Math.max(0, player.score + calc.points);
  player.foundWordSet.add(word);
  player.foundWords.push({
    word,
    points: calc.points,
    path: resolvedPath,
    timestamp: now,
    specialsUsed: calc.specialsUsed,
  });

  // Clear oracle/whisper hint if solved
  if (player.oracleHintWord === word) {
    player.oracleHintPath = null;
    player.oracleHintWord = null;
  }
  if (player.hintWords.includes(word)) {
    player.hintWords = player.hintWords.filter((w) => w !== word);
  }

  // Update stats
  player.stats.wordsFound += 1;
  if (word.length > player.stats.longestWord.length) {
    player.stats.longestWord = word;
  }
  if (calc.points > player.stats.bestWordScore) {
    player.stats.bestWordScore = calc.points;
    player.stats.bestWord = word;
  }

  // Check Exploding Cubes when used (VOLATILE armed bombs + EMBER special cubes -> 5s BLASTED crater -> Sky-Drop refill!)
  const explodedIndices: number[] = [];
  for (const tileIdx of resolvedPath) {
    const t = player.board[tileIdx];
    if (!t) continue;
    const isVolatile = t.status?.type === "VOLATILE" && t.status.expiresAt > now;
    const isEmber = t.special === "EMBER";
    if (isVolatile || isEmber) {
      t.status = { type: "BLASTED", expiresAt: now + 5000 };
      if (isEmber) t.special = "none";
      explodedIndices.push(tileIdx);
    }
  }
  if (explodedIndices.length > 0) {
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "SPECIAL_TILE",
      actorId: player.id,
      actorName: player.name,
      targetIds: [player.id],
      vfxType: "EXPLOSION",
      affectedTiles: explodedIndices,
      headline: `BOOM! "${word}" detonated ${explodedIndices.length} cube${explodedIndices.length > 1 ? "s" : ""}!`,
      detail: "Fresh letter cubes will drop from the sky in 5 seconds!",
      timestamp: now,
    });
  }

  // Wild cubes ("?") work exactly once: after they are forged into a word they are swapped for a
  // fresh cube that drops in from the sky (crater cubes already refill on their own timer).
  const spentWilds: number[] = [];
  for (const tileIdx of resolvedPath) {
    const t = player.board[tileIdx];
    if (!t || t.special !== "WILD") continue;
    t.special = "none";
    spentWilds.push(tileIdx);
    if (t.status?.type !== "BLASTED") rollFreshLetter(player, t);
  }
  // Wild Rain: while it lasts, every word forged drops one more Wild (?) cube onto the tray (up to its cap)
  const rain = player.activeEffects.find((e) => e.type === "WILD_RAIN" && e.expiresAt > now);
  let rainedWild = false;
  if (rain) {
    const cap = rain.value ?? 4;
    const wilds = player.board.filter((t) => t.special === "WILD").length;
    if (wilds < cap) {
      const spot = shuffleArray(
        player.board.filter((t) => t.special === "none" && !t.status),
        Math.random
      )[0];
      if (spot) {
        spot.special = "WILD";
        rainedWild = true;
      }
    }
  }
  // Crater cubes and spent wilds change the tray, so re-solve any active hints against the new letters.
  if (explodedIndices.length > 0 || spentWilds.length > 0 || rainedWild) {
    refreshHints(player, now);
  }

  // Check Special Cube triggers
  const opponents = getOpponents(room, player.id);
  const leaderOpp = opponents.sort((a, b) => b.score - a.score)[0];

  if (calc.emberTriggered && leaderOpp) {
    const hit = applyTileStatuses(leaderOpp, "VOLATILE", 2, 10000, now, Math.random);
    player.stats.distractionsSent += 1;
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "SPECIAL_TILE",
      actorId: player.id,
      actorName: player.name,
      targetIds: [leaderOpp.id],
      vfxType: "METEOR",
      affectedTiles: hit,
      headline: `${player.name}'s Ember Cube rigged ${leaderOpp.name}'s tray!`,
      detail: `"${word}" armed ${hit.length} explosive Volatile cubes on ${leaderOpp.name}'s board!`,
      timestamp: now,
    });
  }

  if (calc.frostTriggered && leaderOpp) {
    const hit = applyTileStatuses(leaderOpp, "FROZEN", 1, 3500, now, Math.random);
    player.stats.distractionsSent += 1;
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "SPECIAL_TILE",
      actorId: player.id,
      actorName: player.name,
      targetIds: [leaderOpp.id],
      vfxType: "FROST_NOVA",
      affectedTiles: hit,
      headline: `${player.name}'s Frost Cube chilled ${leaderOpp.name}!`,
      detail: `Froze a cube on ${leaderOpp.name}'s 3D tray!`,
      timestamp: now,
    });
  }

  if (calc.cursedBackfire) {
    player.shuffleSeq += 1;
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "SPECIAL_TILE",
      actorId: player.id,
      actorName: player.name,
      targetIds: [player.id],
      vfxType: "QUAKE",
      headline: `Cursed Cube backfired on ${player.name}!`,
      detail: "Short 3-letter words trigger the Cursed Cube tremor!",
      timestamp: now,
    });
  }

  // Check Bounty Snare trap on opponents for 6+ letter words
  if (word.length >= 6 && calc.points > 0) {
    for (const opp of opponents) {
      if (opp.armedTrap) {
        const trapDef = CARD_MAP.get(opp.armedTrap.cardId);
        if (trapDef?.effectKey === "TRAP_BOUNTY_SNARE") {
          opp.armedTrap = null;
          opp.stats.trapsTriggered += 1;
          const share = Math.round(calc.points * Number(trapDef.params.ratio ?? 0.65));
          opp.score += share;
          callbacks.emitEvent(room, {
            id: randomUUID().slice(0, 10),
            type: "TRAP_TRIGGERED",
            actorId: opp.id,
            actorName: opp.name,
            targetIds: [opp.id, player.id],
            trapCardId: trapDef.id,
            vfxType: "TRAP_FLIP",
            headline: `TRAP ACTIVATED! ${opp.name}'s Bounty Snare claimed +${share} pts!`,
            detail: `Copied 65% of ${player.name}'s masterpiece "${word}"!`,
            timestamp: now,
          });
        }
      }
    }
  }

  // Check Vengeance Rune trap if player just overtook prevLeader for #1!
  if (
    prevLeader &&
    prevLeader.id !== player.id &&
    player.score > prevLeader.score &&
    prevLeader.armedTrap
  ) {
    const trapDef = CARD_MAP.get(prevLeader.armedTrap.cardId);
    if (trapDef?.effectKey === "TRAP_VENGEANCE") {
      prevLeader.armedTrap = null;
      prevLeader.stats.trapsTriggered += 1;
      const bonus = Number(trapDef.params.bonusScore ?? 55);
      prevLeader.score += bonus;
      // Grant 2 Wilds on random cubes
      const normalTiles = shuffleArray(
        prevLeader.board.filter((t) => t.special !== "WILD"),
        Math.random
      ).slice(0, 2);
      for (const t of normalTiles) {
        t.special = "WILD";
        clearTempSpecial(t);
      }
      refreshHints(prevLeader, now);
      callbacks.emitEvent(room, {
        id: randomUUID().slice(0, 10),
        type: "TRAP_TRIGGERED",
        actorId: prevLeader.id,
        actorName: prevLeader.name,
        targetIds: [prevLeader.id],
        trapCardId: trapDef.id,
        vfxType: "GOLD_BEAM",
        headline: `TRAP ACTIVATED! ${prevLeader.name}'s Vengeance Rune fired!`,
        detail: `Overtaken for 1st place - reclaimed +${bonus} pts & 2 Wild (?) cubes!`,
        timestamp: now,
      });
    }
  }

  // Combo Distraction Surge Meter!
  player.surgeMeter = Math.min(100, player.surgeMeter + calc.surgeGain);
  if (player.surgeMeter >= 100 && opponents.length > 0) {
    player.surgeMeter = 0;
    triggerComboDistraction(room, player, opponents, now, callbacks);
  }

  // Draw random Yu-Gi-Oh Magic Card (+ bonus from RUNE tiles)
  const hasOpponents = room.players.size > 1;
  // Card Rot (card 053) blocks the draw for the next words it has charges left for
  const rotted = Boolean(consumeStatusCharge(player, "CARD_ROT", now));
  const totalDraws = rotted ? 0 : 1 + calc.bonusCardDraws;
  let primaryDrawn: CardInstance | null = null;
  let totalHandFullBonus = 0;

  for (let d = 0; d < totalDraws; d++) {
    const def = drawRandomCardDefinition({
      wordLength: word.length,
      combo: player.combo,
      minRarity: calc.guaranteedRarePlus ? 2 : 1,
      hasOpponents,
    });
    const { added, handFullBonus } = giveCardToPlayer(player, def, now);
    if (d === 0) primaryDrawn = added;
    totalHandFullBonus += handFullBonus;
  }

  // Chaos: the cards just drawn fire right now
  autoCastHand(room, player, callbacks);

  callbacks.broadcastRoom(room);
  callbacks.broadcastAllPrivates(room);

  return {
    ok: true,
    word,
    points: calc.points,
    combo: player.combo,
    path: resolvedPath,
    drawnCard: primaryDrawn,
    handFullBonus: totalHandFullBonus,
  };
}

function triggerComboDistraction(
  room: ServerRoom,
  actor: ServerPlayer,
  opponents: ServerPlayer[],
  now: number,
  callbacks: EngineCallbacks
): void {
  const leader = [...opponents].sort((a, b) => b.score - a.score)[0];
  if (!leader) return;
  actor.stats.distractionsSent += 1;

  if (actor.combo >= 6) {
    // Tier 3: Factory Overload (All opponents shake + siphon 15 from leader)
    for (const opp of opponents) {
      opp.board = scrambleBoardTiles(opp.board);
      opp.shuffleSeq += 1;
      refreshHints(opp, now);
    }
    const take = Math.min(15, leader.score);
    leader.score -= take;
    actor.score += take;
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "COMBO_DISTRACTION",
      actorId: actor.id,
      actorName: actor.name,
      targetIds: opponents.map((o) => o.id),
      vfxType: "QUAKE",
      headline: `FACTORY OVERLOAD! ${actor.name}'s ${actor.combo}x combo shook ALL rivals!`,
      detail: `All rival boards scrambled & siphoned ${take} pts from ${leader.name}!`,
      timestamp: now,
    });
  } else if (actor.combo >= 4) {
    // Tier 2: Arcane Mist on leader
    addStatusEffect(leader, {
      type: "FOG_SCREEN",
      label: "Combo Mist",
      isDebuff: true,
      expiresAt: now + 5000,
    });
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "COMBO_DISTRACTION",
      actorId: actor.id,
      actorName: actor.name,
      targetIds: [leader.id],
      vfxType: "FOG",
      headline: `COMBO SURGE! ${actor.name} fogged ${leader.name}'s tray!`,
      detail: `${actor.combo}x Streak sent drifting arcane mist onto 1st place!`,
      timestamp: now,
    });
  } else {
    // Tier 1: Lightning Glitch Sparks on leader
    const hit = applyTileStatuses(leader, "GLITCHED", 4, 4500, now, Math.random);
    callbacks.emitEvent(room, {
      id: randomUUID().slice(0, 10),
      type: "COMBO_DISTRACTION",
      actorId: actor.id,
      actorName: actor.name,
      targetIds: [leader.id],
      vfxType: "LIGHTNING",
      affectedTiles: hit,
      headline: `COMBO LIGHTNING! ${actor.name} glitched ${leader.name}'s cubes!`,
      detail: `Full Surge Meter unleashed lightning bolts onto ${leader.name}!`,
      timestamp: now,
    });
  }
}

export function castCard(
  room: ServerRoom,
  playerId: string,
  instanceId: string,
  targetPlayerId: string | undefined,
  callbacks: EngineCallbacks
): CardCastAck {
  if (room.phase !== "PLAYING") {
    return { ok: false, reason: "Match is not active." };
  }
  const player = room.players.get(playerId);
  if (!player) return { ok: false, reason: "Player not found." };

  const now = Date.now();
  if (hasActiveStatus(player, "SILENCED", now)) {
    return { ok: false, reason: "You are Silenced - cannot cast cards!" };
  }

  const cardIdx = player.hand.findIndex((c) => c.instanceId === instanceId);
  if (cardIdx === -1) {
    return { ok: false, reason: "Card not in hand." };
  }

  const pending = CARD_MAP.get(player.hand[cardIdx].cardId);
  if (pending?.targetScope === "TRAP" && player.armedTrap) {
    return { ok: false, reason: "A trap is already set. It must spring first." };
  }

  const [cardInstance] = player.hand.splice(cardIdx, 1);
  const cardDef = CARD_MAP.get(cardInstance.cardId);
  if (!cardDef) {
    return { ok: false, reason: "Unknown card." };
  }

  player.stats.magicCast += 1;

  executeCardEffect(room, player, cardDef, targetPlayerId, {
    emitEvent: (ev) => callbacks.emitEvent(room, ev),
    notifyClearInput: (pid, reason) =>
      callbacks.notifyClearInput(room, pid, reason),
    now,
  });

  callbacks.broadcastRoom(room);
  callbacks.broadcastAllPrivates(room);

  return { ok: true, cardId: cardDef.id };
}

export function finishMatch(
  room: ServerRoom,
  callbacks: EngineCallbacks
): MatchResults {
  stopRoomTimers(room, callbacks);
  room.phase = "FINISHED";
  room.matchEndsAt = Date.now();

  const sortedPlayers = Array.from(room.players.values()).sort(
    (a, b) =>
      b.score - a.score ||
      b.stats.bestWordScore - a.stats.bestWordScore ||
      b.stats.wordsFound - a.stats.wordsFound
  );

  const rankings: PlayerFinalSummary[] = sortedPlayers.map((p, idx) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    isBot: p.isBot,
    rank: idx + 1,
    score: p.score,
    stats: { ...p.stats },
    words: [...p.foundWords].sort((a, b) => b.points - a.points),
  }));

  const allFoundSet = new Set<string>();
  for (const p of room.players.values()) {
    for (const w of p.foundWordSet) {
      allFoundSet.add(w);
    }
  }

  const dict = getDictionary();
  const missedWords = solveBoardWords(room.initialBoard, dict.trie, {
    minLength: Math.max(4, room.config.minWordLength),
    maxLength: 10,
    maxResults: 8,
    excludeWords: allFoundSet,
  });

  const awards = computeMatchAwards(rankings);

  const results: MatchResults = {
    roomCode: room.code,
    rankings,
    awards,
    missedWords,
    initialBoard: room.initialBoard,
    durationSeconds: room.config.durationSeconds,
  };

  room.lastResults = results;
  callbacks.broadcastRoom(room);
  callbacks.emitResults(room, results);
  return results;
}

function getOpponents(room: ServerRoom, actorId: string): ServerPlayer[] {
  return room.playerOrder
    .map((id) => room.players.get(id))
    .filter((p): p is ServerPlayer => Boolean(p && p.id !== actorId));
}

function getCurrentLeader(room: ServerRoom): ServerPlayer | undefined {
  return Array.from(room.players.values()).sort((a, b) => b.score - a.score)[0];
}

export { toPrivatePlayer, toPublicRoom };
