import "server-only";

import { fetchNhlPaced, NHL_WEB_BASE } from "@/lib/nhlApi";
import { nhlSeasonId } from "@/lib/nhlSeason";

const LANDING_MEMORY_TTL_MS = 24 * 60 * 60 * 1000;
const GAME_LOG_MEMORY_TTL_MS = 24 * 60 * 60 * 1000;

/** @type {Map<string, { data: object | null; fetchedAt: number }>} */
const landingMemoryCache = new Map();

/** @type {Map<string, { data: object | null; fetchedAt: number }>} */
const gameLogMemoryCache = new Map();

/**
 * Lecture avec cache mémoire. Seules une réponse valide ou un vrai 404 sont
 * mémorisés : mettre en cache un échec passager (429, délai dépassé) rendait la
 * fiche du joueur vide pendant 24 h.
 * @param {string} path
 * @param {Map<string, { data: object | null; fetchedAt: number }>} cache
 * @param {string} key
 * @param {number} ttlMs
 * @param {boolean} paced true dans les crons (file cadencée, voir lib/nhlApi.js)
 * @returns {Promise<object | null>}
 */
async function fetchNhlCached(path, cache, key, ttlMs, paced) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < ttlMs) return hit.data;

  try {
    let data = null;
    if (paced) {
      data = await fetchNhlPaced(path);
    } else {
      const res = await fetch(`${NHL_WEB_BASE}${path}`, {
        headers: {
          Accept: "application/json",
          "User-Agent": "CardMetrics/1.0",
        },
        next: { revalidate: 300 },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) data = await res.json();
      else if (res.status !== 404) throw new Error(`HTTP ${res.status}`);
    }
    cache.set(key, { data, fetchedAt: Date.now() });
    return data;
  } catch (err) {
    console.error(`[nhlPlayerLanding] ${path} :`, err?.message ?? err);
    return null;
  }
}

/**
 * @param {string|number} playerId
 * @param {{ paced?: boolean }} [options]
 * @returns {Promise<object | null>}
 */
export async function fetchPlayerLanding(playerId, { paced = false } = {}) {
  return fetchNhlCached(
    `/player/${playerId}/landing`,
    landingMemoryCache,
    String(playerId),
    LANDING_MEMORY_TTL_MS,
    paced
  );
}

/**
 * Récupère le game log NHL d'un joueur pour une saison donnée (regular season).
 * @param {string|number} playerId
 * @param {string|number} seasonId — format 20252026
 * @param {{ paced?: boolean }} [options]
 * @returns {Promise<object | null>}
 */
export async function fetchPlayerGameLog(playerId, seasonId, { paced = false } = {}) {
  return fetchNhlCached(
    `/player/${playerId}/game-log/${seasonId}/2`,
    gameLogMemoryCache,
    `${playerId}-${seasonId}`,
    GAME_LOG_MEMORY_TTL_MS,
    paced
  );
}

/**
 * @param {object} data
 * @param {string|number} playerId
 * @returns {string}
 */
export function resolveHeadshotUrl(data, playerId) {
  if (typeof data.headshot === "string" && data.headshot.startsWith("http")) {
    return data.headshot;
  }
  const season =
    data.featuredStats?.season != null
      ? String(data.featuredStats.season)
      : String(nhlSeasonId());
  const abbrev = data.currentTeamAbbrev || data.lastTeamAbbrev;
  if (abbrev) {
    return `https://assets.nhle.com/mugs/nhl/${season}/${abbrev}/${playerId}.png`;
  }
  return `https://assets.nhle.com/mugs/nhl/${season}/${playerId}.png`;
}

/**
 * @param {object} data
 * @returns {string}
 */
export function resolveTeamLabel(data) {
  return (
    data.fullTeamName?.default ??
    data.currentTeamAbbrev ??
    data.lastTeamAbbrev ??
    "—"
  );
}

/**
 * @param {object} data
 * @returns {string}
 */
export function resolveFullName(data) {
  const first = data.firstName?.default ?? "";
  const last = data.lastName?.default ?? "";
  return [first, last].filter(Boolean).join(" ").trim() || "—";
}

/**
 * @param {string|number|undefined|null} seasonId
 */
export function formatSeasonLabel(seasonId) {
  if (seasonId == null) return null;
  const s = String(seasonId);
  if (s.length !== 8) return s;
  const start = s.slice(0, 4);
  const endFull = s.slice(4, 8);
  const endShort = endFull.slice(2);
  return `${start}-${endShort}`;
}

/**
 * @param {object} data
 * @returns {string | null}
 */
export function resolveTeamLogoUrl(data) {
  if (typeof data.teamLogo === "string" && data.teamLogo.startsWith("http")) {
    return data.teamLogo;
  }
  const abbrev = data.currentTeamAbbrev || data.lastTeamAbbrev;
  if (!abbrev) return null;
  return `https://assets.nhle.com/logos/nhl/svg/${abbrev}_light.svg`;
}

const NHL_GAME_TYPE_REGULAR = 2;

/**
 * @param {unknown} seasonTotals
 * @returns {Array<{ key: string; season: string; team: string; mj: string | number; goals: string | number; assists: string | number; points: string | number; ppg: string }>}
 */
export function buildNhlRegularSeasonHistory(seasonTotals) {
  if (!Array.isArray(seasonTotals)) return [];

  const filtered = seasonTotals.filter((r) => {
    if (!r || typeof r !== "object") return false;
    const league = String(r.leagueAbbrev ?? "").toUpperCase();
    return league === "NHL" && Number(r.gameTypeId) === NHL_GAME_TYPE_REGULAR;
  });

  filtered.sort((a, b) => {
    const ds = Number(b.season) - Number(a.season);
    if (ds !== 0) return ds;
    return Number(b.sequence ?? 0) - Number(a.sequence ?? 0);
  });

  return filtered.map((r, i) => {
    const gp = Number(r.gamesPlayed);
    const pts = r.points != null ? Number(r.points) : NaN;
    let ppg = "—";
    if (Number.isFinite(gp) && gp > 0 && Number.isFinite(pts)) {
      ppg = (pts / gp).toFixed(2).replace(".", ",");
    }

    const seasonLabel = formatSeasonLabel(r.season);
    const team =
      r.teamName?.default ??
      r.teamCommonName?.default ??
      r.teamAbbrev ??
      "—";

    return {
      key: `${r.season}-${r.sequence ?? i}`,
      season: seasonLabel,
      team,
      mj: r.gamesPlayed ?? "—",
      goals: r.goals ?? "—",
      assists: r.assists ?? "—",
      points: r.points ?? "—",
      ppg,
    };
  });
}
