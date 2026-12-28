import { EBAY_PAUSED } from "@/lib/ebayPause";
import "server-only";

import { getSupabaseAdmin } from "@/lib/supabaseServer";
import { readHottestCacheOnly, HOTTEST_CACHE_TTL_MS } from "@/lib/dealsHottest";
import { readAuctionCacheOnly, AUCTION_CACHE_TTL_MS } from "@/lib/auctionDeals";
import { readOpportunitesCacheOnly, CACHE_TTL_MS as OPPORTUNITES_CACHE_TTL_MS } from "@/lib/opportunitesTop";

/**
 * Cadence attendue par cron (en heures, avec marge), dérivée de vercel.json.
 * Au-delà de ce seuil sans exécution → flag "stale" (le cron n'a pas tourné,
 * pas forcément qu'il a échoué).
 */
const EXPECTED_INTERVAL_HOURS = {
  trending: 30,
  hottest: 30,
  "recompute-scores": 24 * 8,
  opportunites: 24 * 16,
  "price-alerts": 30,
  "watchlist-alerts": 30,
  "weekly-picks": 24 * 8,
  "card-prices": 24 * 4,
  auctions: 30,
  "daily-digest": 30,
  "snapshot-scores": 30,
  "enrich-scores": 30,
  "welcome-emails": 30,
  "sync-players": 30,
  "sold-listings": 30,
  "warm-deals": 30,
};

/**
 * Pipelines dont un cron « ok » ne prouve pas qu'ils marchent vraiment
 * (leçon de l'été 2026 : 130point mort 6 semaines avec tous les crons au vert).
 *  - alertes : GitHub Actions doit les relancer toutes les 15 min — moins de
 *    3 passages en 3 h = workflow suspendu ou en panne (le cron Vercel
 *    quotidien seul ne suffit pas à tenir la promesse des alertes) ;
 *  - ventes réelles (sold_listings) : des ventes doivent être réglées, et les
 *    enchères notées ne doivent pas s'accumuler sans règlement.
 * @param {ReturnType<typeof getSupabaseAdmin>} db
 * @param {Array<{ cron_name: string; ran_at: string }>} runs
 */
async function checkPipelines(db, runs) {
  const now = Date.now();
  const since3h = now - 3 * 3_600_000;
  const alertRuns = runs.filter(
    (r) => r.cron_name === "price-alerts" && new Date(r.ran_at).getTime() >= since3h
  ).length;
  const pipelines = [
    {
      pipeline: "alertes-15-min",
      warn: alertRuns < 3,
      detail: `${alertRuns} passage(s) de price-alerts en 3 h (attendu ≈ 12)`,
    },
  ];

  if (EBAY_PAUSED) return pipelines;

  try {
    const since72h = new Date(now - 72 * 3_600_000).toISOString();
    const before48h = new Date(now - 48 * 3_600_000).toISOString();
    const [sold, stuck] = await Promise.all([
      db.from("sold_listings").select("*", { count: "exact", head: true }).eq("status", "sold").gte("settled_at", since72h),
      db.from("sold_listings").select("*", { count: "exact", head: true }).eq("status", "pending").lt("end_at", before48h),
    ]);
    if (sold.error || stuck.error) throw new Error((sold.error ?? stuck.error).message);
    pipelines.push({
      pipeline: "ventes-reelles",
      warn: (sold.count ?? 0) === 0 || (stuck.count ?? 0) > 300,
      detail: `${sold.count ?? 0} vente(s) réglée(s) en 72 h · ${stuck.count ?? 0} enchère(s) finie(s) depuis 48 h+ non réglée(s)`,
    });
  } catch (err) {
    console.error("[healthReport] contrôle sold_listings échoué:", err?.message ?? err);
    pipelines.push({ pipeline: "ventes-reelles", warn: true, detail: `contrôle impossible : ${err?.message ?? err}` });
  }

  return pipelines;
}

/** Pages et API visitées chaque jour, comme le ferait un visiteur. */
const PROBED_PATHS = [
  "/",
  "/deals",
  "/opportunites",
  "/encheres",
  "/recrues",
  "/api/joueurs?limit=1",
  "/api/pulse",
  "/api/recrues",
  "/api/backtest?days=60",
];

/**
 * Visite le site public. Complète le smoke test GitHub, que GitHub coupe tout
 * seul après 60 jours sans commit (arrivé le 2026-11-29).
 */
async function probePublicSite() {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.cardmetrics.io").replace(/\/$/, "");
  const results = await Promise.all(
    PROBED_PATHS.map(async (path) => {
      try {
        const res = await fetch(`${base}${path}`, {
          cache: "no-store",
          signal: AbortSignal.timeout(25_000),
        });
        await res.body?.cancel();
        return res.ok ? null : `${path} (${res.status})`;
      } catch (err) {
        return `${path} (${err?.name === "TimeoutError" ? "trop lent" : "injoignable"})`;
      }
    })
  );
  const broken = results.filter(Boolean);
  return {
    pipeline: "pages-publiques",
    warn: broken.length > 0,
    detail: broken.length ? `en panne : ${broken.join(", ")}` : `${PROBED_PATHS.length} pages répondent`,
  };
}

/**
 * Caches clés dont la fraîcheur est surveillée. Le cache sold prices
 * (130point) est exclu : il est keyé par requête de recherche, pas de cache
 * global unique à surveiller.
 */
