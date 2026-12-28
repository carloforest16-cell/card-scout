import "server-only";

import { fetchNhlPaced } from "@/lib/nhlApi";
import { fetchPlayerLanding } from "@/lib/nhlPlayerLanding";
import { nhlSeasonId } from "@/lib/nhlSeason";
import { mergeSkaterRows } from "@/lib/nhlSkaterRows";

/**
 * Stats de tous les patineurs d'une saison, équipe par équipe.
 *
 * Remplace `api.nhle.com/stats/rest/en/skater/{summary,bios}`, qui répond
 * « 400 Unsupported request » à nos requêtes depuis la mi-décembre 2026.
 */

const NHL_TEAM_COUNT = 32;
const MEMORY_TTL_MS = 10 * 60 * 1000;

/** @type {Map<number, { at: number; promise: Promise<object[]> }>} */
const memory = new Map();

async function loadSeasonSkaters(seasonId) {
  const standings = await fetchNhlPaced("/standings/now");
  const teams = [
    ...new Set((standings?.standings ?? []).map((t) => t?.teamAbbrev?.default).filter(Boolean)),
  ];
  if (teams.length < NHL_TEAM_COUNT) {
    throw new Error(`NHL : ${teams.length} équipes reçues, ${NHL_TEAM_COUNT} attendues`);
  }

  // Une équipe manquante = des dizaines de joueurs absents sans trace : on
  // préfère échouer (et garder les données d'hier) que d'écrire du partiel.
  const required = async (path) => {
    const json = await fetchNhlPaced(path);
    if (!json) throw new Error(`NHL : ${path} introuvable`);
    return json;
  };

  const clubStats = Promise.all(
    teams.map(async (team) => ({ team, stats: await required(`/club-stats/${team}/${seasonId}/2`) }))
  );
  const rosters =
    seasonId === nhlSeasonId()
      ? Promise.all(
          teams.map(async (team) => ({ team, roster: await required(`/roster/${team}/current`) }))
        )
      : Promise.resolve([]);

  return mergeSkaterRows(...(await Promise.all([clubStats, rosters])));
}

/**
 * @param {number} seasonId
 * @returns {Promise<ReturnType<typeof mergeSkaterRows>>} trié par points
 */
export async function fetchSeasonSkaters(seasonId) {
  const hit = memory.get(seasonId);
  let promise = hit && Date.now() - hit.at < MEMORY_TTL_MS ? hit.promise : null;
  if (!promise) {
    promise = loadSeasonSkaters(seasonId);
    memory.set(seasonId, { at: Date.now(), promise });
    promise.catch(() => memory.delete(seasonId));
  }
  // Copies : les appelants complètent les lignes (birthDate, équipe).
  return (await promise).map((row) => ({ ...row }));
}

/**
 * Complète (sur place) la date de naissance et l'équipe des joueurs hors
 * effectif actuel — blessés, renvoyés dans la AHL.
 * @param {Array<{ playerId: number; birthDate: string | null; currentTeamAbbrev: string }>} rows
 */
export async function fillMissingBios(rows) {
  await Promise.all(
    rows
      .filter((r) => !r.birthDate)
      .map(async (r) => {
        const landing = await fetchPlayerLanding(r.playerId, { paced: true });
        if (!landing) return;
        r.birthDate = landing.birthDate ?? null;
        r.currentTeamAbbrev = landing.currentTeamAbbrev ?? r.currentTeamAbbrev;
      })
  );
  return rows;
}
