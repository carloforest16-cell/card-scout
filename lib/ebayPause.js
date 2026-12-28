/**
 * INTERRUPTEUR eBay. `true` = le site ne fait AUCUN appel à l'API eBay.
 *
 * Coupé le 2026-12-28 à la demande de Carlo : le quota (5000 appels/jour) est
 * partagé avec un autre projet. À remettre à `false` seulement quand Carlo le
 * dit, puis mettre en ligne. Rien d'autre à changer.
 *
 * Pas de "server-only" : importé aussi par les pages et le smoke test.
 */
export const EBAY_PAUSED = true;

export const EBAY_PAUSED_MESSAGE =
  "La recherche eBay est en pause pour le moment. Les scores, les joueurs et le Top 10 restent disponibles.";
