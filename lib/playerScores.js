import "server-only";

import {
  buildScorePayloadFromLanding,
  scoreCardScoutWithClaude,
  tierFromScore,
} from "@/lib/cardScoutScore";
import { getEbayMedianAndCountForPlayer } from "@/lib/dealFinder";
import { fetchPlayerGameLog, fetchPlayerLanding } from "@/lib/nhlPlayerLanding";
import { nhlSeasonId, scoringSeasonId } from "@/lib/nhlSeason";
import { fetchSeasonSkaters } from "@/lib/nhlSeasonStats";
import { getSupabaseAdmin } from "@/lib/supabaseServer";

const TABLE = "player_scores";

// Top N par points → score complet (eBay + DeepSeek).
const PROCESS_LIMIT = 100;
// Filtre d'entrée : ignore les joueurs avec trop peu de matchs (bruit).
const MIN_GAMES_PLAYED = 3;
// Pool étendu : math-only si GP ≥ MATH_MIN_GP (landing uniquement, pas d'eBay ni DeepSeek).
const MATH_MIN_GP = 10;
// Même seuil pour apparaître dans un classement public (voir keepRankablePlayers).
export const RANKABLE_MIN_GP = MATH_MIN_GP;
// Combien de joueurs scorés en parallèle (chacun = 1 landing + 1 eBay + 1 Claude).
const SCORE_CONCURRENCY = 8;
// Concurrence pour le pool math (landing seul, beaucoup plus rapide).
const MATH_CONCURRENCY = 20;
// Le cron est coupé à 300 s : on s'arrête avant, pour pouvoir le journaliser.
const RECOMPUTE_BUDGET_MS = 270_000;
// Au-delà de cette ancienneté, /api/score recalcule en live au lieu de lire la DB.
const STALE_AFTER_MS = 10 * 24 * 60 * 60 * 1000;

/**
 * Lit le score d'un joueur depuis la DB. Retourne null si absent.
 * @param {string} playerId
 * @returns {Promise<{ data: object; computedAt: string } | null>}
 */
export async function getStoredPlayerScore(playerId) {
  const id = String(playerId).trim();
  if (!id) return null;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .select("data, computed_at")
    .eq("player_id", id)
    .maybeSingle();
  if (error || !data) return null;
  return { data: data.data ?? null, computedAt: data.computed_at };
}

/**
 * Vrai si le score stocké est trop vieux pour être servi tel quel.
 * @param {string | null | undefined} computedAt
 */
export function isStoredScoreStale(computedAt) {
  const t = computedAt ? new Date(computedAt).getTime() : NaN;
  if (!Number.isFinite(t)) return true;
  return Date.now() - t > STALE_AFTER_MS;
}

/**
 * Write-through : persiste un score calculé en live dans player_scores.
 * Fire-and-forget — ne bloque jamais la réponse HTTP.
 * @param {{ playerId: string; playerName?: string; team?: string; headshotUrl?: string | null; scoreResult: object; points?: number | null; gamesPlayed?: number | null }} opts
 */
export async function writeBackPlayerScore({ playerId, playerName, team, headshotUrl, scoreResult, points, gamesPlayed }) {
  if (!scoreResult?.ok || scoreResult.score == null) return;
  try {
    const supabase = getSupabaseAdmin();
    const row = {
      player_id: String(playerId),
      player_name: playerName ?? null,
      team: team ?? null,
      score: scoreResult.score,
      tier: scoreResult.tier ?? tierFromScore(scoreResult.score),
      data: scoreResult,
      computed_at: new Date().toISOString(),
      sport: "NHL",
    };
    if (headshotUrl != null) row.headshot_url = headshotUrl;
    if (Number.isFinite(Number(points))) row.points = Number(points);
    if (Number.isFinite(Number(gamesPlayed))) row.games_played = Number(gamesPlayed);
    const { error } = await supabase.from(TABLE).upsert(row, { onConflict: "player_id" });
    if (error) console.error("[playerScores] writeBackPlayerScore failed:", error.message);
  } catch (err) {
    console.error("[playerScores] writeBackPlayerScore failed:", err?.message ?? err);
  }
}

/**
 * Deltas de score 7j pour un lot de joueurs (batché — jamais un appel par
 * carte). Extrait de `/api/dashboard/summary` (tâche 3.3 du plan) pour être
 * réutilisable par toute page qui affiche un score joueur (`/opportunites`,
 * `/pulse`, etc.).
 *
 * Priorité 1 : deux points dans `player_scores_history` (aujourd'hui vs il y a
 * ≥7j) → delta réel. Priorité 2 : un seul point d'historique → score sans
 * delta. Priorité 3 (fallback honnête) : aucun historique → score courant lu
 * dans `player_scores`, jamais de tendance inventée.
 * @param {Array<string | number>} playerIds
 * @returns {Promise<Record<string, { score: number; delta: number | null; direction: "up" | "down" | "flat" | null; hasHistory: boolean; asOfDate?: string }>>}
 */
