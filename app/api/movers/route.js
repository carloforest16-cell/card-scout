import { NextResponse } from "next/server";

import { getPlayerOfTheDay } from "@/lib/playerScores";

export const dynamic = "force-dynamic";

/**
 * GET /api/movers
 * « Joueur du jour » de l'accueil : un joueur du top 15, différent chaque jour.
 */
export async function GET() {
  try {
    const row = await getPlayerOfTheDay();
    if (!row) return NextResponse.json({ ok: true, mover: null });

    return NextResponse.json({
      ok: true,
      mover: {
        playerId: row.player_id,
        playerName: row.player_name,
        team: row.team,
        score: Number(row.score),
        tier: row.tier,
        headshotUrl: row.headshot_url ?? null,
      },
    });
  } catch (err) {
    console.error("[movers] joueur du jour indisponible:", err?.message ?? err);
    return NextResponse.json({ ok: false, error: "Indisponible" }, { status: 500 });
  }
}
