import "server-only";

import { describeCohortKey } from "@/lib/cohortLabel";
import { getSupabaseAdmin } from "@/lib/supabaseServer";

const MIN_LISTINGS = 3; // moins = pas un marché, une poignée d'annonces
const MIN_PRICE_CAD = 15; // même plancher que le verdict « Acheter » du Deal Finder
const LOOKBACK_DAYS = 21; // relevés `card-prices` : dimanche et mercredi

/**
 * Cartes à regarder pour un joueur, tirées des annonces eBay RÉELLEMENT relevées
 * (`card_price_history`) — jamais inventées par l'IA. Avant (2026-12-28), DeepSeek
 * recommandait des cartes inexistantes (une « Young Guns 2025-26 » pour un joueur
 * repêché en 2026) avec des rendements « +50-80 % » sortis de nulle part.
 *
 * Prix = médiane des prix DEMANDÉS, à étiqueter comme tel.
 * @param {string} playerName
 * @param {number} [limit]
 * @returns {Promise<Array<{ cardType: string; medianCad: number; listingCount: number; asOf: string }>>}
 *   Tableau vide si rien de fiable : l'interface masque alors le bloc.
 */
export async function getCardSuggestions(playerName, limit = 3) {
  const name = String(playerName ?? "").trim().toLowerCase();
  if (!name) return [];
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400_000).toISOString().slice(0, 10);
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("card_price_history")
      .select("card_type, median_price_cad, listing_count, snapshot_date")
      .eq("player_name", name)
      .eq("grade", "Raw")
      .gte("snapshot_date", since)
      .gte("listing_count", MIN_LISTINGS)
      .gte("median_price_cad", MIN_PRICE_CAD)
      .order("snapshot_date", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);

    const latest = data?.[0]?.snapshot_date;
    return (data ?? [])
      .filter((r) => r.snapshot_date === latest)
      .map((r) => ({ row: r, card: describeCohortKey(r.card_type) }))
      .filter((x) => x.card)
      .sort(
        (a, b) =>
          Number(b.card.isYoungGuns) - Number(a.card.isYoungGuns) ||
          b.row.listing_count - a.row.listing_count
      )
      .slice(0, limit)
      .map(({ row, card }) => ({
        cardType: card.label,
        medianCad: Number(row.median_price_cad),
        listingCount: Number(row.listing_count),
        asOf: row.snapshot_date,
      }));
  } catch (err) {
    console.error(`[cardSuggestions] lecture échouée pour ${name}:`, err?.message ?? err);
    return [];
  }
}
