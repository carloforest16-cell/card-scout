/**
 * Traduit une clé de carte (`cohortKey`, voir `cardNumberExtractor.js`) en nom
 * lisible : « hutson-2026-27-young-guns » → « Young Guns 2026-27 ».
 *
 * Module pur (aucun I/O) testé par `npm run test:cohorts`. Volontairement
 * strict : une clé dont UN SEUL morceau n'est pas reconnu, sans saison complète,
 * ou d'un type qui peut regrouper plusieurs cartes (« base », « opc »…) renvoie
 * null. On préfère ne rien recommander que mal nommer une carte.
 */

/** Types qui désignent une carte précise, même sans numéro. */
const LEAD_LABELS = [
  ["young-guns-renewed", "Young Guns Renewed"],
  ["young-guns", "Young Guns"],
  ["auto", "Autographe"],
];

/** Morceaux connus, du plus long au plus court. */
const PART_LABELS = [
  ["sp-authentic", "SP Authentic"],
  ["sp-game-used", "SP Game Used"],
  ["ultimate-collection", "Ultimate Collection"],
  ["black-diamond", "Black Diamond"],
  ["extended-series", "Extended"],
  ["metal-universe", "Metal Universe"],
  ["opc-platinum", "O-Pee-Chee Platinum"],
  ["future-watch", "Future Watch"],
  ["rookie-patch-auto", "Rookie Patch"],
  ["rainbow-foil", "Rainbow Foil"],
  ["high-gloss", "High Gloss"],
  ["clear-cut", "Clear Cut"],
  ["the-cup", "The Cup"],
  ["ud-ice", "UD Ice"],
  ["credentials", "Credentials"],
  ["chronology", "Chronology"],
  ["exclusives", "Exclusives"],
  ["artifacts", "Artifacts"],
  ["parkhurst", "Parkhurst"],
  ["exquisite", "Exquisite"],
  ["dazzlers", "Dazzlers"],
  ["outburst", "Outburst"],
  ["trilogy", "Trilogy"],
  ["synergy", "Synergy"],
  ["stature", "Stature"],
  ["premier", "Premier"],
  ["rainbow", "Rainbow"],
  ["canvas", "Canvas"],
  ["deluxe", "Deluxe"],
  ["allure", "Allure"],
  ["retro", "Retro"],
  ["flair", "Flair"],
  ["mvp", "MVP"],
  ["spx", "SPx"],
];

/** @param {string} rest @param {Array<[string, string]>} table */
function takePart(rest, table) {
  const hit = table.find(([slug]) => rest === slug || rest.startsWith(`${slug}-`));
  return hit ? { label: hit[1], rest: rest.slice(hit[0].length + 1) } : null;
}

/**
 * @param {string | null | undefined} key
 * @returns {{ label: string; season: string; isYoungGuns: boolean } | null}
 */
export function describeCohortKey(key) {
  const m = String(key ?? "").match(/^[^|]*?-(20\d{2})-(\d{2})-(.+)$/);
  if (!m) return null;
  // Saison cohérente : 2026-27, jamais 2026-26.
  if ((Number(m[1]) + 1) % 100 !== Number(m[2])) return null;
  const season = `${m[1]}-${m[2]}`;

  const lead = takePart(m[3], LEAD_LABELS);
  if (!lead) return null;

  const parts = [];
  let rest = lead.rest;
  while (rest) {
    const run = rest.match(/^\/(\d{1,4})$/);
    if (run) {
      parts.push(`/${run[1]}`);
      break;
    }
    const part = takePart(rest, PART_LABELS);
    if (!part) return null;
    parts.push(part.label);
    rest = part.rest;
  }
  const isYoungGuns = lead.label.startsWith("Young Guns");
  // « Autographe » sans produit = plusieurs cartes différentes mélangées.
  if (!isYoungGuns && parts.length === 0) return null;

  return { label: [lead.label, ...parts, season].join(" "), season, isYoungGuns };
}
