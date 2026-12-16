import type { AwardBadge, PlayerFinalSummary } from "./types.js";

export function computeMatchAwards(
  rankings: PlayerFinalSummary[]
): AwardBadge[] {
  if (!rankings.length) return [];
  const awards: AwardBadge[] = [];

  // 1. MVP (Highest Score — always awarded)
  const mvp = rankings[0];
  awards.push({
    id: "mvp",
    title: "Grand Wordsmith MVP",
    subtitle: "Highest total score in the factory",
    icon: "crown",
    playerId: mvp.id,
    playerName: mvp.name,
    avatar: mvp.avatar,
    statValue: `${mvp.score.toLocaleString()} pts`,
    tier: "MVP",
  });

  // 2. Archmage (Most Magic Cast)
  const archmage = [...rankings].sort(
    (a, b) => b.stats.magicCast - a.stats.magicCast || b.score - a.score
  )[0];
  if (archmage && archmage.stats.magicCast > 0) {
    awards.push({
      id: "archmage",
      title: "Archmage",
      subtitle: "Most magic cards unleashed",
      icon: "sparkles",
      playerId: archmage.id,
      playerName: archmage.name,
      avatar: archmage.avatar,
      statValue: `${archmage.stats.magicCast} cards`,
      tier: "GOLD",
    });
  }

  // 3. Master Saboteur (Most Curses & Distractions Landed)
  const saboteur = [...rankings].sort(
    (a, b) =>
      b.stats.cursesLanded +
      b.stats.distractionsSent -
      (a.stats.cursesLanded + a.stats.distractionsSent)
  )[0];
  const sabScore = saboteur
    ? saboteur.stats.cursesLanded + saboteur.stats.distractionsSent
    : 0;
  if (saboteur && sabScore > 0) {
    awards.push({
      id: "saboteur",
      title: "Master Saboteur",
      subtitle: "Most curses & distractions landed",
      icon: "flame",
      playerId: saboteur.id,
      playerName: saboteur.name,
      avatar: saboteur.avatar,
      statValue: `${sabScore} hits`,
      tier: "GOLD",
    });
  }

  // 4. Grand Lexicographer (Best Single Word)
  const lexicographer = [...rankings].sort(
    (a, b) =>
      b.stats.bestWordScore - a.stats.bestWordScore ||
      b.stats.longestWord.length - a.stats.longestWord.length
  )[0];
  if (lexicographer && lexicographer.stats.bestWord) {
    awards.push({
      id: "lexicographer",
      title: "Grand Lexicographer",
      subtitle: `Masterpiece: "${lexicographer.stats.bestWord}"`,
      icon: "scroll",
      playerId: lexicographer.id,
      playerName: lexicographer.name,
      avatar: lexicographer.avatar,
      statValue: `+${lexicographer.stats.bestWordScore} pts`,
      tier: "GOLD",
    });
  }

  // 5. Combo Demon (Highest Unbroken Streak)
  const comboDemon = [...rankings].sort(
    (a, b) => b.stats.maxCombo - a.stats.maxCombo || b.score - a.score
  )[0];
  if (comboDemon && comboDemon.stats.maxCombo >= 2) {
    awards.push({
      id: "combo_demon",
      title: "Combo Demon",
      subtitle: "Longest unbroken word streak",
      icon: "zap",
      playerId: comboDemon.id,
      playerName: comboDemon.name,
      avatar: comboDemon.avatar,
      statValue: `${comboDemon.stats.maxCombo}x streak`,
      tier: "SILVER",
    });
  }

  // 6. Speed Wordsmith (Most Valid Words Found)
  const speedster = [...rankings].sort(
    (a, b) => b.stats.wordsFound - a.stats.wordsFound || b.score - a.score
  )[0];
  if (speedster && speedster.stats.wordsFound > 0) {
    awards.push({
      id: "speed_demon",
      title: "Speed Wordsmith",
      subtitle: "Most verified words forged",
      icon: "gauge",
      playerId: speedster.id,
      playerName: speedster.name,
      avatar: speedster.avatar,
      statValue: `${speedster.stats.wordsFound} words`,
      tier: "SILVER",
    });
  }

  // 7. Untouchable (Most Spells Blocked / Traps Triggered)
  const defender = [...rankings].sort(
    (a, b) =>
      b.stats.spellsBlocked +
      b.stats.trapsTriggered -
      (a.stats.spellsBlocked + a.stats.trapsTriggered)
  )[0];
  const defScore = defender
    ? defender.stats.spellsBlocked + defender.stats.trapsTriggered
    : 0;
  if (defender && defScore > 0) {
    awards.push({
      id: "untouchable",
      title: "Untouchable Duelist",
      subtitle: "Traps sprung & spells deflected",
      icon: "shield",
      playerId: defender.id,
      playerName: defender.name,
      avatar: defender.avatar,
      statValue: `${defScore} countered`,
      tier: "SILVER",
    });
  }

  return awards;
}