export async function getScoreDeltas(playerIds) {
  const ids = [...new Set((playerIds ?? []).map((id) => String(id)).filter(Boolean))];
  /** @type {Record<string, { score: number; delta: number | null; direction: "up" | "down" | "flat" | null; hasHistory: boolean; asOfDate?: string }>} */
  const deltas = {};
  if (ids.length === 0) return deltas;

  const admin = getSupabaseAdmin();
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
  const [currentRes, pastRes] = await Promise.all([
    admin
      .from("player_scores_history")
      .select("player_id, score, snapshot_date")
      .in("player_id", ids)
      .order("snapshot_date", { ascending: false })
      .limit(ids.length * 2),
    admin
      .from("player_scores_history")
      .select("player_id, score, snapshot_date")
      .in("player_id", ids)
      .lte("snapshot_date", sevenDaysAgo)
      .order("snapshot_date", { ascending: false })
      .limit(ids.length * 2),
  ]);

  const latestByPlayer = new Map();
  (currentRes.data ?? []).forEach((row) => {
    if (!latestByPlayer.has(row.player_id)) latestByPlayer.set(row.player_id, row);
  });
  const pastByPlayer = new Map();
  (pastRes.data ?? []).forEach((row) => {
    if (!pastByPlayer.has(row.player_id)) pastByPlayer.set(row.player_id, row);
  });

  for (const pid of ids) {
    const cur = latestByPlayer.get(pid);
    const past = pastByPlayer.get(pid);
    if (cur && past) {
      const d = Number(cur.score) - Number(past.score);
      deltas[pid] = {
        score: Number(cur.score),
        delta: Number(d.toFixed(2)),
        direction: d > 0.05 ? "up" : d < -0.05 ? "down" : "flat",
        hasHistory: true,
        asOfDate: cur.snapshot_date,
      };
    } else if (cur) {
      deltas[pid] = { score: Number(cur.score), delta: null, direction: "flat", hasHistory: true, asOfDate: cur.snapshot_date };
    }
  }

  // Fallback honnête : aucun snapshot historique pour ce joueur — score
  // courant réel depuis player_scores, jamais de tendance inventée.
  const missingIds = ids.filter((pid) => !deltas[pid]);
  if (missingIds.length > 0) {
    const { data: currentScores } = await admin
      .from("player_scores")
      .select("player_id, score")
      .in("player_id", missingIds);
    (currentScores ?? []).forEach((row) => {
      deltas[row.player_id] = {
        score: Number(row.score),
        delta: null,
        direction: null,
        hasHistory: false,
      };
    });
  }

  return deltas;
}

// Nombre de lignes lues en plus pour compenser les joueurs non actifs retirés.
export const ACTIVE_FILTER_MARGIN = 20;

/**
 * Top N joueurs par score décroissant (pour /opportunites et le carrousel home).
 * @param {number} limit
 * @returns {Promise<Array<Record<string, unknown>>>}
 */
export async function getTopStoredScores(limit = 8) {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .select("player_id, player_name, team, headshot_url, score, tier, points, games_played, data")
    // Exclut les scores math-only (pas de verdict DeepSeek, pas de données eBay)
    .or("data->>scoreMode.is.null,data->>scoreMode.eq.full")
    .order("score", { ascending: false })
    .order("points", { ascending: false })
    .order("player_id", { ascending: true })
    // Marge pour les retraités filtrés ci-dessous.
    .limit(limit + ACTIVE_FILTER_MARGIN);
  if (error || !Array.isArray(data)) return [];
  return (await keepRankablePlayers(data)).slice(0, limit);
}

const DAILY_POOL = 15;

/**
 * « Joueur du jour » (accueil et courriel quotidien) : le top 15 à tour de rôle,
 * un par jour. Avant, on prenait le dernier score RECALCULÉ — donc un joueur au
 * hasard du traitement, présenté comme « ce qui bouge maintenant ».
 * @returns {Promise<object | null>} ligne `player_scores`
 */
export async function getPlayerOfTheDay(now = new Date()) {
  const top = await getTopStoredScores(DAILY_POOL);
  return top.length > 0 ? top[Math.floor(now.getTime() / 86400_000) % top.length] : null;
}

/**
 * Ne garde que les joueurs de l'effectif NHL actif (table `players`, synchro
 * hebdo). player_scores contient aussi des légendes retraitées (Gretzky, Roy,
 * Brodeur…) : leur fiche /player les score à la demande et le write-through
 * les persiste. Sans ce filtre, Wayne Gretzky sortait 7e du « Top 10
 * opportunités NHL » avec l'équipe « — » (audit 2026-09-23).
 * Ordre d'entrée conservé. En cas d'échec de lecture, renvoie les lignes
 * telles quelles plutôt que de vider les classements.
 * @template {{ player_id: string | number }} T
 * @param {T[]} rows
 * @returns {Promise<T[]>}
 */
