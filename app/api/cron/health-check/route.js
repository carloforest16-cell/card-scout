import { NextResponse } from "next/server";
import { Resend } from "resend";

import { buildHealthReport } from "@/lib/healthReport";
import { recordCronRun } from "@/lib/cronLog";
import { readJsonCache, writeJsonCache } from "@/lib/persistentCache";
import { isCronRequest } from "@/lib/requestAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ALERT_STATE_CACHE_KEY = "health-check-alert-state-v1";

/**
 * Empreinte des problèmes : un NOUVEAU problème doit déclencher un courriel
 * même si le verdict (warn/error) ne change pas.
 */
function problemSignature(report) {
  const crons = [...report.crons, ...report.caches.map((c) => ({ ...c, cron: `cache:${c.cache}` }))]
    .filter((r) => r.stale || r.status === "error" || r.missing)
    .map((r) => r.cron);
  const pipes = (report.pipelines ?? []).filter((p) => p.warn).map((p) => `pipeline:${p.pipeline}`);
  return `${report.verdict}|${[...crons, ...pipes].sort().join(",")}`;
}

function buildAlertHtml(report) {
  const rows = [...report.crons, ...report.caches.map((c) => ({ ...c, cron: `cache:${c.cache}` }))];
  const problems = rows.filter((r) => r.stale || r.status === "error" || r.missing);
  const items = problems
    .map((r) => `<li>${r.cron} — ${r.status ?? (r.missing ? "cache manquant" : "périmé")} (${r.ageHours ?? "?"}h)</li>`)
    .concat((report.pipelines ?? []).filter((p) => p.warn).map((p) => `<li>${p.pipeline} — ${p.detail}</li>`))
    .join("");
  return `
    <div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:2rem 1rem;color:#1a1a1a">
      <h1 style="font-size:1.3rem;margin:0 0 1rem">Card Metrics — Santé du système : ${report.verdict.toUpperCase()}</h1>
      <p style="color:#555;line-height:1.5">Le health-check quotidien a détecté un état "${report.verdict}". Détail :</p>
      <ul style="color:#333;line-height:1.6">${items}</ul>
      <p style="color:#999;font-size:0.8125rem;margin-top:2rem">Généré automatiquement par /api/cron/health-check.</p>
    </div>
  `;
}

/**
 * Cron Vercel (quotidien) : réutilise /api/health (via buildHealthReport) et
 * envoie un email récapitulatif si l'état est warn/error. Anti-spam : ne
 * renvoie pas si l'état est identique à la dernière alerte envoyée.
 */
export async function GET(request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const start = Date.now();

  try {
    const report = await buildHealthReport({ probeSite: true });
    if (!report.ok) {
      await recordCronRun("health-check", {
        status: "error",
        durationMs: Date.now() - start,
        detail: { error: report.error },
      });
      return NextResponse.json(report, { status: 502 });
    }

    let emailSent = false;
    // Pourquoi aucun courriel n'est parti — sinon une alerte jamais configurée
    // est invisible (sept. → déc. 2026 : zéro courriel envoyé, sans aucune trace).
    let emailSkipped = null;
    const adminEmail = process.env.ADMIN_ALERT_EMAIL?.trim();
    const signature = problemSignature(report);

    if (report.verdict === "ok") {
      emailSkipped = "tout va bien";
    } else if (!adminEmail || !process.env.RESEND_API_KEY) {
      emailSkipped = `variable manquante : ${!adminEmail ? "ADMIN_ALERT_EMAIL" : "RESEND_API_KEY"}`;
      console.error(`[health-check] alerte NON envoyée — ${emailSkipped}`);
    } else {
      const lastState = await readJsonCache(ALERT_STATE_CACHE_KEY).catch(() => null);
      if (lastState?.emailed && lastState.signature === signature) {
        emailSkipped = "déjà signalé";
      } else {
        const resend = new Resend(process.env.RESEND_API_KEY);
        // Resend ne lève pas d'exception : l'échec est dans `error`.
        const { error } = await resend.emails.send({
          from: process.env.RESEND_FROM ?? "Card Metrics <onboarding@resend.dev>",
          to: adminEmail,
          subject: `[Card Metrics] Santé système : ${report.verdict.toUpperCase()}`,
          html: buildAlertHtml(report),
        });
        emailSent = !error;
        if (error) {
          emailSkipped = `échec Resend : ${error.message ?? "inconnu"}`;
          console.error(`[health-check] ${emailSkipped}`);
        }
      }
    }

    // « Signalé » seulement si un courriel est vraiment parti.
    await writeJsonCache(ALERT_STATE_CACHE_KEY, {
      verdict: report.verdict,
      signature,
      emailed: emailSent || emailSkipped === "déjà signalé",
      checkedAt: Date.now(),
    });

    await recordCronRun("health-check", {
      status: report.verdict === "error" ? "error" : "ok",
      durationMs: Date.now() - start,
      detail: { verdict: report.verdict, emailSent, emailSkipped, problems: signature.split("|")[1] || null },
    });

    return NextResponse.json({ ok: true, verdict: report.verdict, emailSent });
  } catch (err) {
    await recordCronRun("health-check", {
      status: "error",
      durationMs: Date.now() - start,
      detail: { error: err?.message ?? String(err) },
    });
    return NextResponse.json({ ok: false, error: err?.message ?? "Erreur inconnue" }, { status: 500 });
  }
}
