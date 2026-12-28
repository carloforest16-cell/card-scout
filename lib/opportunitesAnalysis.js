import "server-only";

import {
  buildScorePayloadFromLanding,
  computeFactorScores,
  NHL_LEAGUE_AVG_PPG,
} from "@/lib/cardScoutScore";
import { getCardSuggestions } from "@/lib/cardSuggestions";
import { getDeepseekApiKey } from "@/lib/deepseekKey";
import { getPlayerLandingCached } from "@/lib/nhlPlayerLandingCached";
import {
  resolveFullName,
  resolveHeadshotUrl,
  resolveTeamLabel,
} from "@/lib/nhlPlayerLanding";
import { getStoredPlayerScore } from "@/lib/playerScores";

const DEEPSEEK_MODEL = "deepseek-chat";
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const PLAYER_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

/** @type {Map<string, { fetchedAt: number; data: object }>} */
const playerAnalysisCache = new Map();

/**
 * L'IA COMMENTE des chiffres déjà calculés, elle n'en produit aucun. Avant
 * (2026-12-28), elle notait elle-même le joueur : son score contredisait la
 * fiche joueur, et sa note de « contrat » s'affichait sous « Liquidité ».
 */
const SYSTEM_PROMPT = `Tu commentes le profil d'un joueur NHL pour un collectionneur de cartes, en français simple (fr-CA).

RÈGLES STRICTES :
- Utilise UNIQUEMENT les chiffres fournis. N'invente aucun fait : ni contrat, ni blessure, ni échange, ni trophée, ni prix de carte.
- Ne cite aucune carte précise, aucun millésime, aucun rendement ni pourcentage de gain.
- Ne contredis pas le verdict fourni.

Réponds UNIQUEMENT en JSON valide.`;

/**
 * @param {string} text
 * @returns {object | null}
 */
function extractJsonObject(text) {
  const trimmed = String(text ?? "").trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1].trim() : trimmed;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** @param {Record<string, unknown>} data */
function resolvePosition(data) {
  const p = data.position ?? data.primaryPosition;
  if (typeof p === "string" && p.trim()) return p.trim();
  if (p && typeof p === "object" && p.default) return String(p.default).trim();
  return null;
}

/** Mêmes seuils que la fiche joueur (`verdictTone` dans lib/cardScoutScore.js). */
function verdictFromScore(score) {
  if (score >= 7) return "Acheter";
  if (score >= 5) return "Surveiller";
  return "Éviter";
}

/** @param {ReturnType<typeof buildScorePayloadFromLanding>} payload */
function formatSeasons(payload) {
  const line = (s) =>
    `- ${s.seasonLabel} : ${s.gamesPlayed ?? "?"} matchs, ${s.goals ?? "?"} buts, ${s.assists ?? "?"} passes, ${s.points ?? "?"} points (${s.pointsPerGame ?? "?"} par match)`;
  const all = [payload.currentSeason, ...(payload.lastSeasons ?? [])].filter((s) => s?.seasonLabel);
  return all.length ? all.map(line).join("\n") : "Historique non disponible";
}

/** Texte factuel, sans IA (clé absente, panne, réponse illisible). */
function factualComment(name, payload) {
  const cs = payload.currentSeason;
  if (!cs?.gamesPlayed) {
    return `${name} n'a pas encore de statistiques cette saison : le score repose surtout sur son âge et son parcours.`;
  }
  return `${name} compte ${cs.points ?? 0} points en ${cs.gamesPlayed} matchs (saison ${cs.seasonLabel}).`;
}

/** Sens de chaque note pour l'IA : 10 est TOUJOURS favorable, même pour le risque. */
const FACTOR_LABELS = {
  performance: "production offensive",
  momentum: "forme récente",
  age: "âge",
  upside: "potentiel de progression",
  hype: "popularité",
  liquidity: "facilité à revendre ses cartes",
  marketValue: "prix de ses cartes",
  risk: "stabilité (10 = très peu risqué)",
};

/**
 * @param {string} apiKey
 * @param {object} args
 * @returns {Promise<{ verdictReasoning: string; risks: string[] } | null>}
 */