export async function keepActivePlayers(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  try {
    const supabase = getSupabaseAdmin();
    const ids = rows.map((r) => Number(r.player_id)).filter(Number.isFinite);
    const { data, error } = await supabase
      .from("players")
      .select("player_id")
      .eq("is_active", true)
      .in("player_id", ids);
    if (error) throw new Error(error.message);
    const active = new Set((data ?? []).map((p) => String(p.player_id)));
    return rows.filter((r) => active.has(String(r.player_id)));
  } catch (err) {
    console.error("[playerScores] keepActivePlayers — filtre des retraités ignoré:", err?.message ?? err);
    return rows;
  }
}

/**
 * Joueurs qu'on a le droit de CLASSER : actifs ET au moins 10 matchs cette
 * saison. En dessous, le score n'est pas recalculé et reste celui de la saison
 * dernière : un joueur à 3 matchs et 0 point sortait 9e des opportunités
 * (revue du site, 2026-12-28).
 *
 * Du 10 octobre au 10 novembre, presque personne n'a 10 matchs : la règle est
 * suspendue (`scoringSeasonId` pointe encore sur la saison précédente).
 * @template {{ player_id: string | number }} T
 * @param {T[]} rows
 * @returns {Promise<T[]>}
 */
export async function keepRankablePlayers(rows) {
  const active = await keepActivePlayers(rows);
  if (active.length === 0 || nhlSeasonId() !== scoringSeasonId()) return active;
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("players")
      .select("player_id")
      .gte("games_played", RANKABLE_MIN_GP)
      .in("player_id", active.map((r) => Number(r.player_id)).filter(Number.isFinite));
    if (error) throw new Error(error.message);
    const ok = new Set((data ?? []).map((p) => String(p.player_id)));
    return active.filter((r) => ok.has(String(r.player_id)));
  } catch (err) {
    console.error("[playerScores] keepRankablePlayers — filtre des matchs joués ignoré:", err?.message ?? err);
    return active;
  }
}

/**
 * Upsert d'un lot de lignes dans player_scores.
 * @param {Array<Record<string, unknown>>} rows
 */
async function upsertScoreRows(rows) {
  if (rows.length === 0) return;
  // Filet de sécurité : déduplique par player_id avant l'upsert — PostgreSQL
  // refuse "ON CONFLICT DO UPDATE ... affect a row a second time" si un même
  // player_id apparaît deux fois dans le même batch.
  const unique = Array.from(
    new Map(rows.map((r) => [r.player_id, r])).values()
  );
  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from(TABLE)
    .upsert(unique, { onConflict: "player_id" });
  if (error) throw new Error(`Supabase upsert: ${error.message}`);
}

/**
 * Construit la liste des joueurs à scorer (skaters, top par points).
 * @returns {Promise<Array<{ playerId: string; playerName: string; team: string; points: number; gamesPlayed: number }>>}
 */
async function buildPlayerPool() {
  const skaters = await fetchSeasonSkaters(scoringSeasonId());
  return skaters
    .filter((s) => s.gamesPlayed >= MIN_GAMES_PLAYED)
    .map((s) => ({
      playerId: String(s.playerId),
      playerName: s.skaterFullName || "—",
      team: s.currentTeamAbbrev || "—",
      points: s.points,
      gamesPlayed: s.gamesPlayed,
    }));
}

/**
 * Score un joueur (frais : eBay + Claude, sans cache par-joueur) et renvoie
 * la ligne DB prête à upsert, ou null si échec.
 * @param {{ playerId: string; playerName: string; team: string; points: number; gamesPlayed: number }} player
 */
async function computeRowForPlayer(player) {
  const landing = await fetchPlayerLanding(player.playerId, { paced: true });
  if (!landing) return null;

  // Game log pour fenêtres glissantes (sous-score Momentum détaillé).
  const seasonId = landing?.featuredStats?.season;
  const gameLog = seasonId
    ? await fetchPlayerGameLog(player.playerId, String(seasonId), { paced: true })
    : null;

  const payload = buildScorePayloadFromLanding(player.playerId, landing, gameLog);
  const { medianPriceCad, listingCount, dealGapPct } =
    await getEbayMedianAndCountForPlayer(player.playerName);

  const result = await scoreCardScoutWithClaude(
    payload,
    medianPriceCad,
    listingCount,
    dealGapPct,
    { skipCache: true, fastMode: true }
  );
  if (!result.ok || result.score == null) return null;

  return {
    player_id: player.playerId,
    player_name: payload.playerName || player.playerName,
    team: payload.teamAbbrev || player.team,
    headshot_url: landing.headshot ?? null,
    score: result.score,
    tier: result.tier ?? tierFromScore(result.score),
    points: Number.isFinite(player.points) ? player.points : null,
    games_played: Number.isFinite(player.gamesPlayed) ? player.gamesPlayed : null,
    data: { ...result, scoreMode: "full" },
    computed_at: new Date().toISOString(),
    sport: "NHL",
  };
}

