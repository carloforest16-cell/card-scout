"use client";

/* eslint-disable @next/next/no-img-element -- photos eBay dynamiques */
import { EBAY_PAUSED, EBAY_PAUSED_MESSAGE } from "@/lib/ebayPause";
import { useEffect, useMemo, useState } from "react";

import AppNav from "../AppNav";
import Atmosphere from "../components/Atmosphere";
import CategoryIcon, { stripCategoryEmoji } from "../components/CategoryIcon";
import PriceProvenance from "../components/PriceProvenance";
import Reveal from "../components/Reveal";
import ScrollProgress from "../components/ScrollProgress";

function formatCad(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  return new Intl.NumberFormat("fr-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(x);
}

const STALE_WARN_MS = 72 * 60 * 60 * 1000; // 72h — tâche 2.5

/**
 * Étiquette de fraîcheur honnête : juste l'heure si < 24h (cas normal, le
 * cache tourne toutes les 30 min), date + heure si plus vieux (évite
 * l'ambiguïté "14:32" qui laisserait croire à aujourd'hui).
 */
function formatFreshness(iso) {
  if (!iso) return { text: "—", stale: false };
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return { text: "—", stale: false };
  const ageMs = Date.now() - t;
  const stale = ageMs > STALE_WARN_MS;
  const d = new Date(t);
  const text = ageMs > 86400_000
    ? d.toLocaleString("fr-CA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("fr-CA", { hour: "2-digit", minute: "2-digit" });
  return { text, stale };
}

function truncate(s, max = 70) {
  const t = String(s ?? "").trim();
  return t.length <= max ? t : `${t.slice(0, max)}…`;
}

/**
 * Calcule le temps restant en h/m/s à partir d'un timestamp ISO.
 * `tier` (tâche 4.5) : "normal" (≥1h) → "gold" (<1h) → "red" (<10min), pour
 * une urgence visuelle progressive plutôt qu'un simple binaire.
 */
function formatTimeLeft(endIso, nowMs) {
  if (!Number.isFinite(Date.parse(endIso))) return { label: "—", tier: "normal", urgent: false, expired: true };
  const endMs = Date.parse(endIso);
  const ms = endMs - nowMs;
  if (ms <= 0) return { label: "Terminé", tier: "normal", urgent: false, expired: true };
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const totalMinutes = ms / 60000;
  const tier = totalMinutes < 10 ? "red" : totalMinutes < 60 ? "gold" : "normal";
  const urgent = tier !== "normal";
  if (hours >= 1) return { label: `${hours}h ${String(minutes).padStart(2, "0")}min`, tier, urgent, expired: false };
  if (minutes >= 1) return { label: `${minutes}min ${String(seconds).padStart(2, "0")}s`, tier, urgent, expired: false };
  return { label: `${seconds}s`, tier, urgent, expired: false };
}

function AuctionCard({ auction, nowMs }) {
  const time = formatTimeLeft(auction.endAt, nowMs);
  if (time.expired) return null;
  return (
    <a
      className={`enc-card ${time.tier !== "normal" ? `enc-card--${time.tier}` : ""}`}
      href={auction.url ?? "#"}
      target="_blank"
      rel="noopener noreferrer sponsored"
    >
      <div className="enc-card__media">
        {auction.imageUrl ? (
          <img src={auction.imageUrl} alt="" loading="lazy" />
        ) : (
          <span className="enc-card__ph" aria-hidden>◆</span>
        )}
        <span className={`enc-card__timer ${time.tier !== "normal" ? `enc-card__timer--${time.tier}` : ""}`}>
          <span className="enc-card__timer-dot" aria-hidden />
          {time.label}
        </span>
        {auction.dealPct != null && (
          <span className="enc-card__deal-badge">−{auction.dealPct}%</span>
        )}
        {auction.auctionScore != null && (
          <span
            className={`enc-card__score ${auction.auctionScore >= 7 ? "enc-card__score--high" : auction.auctionScore >= 5 ? "enc-card__score--mid" : "enc-card__score--low"}`}
            title="Score Enchère Card Metrics (urgence × rabais × qualité carte)"
          >
            {auction.auctionScore.toFixed(1)}
          </span>
        )}
      </div>
      <div className="enc-card__body">
        <p className="enc-card__player">{auction.playerName}</p>
        <p className="enc-card__title">{truncate(auction.title)}</p>
        <p className="enc-card__type cn-mono">
          <CategoryIcon type={auction.cardType} size={13} className="enc-card__type-icon" />
          {auction.cardType ? stripCategoryEmoji(auction.cardType) : "Carte"}
        </p>
        <div className="enc-card__prices">
          <div className="enc-card__price-block">
            <span className="enc-card__label">
              {auction.bidCount > 0 ? "Offre actuelle" : "Mise de départ"}
            </span>
            <span className="enc-card__bid cn-mono">{formatCad(auction.priceCad)}</span>
          </div>
          {auction.fairValueCad != null && (
            <div className="enc-card__price-block enc-card__price-block--fair">
              <span className="enc-card__label">Prix demandé ailleurs</span>
              <span className="enc-card__fair cn-mono">{formatCad(auction.fairValueCad)}</span>
            </div>
          )}
        </div>
        <div className="enc-card__footer">
          <span className="enc-card__bids cn-mono">
            {auction.bidCount === 0 ? "Aucune offre" : `${auction.bidCount} offre${auction.bidCount > 1 ? "s" : ""}`}
          </span>
          <span className="enc-card__comps cn-mono">
            {auction.fairValueCad != null ? `vs ${auction.fairValueComps} annonces` : "Pas assez de comparables"}
          </span>
        </div>
        {auction.marketValueMeta && (
          <PriceProvenance meta={auction.marketValueMeta} className="enc-card__provenance" />
        )}
      </div>
    </a>
  );
}

export default function EncheresClient() {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auctions/ending-soon")
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setState({ loading: false, data: d, error: null }); })
      .catch((e) => { if (!cancelled) setState({ loading: false, data: null, error: String(e?.message ?? e) }); });
    return () => { cancelled = true; };
  }, []);

  const auctions = useMemo(() => {
    const list = Array.isArray(state.data?.auctions) ? state.data.auctions : [];
    return list.filter((a) => Date.parse(a.endAt) > nowMs);
  }, [state.data, nowMs]);

  const watching = useMemo(() => {
    const list = Array.isArray(state.data?.watching) ? state.data.watching : [];
    return list.filter((a) => Date.parse(a.endAt) > nowMs);
  }, [state.data, nowMs]);

  const freshness = useMemo(
    () => formatFreshness(state.data?.generatedAt),
    [state.data]
  );

  return (
    <div className="enc-page cinematic">
      <ScrollProgress />
      <Atmosphere />

      <div className="enc-rail">
        <div className="enc-rail__inner">
          <AppNav active="encheres" />
        </div>
      </div>

      <main className="enc-main">
        <Reveal as="header" className="enc-hero">
          <p className="cn-eyebrow enc-hero__eyebrow">
            <span className="cn-eyebrow__dot" aria-hidden />
            ENCHÈRES EBAY · MOINS DE 24H
          </p>
          <h1 className="cn-h1 enc-hero__title">
            ENCHÈRES <span className="cn-h1__ice">CHAUDES</span>
          </h1>
          <p className="cn-body enc-hero__sub">
            Les enchères eBay des joueurs suivis qui finissent dans moins de 24 h. Celles dont le
            prix est <strong>sous le prix demandé ailleurs</strong> passent en premier.
          </p>
          <div className={`enc-hero__meta${freshness.stale ? " enc-hero__meta--stale" : ""}`}>
            <span className="cn-label">Mis à jour</span>
            <span className="cn-mono">{freshness.text}</span>
            <span className="enc-hero__sep" aria-hidden>·</span>
            <span className="cn-label">Enchères actives</span>
            <span className="cn-mono">{auctions.length + watching.length}</span>
          </div>
        </Reveal>

        {state.loading ? (
          <div className="enc-grid">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="enc-card enc-card--skel">
                <div className="enc-card__skel-media" />
                <div className="enc-card__skel-body">
                  <div className="enc-card__skel-line" />
                  <div className="enc-card__skel-line enc-card__skel-line--short" />
                </div>
              </div>
            ))}
          </div>
        ) : state.error ? (
          <p className="enc-empty">Erreur de chargement : {state.error}</p>
        ) : auctions.length + watching.length === 0 ? (
          <div className="enc-empty">
            <p className="enc-empty__title">
              {EBAY_PAUSED ? "Enchères en pause" : "Aucune enchère chaude pour l'instant"}
            </p>
            <p className="enc-empty__sub">
              {EBAY_PAUSED
                ? EBAY_PAUSED_MESSAGE
                : "Aucune enchère des joueurs suivis ne finit dans les prochaines 24 h — reviens plus tard."}
            </p>
          </div>
        ) : (
          <>
            {auctions.length > 0 && (
              <section>
                <h2 className="cn-h2 enc-section__title">Sous la cote</h2>
                <div className="enc-grid">
                  {auctions.map((a) => (
                    <AuctionCard key={a.itemId ?? a.url} auction={a} nowMs={nowMs} />
                  ))}
                </div>
              </section>
            )}
            {watching.length > 0 && (
              <section>
                <h2 className="cn-h2 enc-section__title">À surveiller</h2>
                <p className="enc-section__note">
                  Aucun rabais n&apos;est garanti : une mise de départ n&apos;est pas un prix de marché, et les
                  offres montent souvent dans les dernières minutes.
                </p>
                <div className="enc-grid">
                  {watching.map((a) => (
                    <AuctionCard key={a.itemId ?? a.url} auction={a} nowMs={nowMs} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        <p className="enc-source cn-mono">
          Cote basée sur annonces actives (prix demandés). Pas une garantie — enchéris selon ton propre jugement.
        </p>
      </main>
    </div>
  );
}