async function checkCaches() {
  const [hottest, auctions, opportunites] = await Promise.all([
    readHottestCacheOnly("raw").catch(() => null),
    readAuctionCacheOnly().catch(() => null),
    readOpportunitesCacheOnly().catch(() => null),
  ]);

  const now = Date.now();
  function toEntry(name, entry, ttlMs) {
    if (!entry?.fetchedAt) {
      return { cache: name, fetchedAt: null, ageHours: null, ttlHours: ttlMs / 3_600_000, stale: true, missing: true };
    }
    const ageMs = now - entry.fetchedAt;
    return {
      cache: name,
      fetchedAt: new Date(entry.fetchedAt).toISOString(),
      ageHours: Math.round((ageMs / 3_600_000) * 10) / 10,
      ttlHours: ttlMs / 3_600_000,
      stale: ageMs > ttlMs,
      missing: false,
    };
  }

  return [
    // Caches eBay : forcément vieux pendant la pause, pas une panne.
    ...(EBAY_PAUSED
      ? []
      : [
          toEntry("hottest", hottest, HOTTEST_CACHE_TTL_MS),
          toEntry("auctions", auctions, AUCTION_CACHE_TTL_MS),
        ]),
    toEntry("opportunites", opportunites, OPPORTUNITES_CACHE_TTL_MS),
  ];
}

/**
 * Agrège le dernier run de chaque cron (cron_runs) et la fraîcheur des
 * caches clés en un verdict global ok | warn | error. Partagé entre
 * GET /api/health et le cron sentinelle (/api/cron/health-check).
 * @param {{ probeSite?: boolean }} [options] probeSite : visite aussi les pages publiques (cron seulement)
 * @returns {Promise<{ ok: true; verdict: "ok"|"warn"|"error"; crons: object[]; caches: object[] } | { ok: false; error: string }>}
 */
export async function buildHealthReport({ probeSite = false } = {}) {
  const db = getSupabaseAdmin();
  // Dernier passage PAR cron (une requête chacun) : avec les alertes toutes
  // les 15 min (~190 lignes/jour), une fenêtre globale « 300 derniers runs »
  // faisait sortir les crons hebdomadaires → faux « never_ran » → faux
  // courriel d'erreur.
  const cronNames = Object.keys(EXPECTED_INTERVAL_HOURS);
  const since3h = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const [latestRes, recentRes] = await Promise.all([
    Promise.all(
      cronNames.map((name) =>
        db
          .from("cron_runs")
          .select("cron_name, ran_at, status, rows_affected, duration_ms, detail")
          .eq("cron_name", name)
          .order("ran_at", { ascending: false })
          .limit(1)
      )
    ),
    db.from("cron_runs").select("cron_name, ran_at").eq("cron_name", "price-alerts").gte("ran_at", since3h),
  ]);

  const failedQuery = [...latestRes, recentRes].find((r) => r.error);
  if (failedQuery) {
    return { ok: false, error: failedQuery.error.message };
  }

  const latestByCron = new Map();
  for (const res of latestRes) {
    const row = res.data?.[0];
    if (row) latestByCron.set(row.cron_name, row);
  }

  const now = Date.now();
  const crons = Object.keys(EXPECTED_INTERVAL_HOURS).map((cronName) => {
    const row = latestByCron.get(cronName);
    if (!row) {
      return {
        cron: cronName,
        lastRun: null,
        ageHours: null,
        status: "never_ran",
        stale: true,
      };
    }
    const ranAtMs = new Date(row.ran_at).getTime();
    const ageHours = Math.round(((now - ranAtMs) / 3_600_000) * 10) / 10;
    const expected = EXPECTED_INTERVAL_HOURS[cronName];
    const stale = ageHours > expected;
    return {
      cron: cronName,
      lastRun: row.ran_at,
      ageHours,
      status: row.status,
      rowsAffected: row.rows_affected,
      durationMs: row.duration_ms,
      stale,
    };
  });

  const [caches, pipelines, site] = await Promise.all([
    checkCaches(),
    checkPipelines(db, recentRes.data ?? []),
    probeSite ? probePublicSite() : null,
  ]);
  if (site) pipelines.push(site);

  // Sentinelle table players (annuaire joueurs)
  let playersCheck = { count: null, stale: false, warn: false };
  try {
    const { count } = await db.from("players").select("*", { count: "exact", head: true });
    const { data: latestSync } = await db
      .from("players")
      .select("synced_at")
      .order("synced_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const syncedAt = latestSync?.synced_at ? new Date(latestSync.synced_at).getTime() : 0;
    const staleDays = (Date.now() - syncedAt) / 86400_000;
    playersCheck = {
      count: count ?? 0,
      lastSyncedAt: latestSync?.synced_at ?? null,
      staleDays: Math.round(staleDays * 10) / 10,
      warn: (count ?? 0) < 500 || staleDays > 3,
    };
  } catch { /* table peut ne pas exister encore */ }

  const anyCronError = crons.some((c) => c.status === "error");
  const anyCronNeverRan = crons.some((c) => c.status === "never_ran");
  const anyCronStale = crons.some((c) => c.stale && c.status !== "never_ran");
  const anyCacheMissing = caches.some((c) => c.missing);
  const anyCacheStale = caches.some((c) => c.stale);

  let verdict = "ok";
  if (anyCronError || anyCronNeverRan || anyCacheMissing) {
    verdict = "error";
  } else if (anyCronStale || anyCacheStale || playersCheck.warn || pipelines.some((p) => p.warn)) {
    verdict = "warn";
  }

  return { ok: true, verdict, crons, caches, players: playersCheck, pipelines };
}
