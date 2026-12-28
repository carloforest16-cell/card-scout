import { EBAY_PAUSED, EBAY_PAUSED_MESSAGE } from "@/lib/ebayPause";
import "server-only";

import { toAffiliateUrl } from "@/lib/ebayAffiliate";
import {
  ageYearsFromBirthDate,
  buildScorePayloadFromLanding,
  scoreCardScoutWithClaude,
} from "@/lib/cardScoutScore";
import { extractCardFingerprint } from "@/lib/cardNumberExtractor";
import { scoreListingsForInvestment } from "@/lib/dealInvestmentScore";
import {
  detectCardGroup,
  getEbayMedianAndCountForPlayer,
  realisticMedian,
} from "@/lib/dealFinder";
import {
  fetchEbayItemByLegacyId,
  listingPriceToCad,
  resolveEbayBearerToken,
} from "@/lib/ebayServer";
import { getMarketValue } from "@/lib/marketValue";
import { fetchPlayerLanding } from "@/lib/nhlPlayerLanding";

const NHL_PLAYER_SEARCH = "https://search.d3.nhle.com/api/v1/search/player";
const EBAY_SEARCH = "https://api.ebay.com/buy/browse/v1/item_summary/search";

/** Types de cartes premium qui s'apprécient davantage. */
const PREMIUM_GROUPS = /Gradée|Auto|RPA|Young Guns|Numéroté|Cup|Clear Cut|Patch/i;

/**
 * Extrait l'ID legacy d'une URL eBay (/itm/123..., ?item=123, ou nombre brut).
 * @param {string} input
 * @returns {string | null}
 */
export function parseEbayItemId(input) {
  const s = String(input ?? "").trim();
  if (!s) return null;
  const itm = s.match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})/);
  if (itm) return itm[1];
  const q = s.match(/[?&](?:item|itemId|legacy_item_id)=(\d{9,15})/i);
  if (q) return q[1];
  const bare = s.match(/^(\d{9,15})$/);
  if (bare) return bare[1];
  return null;
}

/** Mots de jargon de carte à exclure des candidats de noms de joueur. */
const CARD_JARGON = new Set([
  "series", "young", "guns", "renewed", "rookie", "near", "mint", "condition",
  "upper", "deck", "opc", "auto", "autograph", "autographs", "signed", "canvas",
  "gold", "silver", "platinum", "ice", "artifacts", "trilogy", "premier",
  "exclusives", "retro", "parallel", "patch", "relic", "cup", "fleer", "ultra",
  "tim", "hortons", "black", "diamond", "game", "used", "spx", "mvp", "allure",
  "credentials", "outburst", "dazzlers", "seismic", "ultimate", "tribute",
  "display", "tribute", "rainbow", "refractor", "holo", "prizm", "mosaic",
  "select", "chronology", "extended", "future", "watch", "acetate", "clear",
  "cut", "national", "hockey", "card", "cards", "the", "psa", "bgs", "sgc",
  "cgc", "gem", "low", "pop", "case", "hit", "sp", "rc", "nm",
]);

/**
 * Candidats de noms de joueur dans un titre : séquences de 2+ mots capitalisés
 * qui ne sont pas du jargon de carte. Gère le nom où qu'il soit (début/milieu).
 * @param {string} title
 * @returns {string[]}
 */
