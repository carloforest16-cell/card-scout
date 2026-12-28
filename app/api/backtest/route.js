import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { verifyAdminToken } from "@/lib/adminAuth";
import { backtestWindow, computeBacktest, MIN_RELIABLE_SAMPLE } from "@/lib/backtest";
import { readJsonCache, writeJsonCache } from "@/lib/persistentCache";
import { readAllRows as readAll } from "@/lib/supabasePaging";
import { getSupabaseAdmin } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const HORIZONS = [30, 60, 90];
// Prix et scores changent une fois par jour ; le calcul lit ~20 000 lignes (~10 s).
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;

/** @param {number} horizonDays */
async function getBacktest(horizonDays) {
  const key = `backtest-v1:${horizonDays}`;
  const cached = await readJsonCache(key);
  if (cached?.result && Date.now() - Number(cached.fetchedAt) < CACHE_TTL_MS) return cached.result;
  const result = await loadBacktest(horizonDays);
  await writeJsonCache(key, { fetchedAt: Date.now(), result });
  return result;
}

/** @param {number} horizonDays */
async function loadBacktest(horizonDays) {
  const db = getSupabaseAdmin();
  const win = backtestWindow(horizonDays);

  const [startPrices, recentPrices, scoreRows, players] = await Promise.all([
    readAll((a, b) =>
      db
        .from("card_price_history")
        .select("player_name, card_type, grade, snapshot_date, median_price_cad")
        .neq("card_type", "ALL")
        .gte("snapshot_date", win.startFrom)
        .lte("snapshot_date", win.startTo)
        .order("id")
        .range(a, b)
    ),
    readAll((a, b) =>
      db
        .from("card_price_history")
        .select("player_name, card_type, grade, snapshot_date, median_price_cad")
        .neq("card_type", "ALL")
        .gte("snapshot_date", win.recentFrom)
        .order("id")
        .range(a, b)
    ),
    readAll((a, b) =>
      db
        .from("player_scores_history")
        .select("player_id, score, snapshot_date")
        .gte("snapshot_date", win.scoreFrom)
        .lte("snapshot_date", win.scoreTo)
        // Jamais `.order("id")` ici : Postgres parcourt alors toute la table
        // (160 000+ lignes) et dépasse le délai permis → page en erreur 500.
        .order("snapshot_date")
        .order("player_id")
        .range(a, b)
    ),
    readAll((a, b) =>
      db
        .from("player_scores")
        .select("player_id, player_name, team, headshot_url")
        .order("player_id")
        .range(a, b)
    ),
  ]);

  return computeBacktest({
    priceRows: [...startPrices, ...recentPrices],
    scoreRows,
    players,
    horizonDays,
  });
}

/**
 * GET /api/backtest?days=60
 *
 * Score de chaque joueur à T (= il y a `days` jours) vs variation du prix de
 * SES MÊMES cartes depuis (cohortes appariées, voir lib/backtest.js).
 *
 * Tant que le résultat n'est pas statistiquement fiable (échantillon trop
 * petit), le public ne reçoit que la taille d'échantillon + un message ;
 * seul un admin connecté (cookie `admin_session`) voit l'aperçu complet.
 */
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const requested = Number(searchParams.get("days") || 60);
  const horizonDays = HORIZONS.includes(requested) ? requested : 60;

  const cookieStore = await cookies();
  const isAdmin = verifyAdminToken(cookieStore.get("admin_session")?.value);

  try {
    const result = await getBacktest(horizonDays);

    if (!result.reliable && !isAdmin) {
      return NextResponse.json({
        ok: true,
        reliable: false,
        horizonDays,
        sampleSize: result.sampleSize,
        minSample: MIN_RELIABLE_SAMPLE,
        message:
          result.sampleSize === 0
            ? "Collecte de données en cours — pas encore assez d'historique de prix sur cette fenêtre."
            : `Échantillon encore trop petit (${result.sampleSize} joueurs sur ${MIN_RELIABLE_SAMPLE} requis) pour tirer une conclusion honnête.`,
      });
    }

    return NextResponse.json({
      ok: true,
      preview: !result.reliable,
      priceSource: "active_listings",
      minSample: MIN_RELIABLE_SAMPLE,
      ...result,
    });
  } catch (err) {
    console.error("[api/backtest] échec du calcul:", err?.message ?? err);
    return NextResponse.json({ ok: false, error: "Backtest indisponible" }, { status: 500 });
  }
}
