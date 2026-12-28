import { EBAY_PAUSED } from "@/lib/ebayPause";
import { NextResponse } from "next/server";

import { buildAuctionDealsPayload } from "@/lib/auctionDeals";
import { recordCronRun } from "@/lib/cronLog";
import { isCronRequest } from "@/lib/requestAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Cron Vercel (toutes les heures) : rafraîchit le cache des enchères chaudes.
 * Les enchères évoluent vite — on ne veut pas que des enchères déjà terminées
 * apparaissent encore dans la liste.
 */
export async function GET(request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (EBAY_PAUSED) {
    // Passage noté « ok » : la pause est voulue, ce n'est pas une panne.
    await recordCronRun("auctions", { rowsAffected: 0, detail: { skipped: "eBay en pause" } });
    return NextResponse.json({ ok: true, skipped: "eBay en pause" });
  }

  const start = Date.now();

  try {
    const result = await buildAuctionDealsPayload({ forceRefresh: true });

    await recordCronRun("auctions", {
      status: "ok",
      rowsAffected: Array.isArray(result?.auctions) ? result.auctions.length : 0,
      durationMs: Date.now() - start,
      detail: { playersResolved: result?.playersResolved ?? 0 },
    });

    return NextResponse.json({
      ok: true,
      count: Array.isArray(result?.auctions) ? result.auctions.length : 0,
      playersResolved: result?.playersResolved ?? 0,
      generatedAt: result?.generatedAt,
    });
  } catch (err) {
    await recordCronRun("auctions", {
      status: "error",
      durationMs: Date.now() - start,
      detail: { error: err?.message ?? String(err) },
    });
    return NextResponse.json({ ok: false, error: err?.message ?? "Erreur inconnue" }, { status: 500 });
  }
}
