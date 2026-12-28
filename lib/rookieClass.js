import "server-only";

import { fetchPlayerLanding } from "@/lib/nhlPlayerLanding";
import { nhlSeasonId, previousSeasonId } from "@/lib/nhlSeason";
import { fetchSeasonSkaters } from "@/lib/nhlSeasonStats";
import { firstNhlSeason } from "@/lib/nhlSkaterRows";
import { readJsonCache, writeJsonCache } from "@/lib/persistentCache";
import { getSupabaseAdmin } from "@/lib/supabaseServer";

/**
 * Classe de recrues NHL — les joueurs dont la PREMIÈRE saison NHL est la saison
 * en cours, classés par Card Metrics Score.
 *
 * Ce n'est PAS la définition officielle du trophée Calder (qui ajoute des
 * conditions d'âge et de matchs joués les saisons précédentes) — l'UI dit donc
 * « première saison NHL », jamais « recrue admissible au Calder ». Guardrail :
 * on n'habille pas une donnée approchée en donnée officielle.
 *
 * Le cron quotidien `sync-players` retient la première saison de chaque joueur
 * (`updateRookieProfiles`) ; la page ne fait que lire cette liste et la table
 * `players` — aucun appel à la NHL pendant une visite.
 */

const PROFILES_KEY = "nhl_first_seasons_v1";
// sync-players passe chaque jour : au-delà, la liste est étiquetée périmée.
const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Retient la première saison NHL des joueurs pas encore connus. Un joueur déjà
 * présent la saison dernière n'est forcément pas une recrue : pas besoin de
 * lire sa fiche. Seuls les nouveaux coûtent un appel.
 * @param {Array<{ playerId: number }>} skaters
 * @param {number} seasonId
 * @returns {Promise<number>} nombre de recrues de la saison
 */
export async function updateRookieProfiles(skaters, seasonId) {
  const players = { ...((await readJsonCache(PROFILES_KEY))?.players ?? {}) };
  const unknown = skaters.filter((s) => !players[s.playerId]);

  if (unknown.length > 0) {
    const before = new Set(
      (await fetchSeasonSkaters(previousSeasonId(seasonId))).map((s) => s.playerId)
    );
    await Promise.all(
      unknown.map(async ({ playerId }) => {
        if (before.has(playerId)) {
          players[playerId] = { firstSeason: null };
          return;
        }
        const landing = await fetchPlayerLanding(playerId, { paced: true });
        const firstSeason = firstNhlSeason(landing);
        if (firstSeason == null) return; // on retentera demain
        players[playerId] = {
          firstSeason,
          draftYear: toNum(landing.draftDetails?.year),
          draftOverall: toNum(landing.draftDetails?.overallPick),
        };
      })
    );
    await writeJsonCache(PROFILES_KEY, { players });
  }

  return skaters.filter((s) => players[s.playerId]?.firstSeason === seasonId).length;
}

/**
 * Coercion numérique SÛRE : `Number(null)` vaut 0 et `Number.isFinite(0)` est
 * vrai — un `draftOverall` absent devenait donc un « rang #0 » qui passait en
 * tête du tri par repêchage. Une valeur absente doit rester absente.
 * @param {unknown} v
 * @returns {number | null}
 */
function toNum(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Liste des recrues de la saison en cours (sans score).
 * @returns {Promise<{ seasonId: number; rookies: object[]; fetchedAt: string; stale: boolean }>}
 */
async function getRookieBios() {
  const seasonId = nhlSeasonId();
  const profiles = (await readJsonCache(PROFILES_KEY))?.players ?? {};
  const ids = Object.keys(profiles).filter((id) => profiles[id]?.firstSeason === seasonId);

  let rows = [];
  if (ids.length > 0) {
    const { data, error } = await getSupabaseAdmin()
      .from("players")
      .select(
        "player_id, full_name, team_abbrev, position_code, birth_date, age, games_played, goals, assists, points, headshot_url, synced_at"
      )
      .eq("season_id", seasonId)
      .in("player_id", ids);
    if (error) throw new Error(error.message);
    rows = data ?? [];
  }

  if (rows.length === 0) {
    // Avant le premier passage du cron de la saison : la cuvée précédente,
    // affichée avec SA saison et l'étiquette « périmée ».
    const previous = await readJsonCache(`rookie_class_${previousSeasonId(seasonId)}_v3`);
    if (previous?.rookies?.length) {
      console.error(`[rookieClass] aucune recrue ${seasonId} — repli sur la cuvée précédente`);
      return { ...previous, stale: true };
    }
    throw new Error(`aucune recrue connue pour ${seasonId}`);
  }

  const rookies = rows.map((p) => {
    const gamesPlayed = toNum(p.games_played);
    const points = toNum(p.points);
    return {
      playerId: String(p.player_id),
      fullName: p.full_name,
      teamAbbrev: p.team_abbrev,
      positionCode: p.position_code,
      birthDate: p.birth_date,
      age: p.age,
      gamesPlayed,
      goals: toNum(p.goals),
      assists: toNum(p.assists),
      points,
      pointsPerGame:
        gamesPlayed && points != null ? Math.round((points / gamesPlayed) * 100) / 100 : null,
      draftYear: profiles[p.player_id].draftYear,
      draftOverall: profiles[p.player_id].draftOverall,
      headshotUrl: p.headshot_url,
    };
  });
  const fetchedAt = rows.map((p) => p.synced_at).sort().at(-1);
  return { seasonId, rookies, fetchedAt, stale: Date.now() - Date.parse(fetchedAt) > STALE_AFTER_MS };
}

/**
 * Recrues enrichies du Card Metrics Score (source de vérité `player_scores`).
 * Un joueur sans score reste dans la liste avec `score: null` — état vide
 * honnête, jamais un 0 inventé.
 */
export async function getRookieClass() {
  const base = await getRookieBios();
  const ids = base.rookies.map((r) => r.playerId);

  /** @type {Map<string, { score: number | null; tier: string | null; scoreMode: string | null }>} */
  const scoreMap = new Map();
  if (ids.length > 0) {
    try {
      const db = getSupabaseAdmin();
      const { data, error } = await db
        .from("player_scores")
        .select("player_id, score, tier, data")
        .in("player_id", ids);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        const score = Number(row.score);
        scoreMap.set(String(row.player_id), {
          score: Number.isFinite(score) ? score : null,
          tier: row.tier ?? null,
          scoreMode: row.data?.scoreMode ?? null,
        });
      }
    } catch (err) {
      console.error(
        "[rookieClass] lecture player_scores failed — recrues servies sans score:",
        err instanceof Error ? err.message : err
      );
    }
  }

  const rookies = base.rookies.map((r) => {
    const s = scoreMap.get(r.playerId);
    return {
      ...r,
      score: s?.score ?? null,
      tier: s?.tier ?? null,
      scoreMode: s?.scoreMode ?? null,
    };
  });

  // Tri par défaut : score, puis points, puis id — même tie-break que partout
  // ailleurs (guardrail CLAUDE.md). Les joueurs sans score passent après.
  rookies.sort((a, b) => {
    if (a.score != null && b.score == null) return -1;
    if (a.score == null && b.score != null) return 1;
    let d = (b.score ?? -1) - (a.score ?? -1);
    if (d === 0) d = (b.points ?? -1) - (a.points ?? -1);
    if (d === 0) d = a.playerId.localeCompare(b.playerId);
    return d;
  });

  const scored = rookies.filter((r) => r.score != null).length;

  return {
    seasonId: base.seasonId,
    fetchedAt: base.fetchedAt,
    stale: base.stale,
    total: rookies.length,
    scored,
    rookies,
  };
}
