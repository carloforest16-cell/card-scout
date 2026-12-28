import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseServer";
import { getScoreDeltas, keepRankablePlayers } from "@/lib/playerScores";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const CACHE_TTL_MS = 60 * 60 * 1000; // 1h in-memory

let memCache = { data: null, fetchedAt: 0 };

function isFresh() {
  return memCache.data && Date.now() - memCache.fetchedAt < CACHE_TTL_MS;
}

/**
 * Attache un delta 7j (tâche 3.3 du plan) à chaque joueur des 4 sections.
 * Calculé à CHAQUE requête (jamais mis dans memCache) sinon le delta figerait
 * jusqu'à 1h — un seul appel batché pour tous les joueurs affichés, pas un
 * par carte.
 * @param {{ enFeu: object[]; breakout: object[]; valeurCachee: object[]; enBaisse: object[]; updatedAt: string }} sections
 */
async function withScoreDeltas(sections) {
  const allIds = [
    ...sections.enFeu,
    ...sections.breakout,
    ...sections.valeurCachee,
    ...sections.enBaisse,
  ].map((p) => p.playerId);
  const deltas = await getScoreDeltas(allIds).catch(() => ({}));
  const attach = (p) => {
    const d = deltas[String(p.playerId)];
    return d
      ? { ...p, scoreDelta: { delta: d.delta, direction: d.direction, hasHistory: d.hasHistory } }
      : p;
  };
  return {
    ...sections,
    enFeu: sections.enFeu.map(attach),
    breakout: sections.breakout.map(attach),
    valeurCachee: sections.valeurCachee.map(attach),
    enBaisse: sections.enBaisse.map(attach),
  };
}

export async function GET() {
  if (isFresh()) {
    return NextResponse.json(await withScoreDeltas(memCache.data));
  }

  try {
    const supabase = getSupabaseAdmin();

    const { data: rows, error } = await supabase
      .from("player_scores")
      .select("player_id, player_name, team, score, tier, headshot_url, computed_at, data")
      .not("score", "is", null)
      .order("score", { ascending: false })
      .order("points", { ascending: false })
      .order("player_id", { ascending: true })
      .limit(200);

    if (error) throw error;

    // Retraités exclus (Gretzky & co. scorés via leur fiche /player).
    const activeRows = await keepRankablePlayers(rows ?? []);
    const players = activeRows.map((r) => {
      const factors = r.data?.factors ?? {};
      return {
        playerId: r.player_id,
        playerName: r.player_name,
        team: r.team,
        score: Number(r.score),
        tier: r.tier,
        headshotUrl: r.headshot_url,
        verdict: r.data?.verdict ?? null,
        reasoning: r.data?.reasoning ?? null,
        momentum: Number(factors.momentum?.score ?? 0),
        hype: Number(factors.hype?.score ?? 0),
        upside: Number(factors.upside?.score ?? 0),
        performance: Number(factors.performance?.score ?? 0),
        age: Number(factors.age?.score ?? 0),
      };
    });

    // Un joueur n'apparaît que dans UNE section (la première qui lui convient) :
    // les mêmes noms revenaient partout.
    const shown = new Set();
    const take = (list, n) => {
      const out = list.filter((p) => !shown.has(p.playerId)).slice(0, n);
      out.forEach((p) => shown.add(p.playerId));
      return out;
    };

    // Section 1 — En feu : momentum ≥ 8
    const enFeu = take(players
      .filter((p) => p.momentum >= 8)
      .sort((a, b) => b.momentum - a.momentum), 10);

    // Section 2 — Breakout Alerts : upside ≥ 8 ET hype ≥ 6 (jeunes stars émergentes)
    const breakout = take(players
      .filter((p) => p.upside >= 8 && p.hype >= 6)
      .sort((a, b) => b.upside + b.hype - (a.upside + a.hype)), 8);

    // Section 3 — Valeur cachée : score ≥ 6.5 ET hype ≤ 4 (sous le radar)
    const valeurCachee = take(players
      .filter((p) => p.score >= 6.5 && p.hype <= 4)
      .sort((a, b) => b.score - a.score), 8);

    // Section 4 — En baisse : momentum ≤ 4
    const enBaisse = take(players
      .filter((p) => p.momentum <= 4 && p.score >= 4)
      .sort((a, b) => a.momentum - b.momentum), 6);

    // Date réelle du dernier calcul des scores, pas l'heure de la visite.
    const updatedAt = activeRows.map((r) => r.computed_at).filter(Boolean).sort().at(-1) ?? null;
    const result = { enFeu, breakout, valeurCachee, enBaisse, updatedAt };
    memCache = { data: result, fetchedAt: Date.now() };

    return NextResponse.json(await withScoreDeltas(result));
  } catch (err) {
    return NextResponse.json({ error: String(err?.message ?? err) }, { status: 500 });
  }
}
