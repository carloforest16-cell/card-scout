import { NextResponse } from "next/server";

import { syncAllPlayers } from "@/lib/playerDirectory";
import { recordCronRun } from "@/lib/cronLog";
import { isCronRequest } from "@/lib/requestAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Cron Vercel (quotidien) : synchronise l'annuaire complet des joueurs NHL
 * dans la table `players`. Inclut tous les patineurs de la saison courante.
 * Authorization: Bearer ${CRON_SECRET}
 */
export async function GET(request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const start = Date.now();

  try {
    const result = await syncAllPlayers();

    await recordCronRun("sync-players", {
      status: "ok",
      rowsAffected: result.synced,
      durationMs: Date.now() - start,
      detail: result,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[cron/sync-players]", err?.message ?? err);
    await recordCronRun("sync-players", {
      status: "error",
      durationMs: Date.now() - start,
      detail: { error: err?.message ?? String(err) },
    });
    return NextResponse.json(
      { ok: false, error: err?.message ?? "Erreur inconnue" },
      { status: 500 }
    );
  }
}
