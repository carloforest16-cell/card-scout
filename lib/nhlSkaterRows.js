/**
 * Fusion PURE des réponses club-stats / roster de l'API NHL (aucun I/O) —
 * testée par `npm run test:nhl`.
 */

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const fullName = (p) =>
  [p?.firstName?.default, p?.lastName?.default].filter(Boolean).join(" ").trim();

/**
 * Une ligne par joueur. Un joueur échangé a une ligne PAR ÉQUIPE dans
 * club-stats : on ADDITIONNE (il n'y a pas de ligne « total »). Son équipe est
 * celle dont il fait partie de l'effectif actuel.
 *
 * @param {Array<{ team: string; stats: object }>} clubStats
 * @param {Array<{ team: string; roster: object }>} [rosters]
 * @returns {Array<{ playerId: number; skaterFullName: string; positionCode: string | null; currentTeamAbbrev: string; gamesPlayed: number; goals: number; assists: number; points: number; birthDate: string | null; headshot: string | null; onRoster: boolean }>}
 */
export function mergeSkaterRows(clubStats, rosters = []) {
  const rosterById = new Map();
  for (const { team, roster } of rosters) {
    for (const p of [...(roster?.forwards ?? []), ...(roster?.defensemen ?? [])]) {
      rosterById.set(Number(p.id), { team, birthDate: p.birthDate ?? null, headshot: p.headshot ?? null });
    }
  }

  const byId = new Map();
  for (const { team, stats } of clubStats) {
    for (const s of stats?.skaters ?? []) {
      const id = Number(s.playerId);
      if (!Number.isFinite(id)) continue;
      const prev = byId.get(id);
      if (prev) {
        prev.gamesPlayed += num(s.gamesPlayed);
        prev.goals += num(s.goals);
        prev.assists += num(s.assists);
        prev.points += num(s.points);
        continue;
      }
      const r = rosterById.get(id);
      byId.set(id, {
        playerId: id,
        skaterFullName: fullName(s),
        positionCode: s.positionCode ? String(s.positionCode).toUpperCase() : null,
        currentTeamAbbrev: r?.team ?? team,
        gamesPlayed: num(s.gamesPlayed),
        goals: num(s.goals),
        assists: num(s.assists),
        points: num(s.points),
        birthDate: r?.birthDate ?? null,
        headshot: r?.headshot ?? s.headshot ?? null,
        onRoster: Boolean(r),
      });
    }
  }
  return [...byId.values()].sort((a, b) => b.points - a.points || a.playerId - b.playerId);
}

/**
 * Première saison régulière NHL d'un joueur, d'après sa fiche « landing ».
 * @param {object | null} landing
 * @returns {number | null}
 */
export function firstNhlSeason(landing) {
  const seasons = (landing?.seasonTotals ?? [])
    .filter((r) => String(r?.leagueAbbrev ?? "").toUpperCase() === "NHL" && Number(r?.gameTypeId) === 2)
    .map((r) => Number(r.season))
    .filter(Number.isFinite);
  return seasons.length ? Math.min(...seasons) : null;
}
