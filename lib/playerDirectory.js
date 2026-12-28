import "server-only";

import { fetchPlayerLanding } from "@/lib/nhlPlayerLanding";
import { nhlSeasonId } from "@/lib/nhlSeason";
import { fetchSeasonSkaters, fillMissingBios } from "@/lib/nhlSeasonStats";
import { updateRookieProfiles } from "@/lib/rookieClass";
import { readAllRows } from "@/lib/supabasePaging";
import { getSupabaseAdmin } from "@/lib/supabaseServer";

const TABLE = "players";
const UPSERT_BATCH = 100;
// 32 équipes × ~20 patineurs : en dessous, la réponse NHL est incomplète.
const MIN_EXPECTED_SKATERS = 500;

/**
 * @param {string | null | undefined} birthDate
 * @returns {number | null}
 */
function calcAge(birthDate) {
  if (!birthDate) return null;
  const d = new Date(String(birthDate).trim());
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age -= 1;
  return age >= 0 && age < 60 ? age : null;
}

/**
 * Upsert un batch de lignes dans la table players.
 * @param {object[]} rows
 */
async function upsertBatch(rows) {
  if (rows.length === 0) return;
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from(TABLE)
    .upsert(rows, { onConflict: "player_id" });
  if (error) throw new Error(`[playerDirectory] upsert failed: ${error.message}`);
}

/** @param {ReturnType<typeof getSupabaseAdmin>} db */
function readActivePlayers(db) {
  return readAllRows((from, to) =>
    db
      .from(TABLE)
      .select("player_id, birth_date, season_id")
      .eq("is_active", true)
      .order("player_id")
      .range(from, to)
  );
}

/**
 * Joueurs de l'annuaire qui n'ont AUCUN match cette saison. Sans ce passage, ils
 * gardaient leurs stats de l'an dernier, mélangées à celles de la saison en
 * cours. L'API NHL tranche : retraité → inactif ; encore actif (blessé, AHL) →
 * 0 match cette saison, ce qui est la réalité.
 * @param {ReturnType<typeof getSupabaseAdmin>} db
 * @param {string[]} playerIds
 * @param {number} seasonId
 */
async function settleAbsentPlayers(db, playerIds, seasonId) {
  const result = { retired: 0, idle: 0 };
  await Promise.all(
    playerIds.map(async (playerId) => {
      const landing = await fetchPlayerLanding(playerId, { paced: true });
      if (!landing) return; // échec réseau : on retentera au prochain passage
      const retired = landing.isActive === false;
      const patch = retired
        ? { is_active: false }
        : {
            team_abbrev: landing.currentTeamAbbrev ?? null,
            games_played: 0,
            goals: 0,
            assists: 0,
            points: 0,
            season_id: seasonId,
            synced_at: new Date().toISOString(),
          };
      const { error } = await db.from(TABLE).update(patch).eq("player_id", playerId);
      if (error) {
        console.error(`[playerDirectory] joueur absent ${playerId} :`, error.message);
        return;
      }
      result[retired ? "retired" : "idle"] += 1;
    })
  );
  return result;
}

/**
 * Synchronise tous les patineurs de la saison courante dans la table `players`
 * (gardiens exclus : l'API les sert à part).
 * @returns {Promise<{ synced: number; errors: number; seasonId: number; retired: number; idle: number; rookies: number }>}
 */
export async function syncAllPlayers() {
  const db = getSupabaseAdmin();
  const seasonId = nhlSeasonId();
  const skaters = await fetchSeasonSkaters(seasonId);
  if (skaters.length < MIN_EXPECTED_SKATERS) {
    throw new Error(`NHL : ${skaters.length} patineurs reçus, au moins ${MIN_EXPECTED_SKATERS} attendus`);
  }

  const known = await readActivePlayers(db);
  const knownBirthDates = new Map(known.map((p) => [String(p.player_id), p.birth_date]));
  for (const s of skaters) {
    if (!s.birthDate) s.birthDate = knownBirthDates.get(String(s.playerId)) ?? null;
  }
  await fillMissingBios(skaters);

  const syncedAt = new Date().toISOString();
  const rows = skaters
    .filter((s) => s.skaterFullName)
    .map((s) => {
      const [firstName, ...rest] = s.skaterFullName.split(" ");
      return {
        player_id: String(s.playerId),
        full_name: s.skaterFullName,
        first_name: firstName ?? null,
        last_name: rest.join(" ") || null,
        team_abbrev: s.currentTeamAbbrev,
        position_code: s.positionCode,
        birth_date: s.birthDate ? String(s.birthDate).slice(0, 10) : null,
        age: calcAge(s.birthDate),
        games_played: s.gamesPlayed,
        goals: s.goals,
        assists: s.assists,
        points: s.points,
        headshot_url: s.headshot,
        sport: "NHL",
        season_id: seasonId,
        is_active: true,
        synced_at: syncedAt,
      };
    });

  for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
    await upsertBatch(rows.slice(i, i + UPSERT_BATCH));
  }

  // Après l'écriture principale : un échec ici ne doit pas annuler l'annuaire.
  let errors = 0;
  let rookies = 0;
  try {
    rookies = await updateRookieProfiles(skaters, seasonId);
  } catch (err) {
    errors += 1;
    console.error("[playerDirectory] recrues :", err?.message ?? err);
  }

  const seen = new Set(rows.map((r) => r.player_id));
  const absentIds = known
    .filter((p) => Number(p.season_id) < seasonId && !seen.has(String(p.player_id)))
    .map((p) => String(p.player_id));
  const absent = await settleAbsentPlayers(db, absentIds, seasonId);

  const result = { synced: rows.length, errors, seasonId, rookies, ...absent };
  console.log("[playerDirectory] syncAllPlayers:", JSON.stringify(result));
  return result;
}