function nameCandidates(title) {
  const words = String(title ?? "").split(/\s+/);
  const out = [];
  let run = [];
  for (const w of words) {
    const clean = w.replace(/[^A-Za-z'-]/g, "");
    const isName =
      /^[A-Z][a-zA-Z'-]+$/.test(clean) &&
      clean.length >= 2 &&
      !CARD_JARGON.has(clean.toLowerCase());
    if (isName) {
      run.push(clean);
    } else {
      if (run.length >= 2) out.push(run.join(" "));
      run = [];
    }
  }
  if (run.length >= 2) out.push(run.join(" "));
  // Noms complets (plus longs) d'abord.
  return [...new Set(out)].sort((a, b) => b.length - a.length);
}

/** Détecte le grade (PSA/BGS/SGC…) directement dans le titre. */
function detectGradeFromTitle(title) {
  const m = String(title ?? "").match(
    /\b(PSA|BGS|SGC|CGC|CSG)\s*(10|9\.5|9|8\.5|8)\b/i
  );
  return m ? `${m[1].toUpperCase()} ${m[2]}` : null;
}

const TEAM_NOISE =
  /\b(montreal|canadiens|toronto|maple|leafs|boston|bruins|edmonton|oilers|calgary|flames|vancouver|canucks|ottawa|senators|winnipeg|jets|buffalo|sabres|chicago|blackhawks|detroit|red\s*wings|minnesota|wild|colorado|avalanche|dallas|stars|st\.?\s*louis|blues|nashville|predators|columbus|blue\s*jackets|florida|panthers|tampa|bay|lightning|washington|capitals|philadelphia|flyers|pittsburgh|penguins|new\s*jersey|devils|islanders|rangers|carolina|hurricanes|seattle|kraken|vegas|golden\s*knights|anaheim|ducks|los\s*angeles|kings|san\s*jose|sharks|arizona|utah|coyotes)\b/gi;

/**
 * Requête eBay ciblée pour des comparables de CETTE carte : on retire les
 * numéros de carte et noms d'équipe (trop spécifiques) mais on garde
 * année + set + parallèle + joueur + grade.
 */
function buildComparableQuery(title) {
  return String(title ?? "")
    .replace(/#\s*[A-Za-z]*-?\d+/g, " ")
    .replace(TEAM_NOISE, " ")
    .replace(/\b(mint|gem|near|nm|card|cards|hockey|sports?|trading|the)\b/gi, " ")
    .replace(/[^\w\s./-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 70);
}

/**
 * Cherche un joueur NHL ; retourne le meilleur match (nom dans le titre, actif).
 */
async function resolvePlayer(query, title) {
  const q = String(query ?? "").trim();
  if (!q) return null;
  const url = new URL(NHL_PLAYER_SEARCH);
  url.searchParams.set("q", q);
  url.searchParams.set("culture", "en");
  url.searchParams.set("limit", "20");

  let res;
  try {
    res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "CardMetrics/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.error("[analyzeListing] resolvePlayer fetch failed:", err?.message ?? err);
    return null;
  }
  if (!res.ok) return null;
  let data;
  try {
    data = await res.json();
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length === 0) return null;

  const titleLower = String(title ?? "").toLowerCase();
  const scored = data
    .filter((r) => r?.playerId != null && r?.name)
    .map((r) => {
      const name = String(r.name);
      const nameLower = name.toLowerCase();
      const tokens = nameLower.split(/\s+/).filter(Boolean);
      // Tokens UNIQUES — « Ivan Ivan » ne compte qu'un seul token distinct,
      // sinon il « match » trivialement n'importe quel titre contenant « ivan ».
      const distinct = new Set(tokens.filter((t) => titleLower.includes(t)));
      // Bonus fort si le nom complet apparaît tel quel, plus faible pour le
      // seul nom de famille — départage les homonymes avec premier prénom commun.
      const fullMatch = titleLower.includes(nameLower) ? 100 : 0;
      const lastName = tokens[tokens.length - 1];
      const lastMatch = lastName && titleLower.includes(lastName) ? 10 : 0;
      const score = fullMatch + lastMatch + distinct.size;
      return {
        playerId: String(r.playerId),
        name,
        active: r.teamAbbrev != null,
        inTitle: distinct.size,
        score,
      };
    })
    .sort((a, b) => b.score - a.score || Number(b.active) - Number(a.active));
  return scored[0] ?? null;
}

/**
 * Recherche eBay générique (port inclus). Exclut l'annonce analysée.
 * @returns {Promise<Array<{ title: string; priceCad: number; url: string | null }>>}
 */
async function fetchComparables(query, excludeId) {
  const token = await resolveEbayBearerToken();
  if (!token || !query) return [];
  const mp = process.env.EBAY_MARKETPLACE_ID?.trim() || "EBAY_CA";
  const url = new URL(EBAY_SEARCH);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "50");

  let res;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": mp,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.error("[analyzeListing] fetchComparables fetch failed:", err?.message ?? err);
    return [];
  }
  if (!res.ok) return [];
  let data;
  try {
    data = await res.json();
  } catch {
    return [];
  }
  const items = Array.isArray(data?.itemSummaries) ? data.itemSummaries : [];
  const out = [];
  for (const it of items) {
    if (excludeId && String(it?.legacyItemId ?? "") === String(excludeId)) continue;
    const cur = it?.price?.currency;
    const base = listingPriceToCad(it?.price?.value, cur);
    if (base == null) continue;
    // `shippingCad` distingue trois états, et cette distinction compte pour la
    // comparaison des alternatives plus bas :
    //   0    → port gratuit ANNONCÉ par le vendeur (info fiable)
    //   > 0  → port connu
    //   null → eBay n'annonce rien (port calculé selon la destination) = INCONNU
    // `listingPriceToCad` renvoie null pour une valeur <= 0, donc le port
    // gratuit doit être détecté avant l'appel sous peine d'être confondu avec
    // un port inconnu.
    let ship = null;
    const opt = Array.isArray(it?.shippingOptions) ? it.shippingOptions[0] : null;
    const rawShip = opt?.shippingCost?.value;
    if (rawShip != null) {
      const n = Number(rawShip);
      if (Number.isFinite(n) && n === 0) {
        ship = 0;
      } else {
        const s = listingPriceToCad(rawShip, opt.shippingCost.currency ?? cur);
        if (s != null) ship = s;
      }
    }
    const shipAmount = ship ?? 0;
    out.push({
      title: typeof it?.title === "string" ? it.title : "",
      priceCad: Math.round((base + shipAmount) * 100) / 100,
      basePriceCad: base,
      shippingCad: ship,
      url: toAffiliateUrl(it?.itemWebUrl) ?? null,
    });
  }
  return out;
}

/**
 * Projection de prix sur 5 ans (modèle transparent : croissance annuelle dérivée
 * de la qualité joueur, jeunesse, momentum, désirabilité du type, gradation).
 */
function computeProjection(base, { score, ageFactor, momentumFactor, group, grade }) {
  if (!Number.isFinite(base) || base <= 0) return null;

  let g = 0.02; // marché de base ~2%/an
  if (Number.isFinite(score)) g += (score - 5) * 0.018; // qualité joueur
  if (Number.isFinite(ageFactor)) g += (ageFactor - 5) * 0.008; // jeunesse = runway
  if (Number.isFinite(momentumFactor)) g += (momentumFactor - 5) * 0.005;
  if (PREMIUM_GROUPS.test(String(group ?? ""))) g += 0.03; // type désirable
  if (grade) g += 0.015; // gradée = liquidité
  g = Math.max(-0.08, Math.min(0.22, g));

  const now = new Date().getFullYear();
  const points = [];
  for (let y = 0; y <= 5; y++) {
    points.push({
      year: now + y,
      low: Math.round(base * Math.pow(1 + Math.max(-0.12, g - 0.08), y)),
      mid: Math.round(base * Math.pow(1 + g, y)),
      high: Math.round(base * Math.pow(1 + g + 0.06, y)),
    });
  }
  return { annualGrowthPct: Math.round(g * 1000) / 10, points };
}

/**
 * Analyse complète d'une annonce eBay.
 * @param {string} urlOrId
 */
export async function analyzeEbayListing(urlOrId) {
  const itemId = parseEbayItemId(urlOrId);
  if (!itemId) {
    return {
      ok: false,
      error:
        "URL eBay invalide. Colle un lien d'annonce du type ebay.ca/itm/123456789012.",
    };
  }

  if (EBAY_PAUSED) return { ok: false, error: EBAY_PAUSED_MESSAGE };

  const item = await fetchEbayItemByLegacyId(itemId);
  if (!item || !item.title) {
    return {
      ok: false,
      error: "Annonce introuvable sur eBay (expirée, vendue, ou ID invalide ?).",
    };
  }

  const group = detectCardGroup(item.title);
  const grade = detectGradeFromTitle(item.title);
  const yearMatch = item.title.match(/\b(20\d{2})\b/);
  const year = yearMatch ? yearMatch[1] : null;

  // Joueur : caractéristique « Player » d'eBay d'abord (fiable), sinon candidats
  // de noms extraits du titre (gère le nom en milieu de titre, ex. Young Guns).
  let player = null;
  if (item.playerHint) {
    player = await resolvePlayer(item.playerHint, `${item.title} ${item.playerHint}`);
  }
  if (!player || player.inTitle < 1) {
    for (const cand of nameCandidates(item.title)) {
      const match = await resolvePlayer(cand, item.title);
      if (match && match.inTitle >= 2) {
        player = match;
        break;
      }
    }
  }

  // 1) Score joueur (réutilise le moteur Card Metrics, caché).
  let playerLanding = null;
  let cardScout = null;
  if (player) {
    playerLanding = await fetchPlayerLanding(player.playerId);
    if (playerLanding) {
      const landing = playerLanding;
      const payload = buildScorePayloadFromLanding(player.playerId, landing);
      const { medianPriceCad, listingCount, dealGapPct } =
        await getEbayMedianAndCountForPlayer(player.name);
      const scored = await scoreCardScoutWithClaude(
        payload,
        medianPriceCad,
        listingCount,
        dealGapPct
      );
      if (scored?.ok) {
        cardScout = {
          score: scored.score,
          verdict: scored.verdict,
          factors: scored.factors,
          reasoning: scored.reasoning,
        };
      } else if (scored?.factors) {
        // Fallback : IA indisponible mais on a le score mathématique
        const mathScore = Number(scored.factors?.weightedScore);
        const composite = Number.isFinite(mathScore) ? Math.round(mathScore * 10) / 10 : null;
        cardScout = {
          score: composite,
          verdict: null,
          factors: scored.factors,
          reasoning: null,
          mathOnly: true,
        };
      }
    }
  }

  // 2) Juste-valeur via recherche eBay CIBLÉE sur cette carte exacte, filtrée
  //    par type (et grade si gradée) pour ne pas mélanger les variantes.
  let fairValue = null;
  let alternatives = [];

  // Comparables eBay actifs → alternatives moins chères (+ fallback de cote).
  const query = buildComparableQuery(item.title);
  const comps = await fetchComparables(query, itemId);
  const matched = comps.filter((c) => {
    if (group && detectCardGroup(c.title) !== group) return false;
    if (grade && detectGradeFromTitle(c.title) !== grade) return false;
    return true;
  });
  // Dual / checklist / multi-player = produit fondamentalement différent
  // (ex. « Levshunov, Demidov #250 » ≠ Young Guns solo). On ne mélange pas.
  // Séparateurs détectés : / & , et . Aussi : mot-clés explicites.
  const isDualCard = (t) => {
    const s = String(t ?? "");
    if (/\bchecklist\b|\bdual\b|\bduo\b|\btwo\s*player\b/i.test(s)) return true;
    // « Prénom Nom [sép] Prénom Nom » avec séparateur /, &, ,, +
    if (
      /\b[A-Z][a-z]+\s+[A-Z][a-z]+\s*[/&,+]\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/.test(s)
    )
      return true;
    return false;
  };

  // Annonces-lot où l'acheteur choisit la carte (le prix affiché est celui de
  // la carte la moins chère du lot, pas de la carte précise) : « You Pick »,
  // « Your Choice », « U-Pick », « Lot of », etc.
  const isPickLot = (t) => {
    const s = String(t ?? "");
    return (
      /\byou\s*pick\b|\byour\s*pick\b|\bpick\s*your\b|\byour\s*choice\b|\bu[\s-]?pick\b|\blot\s*of\b|\bchoose\b/i.test(s) ||
      // Packs scellés / boîtes / blasters : tirage aléatoire, pas la carte précise.
      /\b(?:sealed|unopened)\b.*\b(?:pack|packs|box|blaster|hobby|hanger|tin|fat|jumbo\s*pack)\b/i.test(s) ||
      /\b\d+\s*(?:sealed\s*)?(?:pack|packs)\b/i.test(s) ||
      // Listings « collection » / « bulk » / « 100 cards »
      /\b\d{2,}\s*cards?\b/i.test(s)
    );
  };

  // Variantes physiques distinctes : Jumbo (~4×6 po), Oversized, Box Topper,
  // 5×7, Blow-up, Tin. Même n° de carte mais SKU et valeur différents.
  const variantTag = (t) => {
    const s = String(t ?? "").toLowerCase();
    if (/\bjumbo\b|\boversized?\b|\bblow[\s-]?up\b/.test(s)) return "jumbo";
    if (/\bbox\s*topper\b/.test(s)) return "box-topper";
    if (/\b5\s*x\s*7\b/.test(s)) return "5x7";
    if (/\btin\b(?!\s*foil)/.test(s)) return "tin";
    return "standard";
  };

  const itemIsDual = isDualCard(item.title);
  const itemVariant = variantTag(item.title);

  // Comparaison à base IDENTIQUE. `item.priceCad` inclut toujours le port (API
  // item detail), alors qu'un comparable dont eBay n'annonce pas le port n'a
  // que son prix de base. Comparer les deux directement présentait une annonce
  // à 127 $ + port inconnu comme « moins chère » qu'une à 105,94 $ + 24,46 $ —
  // alors que son coût réel était supérieur.
  // Règle : port connu des deux côtés → on compare les totaux. Port inconnu
  // côté comparable → on compare les prix de base. Conservateur par choix : on
  // préfère rater une vraie alternative que d'en annoncer une fausse.
  const itemBaseCad = Math.round((item.priceCad - (item.shippingCad ?? 0)) * 100) / 100;
  const compBasis = (c) => (c.shippingCad != null ? c.priceCad : c.basePriceCad);
  const itemBasis = (c) => (c.shippingCad != null ? item.priceCad : itemBaseCad);

  alternatives = matched
    .filter(
      (c) =>
        compBasis(c) < itemBasis(c) &&
        !isPickLot(c.title) &&
        isDualCard(c.title) === itemIsDual &&
        variantTag(c.title) === itemVariant
    )
    .sort((a, b) => compBasis(a) - compBasis(b))
    .slice(0, 4);

  // Cote : médiane des annonces actives eBay (prix demandés — indicatif).
  if (matched.length >= 2) {
    const prices = matched.map((c) => c.priceCad).filter((p) => p > 0);
    const fair = Math.round(realisticMedian(prices) * 100) / 100;
    fairValue = {
      fairValueCad: fair,
      source: "ebay_active",
      comps: prices.length,
      confidence: prices.length >= 8 ? "high" : prices.length >= 4 ? "medium" : "low",
      deltaPct: Math.round(((item.priceCad - fair) / fair) * 100),
      trusted: prices.length >= 4,
    };
  }

  // 2.5) Cote via lib/marketValue.js — préfère les ventes réelles 130point
  // quand assez de comps existent (≥3, fenêtre 120j), sinon garde le
  // fallback "ebay_active" ci-dessus tel quel (comportement inchangé).
  // /analyse n'avait jamais tenté 130point avant cette tâche.
  try {
    // `player.name` est indispensable : sans lui, `detectPlayerLastName` échoue
    // sur les titres qui placent le joueur APRÈS le set (« Upper Deck 2025-26
    // Series 1 Ivan Demidov … Young Guns »), l'empreinte renvoie null et on
    // retombait sur `buildComparableQuery` — qui SUPPRIME le n° de carte et
    // interroge donc 130point sur une cohorte plus large. D'où deux cotes
    // différentes pour la même carte entre /deals et /analyse.
    // `lib/dealFinder.js` passe déjà le nom de la même façon : une seule
    // construction de requête = une seule cote.
    const fp = extractCardFingerprint(item.title, player?.name);
    const soldQuery = fp?.searchQuery || query;
    const marketValue = await getMarketValue({
      query: soldQuery,
      sampleTitle: item.title,
      // Repli élargi si la requête fingerprint donne < 3 comps : la requête
      // de recherche originale de l'utilisateur, plus large.
      fallbackQuery: soldQuery !== query ? query : null,
      askingValueCad: fairValue?.fairValueCad ?? null,
      askingSampleSize: fairValue?.comps ?? 0,
    });
    if (marketValue.source === "sold") {
      const fair = marketValue.valueCad;
      fairValue = {
        fairValueCad: fair,
        source: "sold",
        comps: marketValue.sampleSize,
        confidence: marketValue.confidence,
        deltaPct: Math.round(((item.priceCad - fair) / fair) * 100),
        trusted: true, // ventes réelles ≥3 comps : plus fiable que le seuil eBay actif
      };
    }
    if (fairValue) fairValue.marketValueMeta = marketValue;
  } catch (err) {
    // Fallback : on garde fairValue tel que calculé ci-dessus (ou null) —
    // mais jamais en silence (cf. bug prod juin, cache servi 2 semaines sans trace).
    console.error("[analyzeListing] getMarketValue failed, fallback ebay_active:", err?.message ?? err);
  }

  // 3) Projection de prix 5 ans.
  const projBase = fairValue?.fairValueCad ?? item.priceCad;
  const projection = computeProjection(projBase, {
    score: cardScout?.score,
    ageFactor: cardScout?.factors?.age?.score,
    momentumFactor: cardScout?.factors?.momentum?.score,
    group,
    grade,
  });

  // 3.5) Score d'investissement pour cette annonce précise.
  let listingScore = null;
  if (player?.name) {
    const marketPriceCad = fairValue?.trusted ? fairValue.fairValueCad : item.priceCad;
    const percentOfMarket = fairValue?.trusted
      ? Math.round((item.priceCad / fairValue.fairValueCad) * 100)
      : 100;
    let playerCtx = null;
    if (playerLanding) {
      const sub = playerLanding.featuredStats?.regularSeason?.subSeason;
      const gp = sub?.gamesPlayed != null ? Number(sub.gamesPlayed) : null;
      const goals = sub?.goals != null ? Number(sub.goals) : null;
      const assists = sub?.assists != null ? Number(sub.assists) : null;
      const points = sub?.points != null ? Number(sub.points) : null;
      const ppg = gp && gp > 0 && points != null ? Math.round((points / gp) * 1000) / 1000 : null;
      const bd = playerLanding.birthDate ?? playerLanding.player?.birthDate ?? null;
      playerCtx = {
        cardMetricsScore: cardScout?.score ?? null,
        ageYears: ageYearsFromBirthDate(bd),
        position: playerLanding.position ? String(playerLanding.position).toUpperCase() : null,
        teamAbbrev: playerLanding.currentTeamAbbrev ?? playerLanding.lastTeamAbbrev ?? null,
        pointsPerGame: ppg,
        gamesPlayed: gp,
        goals,
        assists,
      };
    }
    const scoreResult = await scoreListingsForInvestment(
      player.name,
      [{ listingIndex: 0, title: item.title, price: item.priceCad, groupType: group ?? "Unknown", marketPrice: marketPriceCad, percentOfMarket }],
      playerCtx
    );
    if (scoreResult.ok && scoreResult.scores?.length > 0) {
      listingScore = scoreResult.scores[0];
    }
  }

  return {
    ok: true,
    listing: {
      title: item.title,
      priceCad: item.priceCad,
      shippingCad: item.shippingCad,
      imageUrl: item.imageUrl,
      condition: item.condition,
      url: item.url,
    },
    card: { group, grade, year },
    player: player ? { id: player.playerId, name: player.name } : null,
    cardScout,
    fairValue,
    alternatives,
    projection,
    listingScore,
  };
}
