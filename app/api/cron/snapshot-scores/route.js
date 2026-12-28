import { NextResponse } from "next/server";

import { readAllRows } from "@/lib/supabasePaging";
import { getSupabaseAdmin } from "@/lib/supabaseServer";
import { recordCronRun } from "@/lib/cronLog";
import { isCronRequest } from "@/lib/requestAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Cron quotidien : snapshot l'état actuel de player_scores dans
 * player_scores_history pour permettre le calcul de deltas (deltas 7j sur le
 * dashboard, sparklines, etc.).
 *
 * On ne recalcule rien — recompute-scores s'en charge déjà chaque semaine et
 * écrit dans player_scores. Ici on fige la photo du jour, idempotent grâce à
 * la contrainte UNIQUE (player_id, snapshot_date) avec ON CONFLICT DO UPDATE.
 *
 * Authorization: Bearer ${CRON_SECRET}
 */
export async function GET(request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const start = Date.now();

  try {
    const supabase = getSupabaseAdmin();

    // Une erreur de lecture est journalisée par le catch plus bas.
    const scores = await readAllRows((from, to) =>
      supabase.from("player_scores").select("player_id, data").order("player_id").range(from, to)
    );
    if (scores.length === 0) {
      await recordCronRun("snapshot-scores", { status: "ok", rowsAffected: 0, durationMs: Date.now() - start, detail: { note: "no scores to snapshot" } });
      return NextResponse.json({ ok: true, snapshotted: 0, note: "no scores to snapshot" });
    }

    const today = new Date().toISOString().slice(0, 10);

    const rows = scores
      .map((row) => {
        const payload = row?.data ?? {};
        const score = Number(payload?.score);
        if (!Number.isFinite(score)) return null;
        return {
          player_id: String(row.player_id),
          score: Number(score.toFixed(2)),
          score_breakdown: payload?.breakdown ?? payload?.factors ?? null,
          snapshot_date: today,
          sport: "NHL",
        };
      })
      .filter(Boolean);

    if (rows.length === 0) {
      await recordCronRun("snapshot-scores", { status: "ok", rowsAffected: 0, durationMs: Date.now() - start, detail: { note: "no valid scores" } });
      return NextResponse.json({ ok: true, snapshotted: 0, note: "no valid scores" });
    }

    const BATCH = 200;
    let inserted = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const slice = rows.slice(i, i + BATCH);
      const { error: upsertError } = await supabase
        .from("player_scores_history")
        .upsert(slice, { onConflict: "player_id,snapshot_date" });
      if (upsertError) {
        await recordCronRun("snapshot-scores", {
          status: "error",
          rowsAffected: inserted,
          durationMs: Date.now() - start,
          detail: { error: upsertError.message },
        });
        return NextResponse.json(
          { ok: false, error: upsertError.message, snapshotted: inserted },
          { status: 500 }
        );
      }
      inserted += slice.length;
    }

    await recordCronRun("snapshot-scores", {
      status: "ok",
      rowsAffected: inserted,
      durationMs: Date.now() - start,
      detail: { snapshotDate: today },
    });

    return NextResponse.json({ ok: true, snapshotted: inserted, snapshotDate: today });
  } catch (err) {
    await recordCronRun("snapshot-scores", {
      status: "error",
      durationMs: Date.now() - start,
      detail: { error: err?.message ?? String(err) },
    });
    return NextResponse.json({ ok: false, error: err?.message ?? "Erreur inconnue" }, { status: 500 });
  }
}
