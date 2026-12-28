import "server-only";

/**
 * Accès CADENCÉ à api-web.nhle.com, pour les traitements en lot (crons).
 *
 * L'API répond 429 (+ `Retry-After`) quand on tire trop vite : mesuré le
 * 2026-12-28, une rafale de ~90 appels est bloquée pour ~35 s, alors que 130
 * appels à 4/s passent sans refus. Tous les lots partagent donc cette file.
 * Les pages publiques (un appel à la fois) n'ont pas besoin d'y passer.
 */

export const NHL_WEB_BASE = "https://api-web.nhle.com/v1";

const SPACING_MS = 250;
const TIMEOUT_MS = 10_000;
const MAX_RETRY_WAIT_S = 60;

let nextSlotAt = 0;
let pausedUntil = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function takeSlot() {
  for (;;) {
    const at = Math.max(Date.now(), nextSlotAt, pausedUntil);
    nextSlotAt = at + SPACING_MS;
    if (at > Date.now()) await sleep(at - Date.now());
    if (Date.now() >= pausedUntil) return;
  }
}

/**
 * @param {string} path chemin après /v1, ex. "/club-stats/MTL/20262027/2"
 * @param {{ retries?: number }} [options]
 * @returns {Promise<any | null>} null si 404 (ressource inexistante)
 */
export async function fetchNhlPaced(path, { retries = 2 } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    await takeSlot();
    try {
      const res = await fetch(`${NHL_WEB_BASE}${path}`, {
        headers: { Accept: "application/json", "User-Agent": "CardMetrics/1.0" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      if (res.status === 404) return null;
      lastError = new Error(`NHL ${res.status} sur ${path}`);
      if (res.status === 429) {
        const wait = Math.min(Number(res.headers.get("retry-after")) || 30, MAX_RETRY_WAIT_S);
        pausedUntil = Math.max(pausedUntil, Date.now() + wait * 1000);
        console.error(`[nhlApi] 429 — pause de ${wait} s`);
      } else if (res.status < 500) {
        break; // erreur définitive : inutile d'insister
      }
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error(`NHL : échec sur ${path}`);
}