async function fetchComment(apiKey, { base, payload }) {
  const factorLines = Object.entries(base.factors ?? {})
    .map(([key, f]) => [key, typeof f === "object" ? f?.score : f])
    .filter(([key, score]) => FACTOR_LABELS[key] && score != null)
    .map(([key, score]) => `${FACTOR_LABELS[key]} ${score}/10`)
    .join(", ");
  const userPrompt = `JOUEUR : ${base.playerName}, ${base.age ?? "?"} ans, ${base.team}, position ${base.position ?? "?"}
SCORE : ${base.investmentScore}/10 — VERDICT : ${base.verdict}
FACTEURS (10 = le plus favorable, 5 = neutre ou inconnu) : ${factorLines}
MOYENNE NHL : ${NHL_LEAGUE_AVG_PPG} point par match

SAISONS :
${formatSeasons(payload)}

Retourne ce JSON :
{
  "verdictReasoning": "2-3 phrases : ce que ces chiffres disent du joueur pour un collectionneur",
  "risks": ["1 phrase : le principal risque visible dans ces chiffres"]
}`;

  const res = await fetch(DEEPSEEK_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      max_tokens: 700,
      temperature: 0.25,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`DeepSeek ${res.status}`);
  const parsed = await res.json();
  const obj = extractJsonObject(parsed?.choices?.[0]?.message?.content ?? "");
  const verdictReasoning = String(obj?.verdictReasoning ?? "").trim();
  if (!verdictReasoning) return null;
  const risks = (Array.isArray(obj.risks) ? obj.risks : [obj.risks])
    .map((r) => String(r ?? "").trim())
    .filter(Boolean)
    .slice(0, 2);
  return { verdictReasoning, risks };
}

/**
 * Analyse d'un joueur : MÊME score et mêmes facteurs que sa fiche
 * (`player_scores`, source unique de vérité), cartes tirées des annonces réelles,
 * et un court commentaire de l'IA.
 * @param {string} playerId
 * @param {string} [nameHint]
 */
export async function analyzePlayerInvestment(playerId, nameHint = "") {
  const id = String(playerId ?? "").trim();
  if (!id) return { ok: false, error: "playerId requis", status: 400 };

  const cached = playerAnalysisCache.get(id);
  if (cached && Date.now() - cached.fetchedAt < PLAYER_CACHE_TTL_MS) {
    return { ok: true, data: cached.data };
  }

  const landing = await getPlayerLandingCached(id);
  if (!landing) return { ok: false, error: "Joueur NHL introuvable", status: 404 };

  const payload = buildScorePayloadFromLanding(id, landing);
  const playerName = payload.playerName || nameHint || resolveFullName(landing);

  const [stored, cardRecommendations] = await Promise.all([
    getStoredPlayerScore(id).catch((err) => {
      console.error(`[opportunitesAnalysis] score enregistré illisible pour ${id}:`, err?.message ?? err);
      return null;
    }),
    getCardSuggestions(playerName),
  ]);
  const computed = stored?.data?.factors ? null : computeFactorScores(payload);
  const factors = stored?.data?.factors ?? computed.scores;
  const rawScore = Number(stored?.data?.score ?? computed?.weightedScore);
  const investmentScore = Math.round(Math.min(10, Math.max(0, rawScore || 0)) * 10) / 10;

  const base = {
    playerId: id,
    playerName,
    team: resolveTeamLabel(landing),
    age: payload.ageYears,
    position: resolvePosition(landing),
    headshotUrl: resolveHeadshotUrl(landing, id),
    investmentScore,
    factors,
    cardRecommendations,
    verdict: verdictFromScore(investmentScore),
  };

  let comment = null;
  const apiKey = getDeepseekApiKey();
  if (apiKey) {
    try {
      comment = await fetchComment(apiKey, { base, payload });
    } catch (err) {
      console.error(`[opportunitesAnalysis] commentaire IA indisponible pour ${id}:`, err?.message ?? err);
    }
  }

  const data = {
    ...base,
    verdictReasoning: comment?.verdictReasoning ?? factualComment(playerName, payload),
    risks: comment?.risks ?? [],
  };
  // Un commentaire manqué (panne passagère) n'est pas gardé 2 h.
  if (comment || !apiKey) playerAnalysisCache.set(id, { fetchedAt: Date.now(), data });
  return { ok: true, data };
}
