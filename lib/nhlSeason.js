/**
 * Saison NHL courante, DÉDUITE DE LA DATE. Module pur (aucun I/O, pas de
 * "server-only") : importable côté client, serveur et script de test.
 *
 * Avant : `CURRENT_SEASON_ID = 20252026` était écrit en dur à plusieurs
 * endroits. Personne ne l'a changé en octobre 2026 → l'annuaire a affiché la
 * saison précédente jusqu'à la fin décembre.
 */

/** @param {number} startYear */
function idFromStartYear(startYear) {
  return startYear * 10000 + startYear + 1;
}

/** Vrai si `now` est rendu au jour `day` du mois `month` (0-11), en UTC. */
function reached(now, month, day) {
  const m = now.getUTCMonth();
  return m > month || (m === month && now.getUTCDate() >= day);
}

/**
 * Saison à AFFICHER (annuaire, recrues). Bascule le 10 octobre : chaque équipe
 * a alors joué au moins un match.
 * @param {Date} [now]
 */
export function nhlSeasonId(now = new Date()) {
  const y = now.getUTCFullYear();
  return idFromStartYear(reached(now, 9, 10) ? y : y - 1);
}

/**
 * Saison qui sert à CHOISIR les joueurs à noter. Bascule le 10 novembre : avant,
 * trop peu de matchs pour trier (seuil de 10 matchs joués).
 * @param {Date} [now]
 */
export function scoringSeasonId(now = new Date()) {
  const y = now.getUTCFullYear();
  return idFromStartYear(reached(now, 10, 10) ? y : y - 1);
}

/** @param {number} seasonId 20262027 → 20252026 */
export function previousSeasonId(seasonId) {
  return idFromStartYear(Math.floor(Number(seasonId) / 10000) - 1);
}

/** @param {number|string|null|undefined} seasonId 20262027 → « 2026-27 » */
export function seasonLabel(seasonId) {
  const s = String(seasonId ?? "");
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(6, 8)}` : null;
}