/**
 * Score math-only pour un joueur hors top 100 (pas d'eBay, pas de DeepSeek).
 * Passe par scoreCardScoutWithClaude en fastMode (données marché null) : aucun
 * appel externe, mais on récupère le détail par facteur (`result.factors`) —
 * indispensable pour que la page joueur affiche le graphique orbital / détaillé
 * du « pourquoi le score est X », pas juste le chiffre total.
 * @param {{ playerId: string; playerName: string; team: string; points: number; gamesPlayed: number }} player
 */
async function computeMathRowForPlayer(player) {
  const landing = await fetchPlayerLanding(player.playerId, { paced: true });
  if (!landing) return null;

  const payload = buildScorePayloadFromLanding(player.playerId, landing);
  const result = await scoreCardScoutWithClaude(payload, null, null, null, {
    skipCache: true,
    fastMode: true,
  });
  if (!result.ok || result.score == null) return null;

  return {
    player_id: player.playerId,
    player_name: payload.playerName || player.playerName,
    team: payload.teamAbbrev || player.team,
    headshot_url: landing.headshot ?? null,
    score: result.score,
    tier: result.tier ?? tierFromScore(result.score),
    points: Number.isFinite(player.points) ? player.points : null,
    games_played: Number.isFinite(player.gamesPlayed) ? player.gamesPlayed : null,
    data: { ...result, scoreMode: "math" },
    computed_at: new Date().toISOString(),
    sport: "NHL",
  };
}

/** @returns {null} */
function logSkip(player, err) {
  console.error(`[playerScores] ${player.playerName} ignoré :`, err?.message ?? err);
  return null;
}

/**
 * Recalcule le pool entier et upsert dans player_scores, par lots.
 * - Top PROCESS_LIMIT par points → score complet (eBay + DeepSeek), scoreMode: "full"
 * - Joueurs hors top PROCESS_LIMIT avec GP ≥ MATH_MIN_GP → math-only, scoreMode: "math"
 * Écrit au fil de l'eau : un timeout laisse quand même les lots traités en DB.
 * @param {{ limit?: number }} [options]
 * @returns {Promise<{ processed: number; written: number; fullPool: number; mathPool: number }>}
 */
export async function recomputeAllScores(options = {}) {
  const deadline = Date.now() + RECOMPUTE_BUDGET_MS;
  const pool = await buildPlayerPool();

  const fullPool = pool.slice(0, PROCESS_LIMIT);
  const mathPool = pool.slice(PROCESS_LIMIT).filter((p) => p.gamesPlayed >= MATH_MIN_GP);

  const cappedFull =
    Number.isFinite(options.limit) && options.limit > 0
      ? fullPool.slice(0, options.limit)
      : fullPool;

  let written = 0;

  // Score complet : eBay + DeepSeek (top 100 par points)
  for (let i = 0; i < cappedFull.length; i += SCORE_CONCURRENCY) {
    if (Date.now() > deadline) break;
    const chunk = cappedFull.slice(i, i + SCORE_CONCURRENCY);
    const rows = (
      await Promise.all(chunk.map((p) => computeRowForPlayer(p).catch((err) => logSkip(p, err))))
    ).filter(Boolean);
    await upsertScoreRows(rows);
    written += rows.length;
  }

  // Score math-only : landing uniquement, pas d'eBay ni DeepSeek (pool étendu)
  for (let i = 0; i < mathPool.length; i += MATH_CONCURRENCY) {
    if (Date.now() > deadline) break;
    const chunk = mathPool.slice(i, i + MATH_CONCURRENCY);
    const rows = (
      await Promise.all(chunk.map((p) => computeMathRowForPlayer(p).catch((err) => logSkip(p, err))))
    ).filter(Boolean);
    await upsertScoreRows(rows);
    written += rows.length;
  }

  const processed = cappedFull.length + mathPool.length;
  // Un cron « ok » qui n'écrit presque rien est une panne déguisée.
  if (written < processed / 2) {
    throw new Error(`Scores : seulement ${written}/${processed} joueurs écrits`);
  }

  return {
    seasonId: scoringSeasonId(),
    processed,
    written,
    timedOut: Date.now() > deadline,
    fullPool: cappedFull.length,
    mathPool: mathPool.length,
  };
}
