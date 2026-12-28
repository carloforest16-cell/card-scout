import { NextResponse } from "next/server";

import { getTopOpportunites } from "@/lib/opportunitesTop";

// Le carrousel change rarement (opportunités = TTL 14j). On laisse le CDN Vercel
// servir la réponse en cache (quasi-instant) et la rafraîchir en arrière-plan.
const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

function tierFromScore(score) {
  const s = Number(score);
  if (s >= 7) return "high";
  if (s >= 5) return "mid";
  return "low";
}

export async function GET() {
  try {
    const result = await getTopOpportunites();
    const opportunities = result?.ok ? result.opportunities ?? [] : [];

    const carouselPlayers = opportunities
      .filter((o) => o?.playerId && o?.headshotUrl)
      .map((o) => ({
        id: String(o.playerId),
        name: o.playerName,
        team: o.team,
        headshotUrl: o.headshotUrl,
        score: Number(o.investmentScore) || 0,
        tier: tierFromScore(o.investmentScore),
        points: o.points ?? null,
      }));

    return NextResponse.json(
      {
        carouselPlayers,
        hot: [],
        steals: [],
        stealsUsedPrice: false,
        fetchedAt: Number.isFinite(result?.fetchedAt) ? result.fetchedAt : null,
      },
      { headers: CACHE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: "Impossible de charger les tendances",
        detail: String(err?.message ?? err),
        carouselPlayers: [],
        hot: [],
        steals: [],
        stealsUsedPrice: false,
      },
      { status: 500 }
    );
  }
}
