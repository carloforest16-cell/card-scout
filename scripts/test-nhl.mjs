/**
 * Tests PURS (aucun réseau) : saison déduite de la date + fusion des stats NHL.
 * Lancer : npm run test:nhl
 */
import assert from "node:assert/strict";

import { nhlSeasonId, previousSeasonId, scoringSeasonId, seasonLabel } from "../lib/nhlSeason.js";
import { firstNhlSeason, mergeSkaterRows } from "../lib/nhlSkaterRows.js";

const on = (iso) => new Date(`${iso}T12:00:00Z`);

// Saison affichée : bascule le 10 octobre, reste stable en janvier et l'été.
assert.equal(nhlSeasonId(on("2026-10-09")), 20252026);
assert.equal(nhlSeasonId(on("2026-10-10")), 20262027);
assert.equal(nhlSeasonId(on("2026-12-28")), 20262027);
assert.equal(nhlSeasonId(on("2027-01-02")), 20262027);
assert.equal(nhlSeasonId(on("2027-07-15")), 20262027);
assert.equal(nhlSeasonId(on("2027-11-01")), 20272028);

// Saison qui choisit les joueurs à noter : un mois plus tard.
assert.equal(scoringSeasonId(on("2026-10-20")), 20252026);
assert.equal(scoringSeasonId(on("2026-11-10")), 20262027);
assert.equal(scoringSeasonId(on("2027-03-01")), 20262027);

assert.equal(previousSeasonId(20262027), 20252026);
assert.equal(previousSeasonId(20002001), 19992000);
assert.equal(seasonLabel(20262027), "2026-27");
assert.equal(seasonLabel(null), null);

// Joueur échangé : une ligne par équipe → UNE ligne additionnée, équipe actuelle.
const skater = (playerId, first, last, gamesPlayed, goals, assists) => ({
  playerId,
  firstName: { default: first },
  lastName: { default: last },
  positionCode: "C",
  gamesPlayed,
  goals,
  assists,
  points: goals + assists,
});
const rows = mergeSkaterRows(
  [
    { team: "MTL", stats: { skaters: [skater(1, "Jean", "Échangé", 20, 5, 7), skater(2, "Marc", "Fixe", 40, 20, 20)] } },
    { team: "BOS", stats: { skaters: [skater(1, "Jean", "Échangé", 15, 3, 4)] } },
  ],
  [{ team: "BOS", roster: { forwards: [{ id: 1, birthDate: "2001-02-03" }], defensemen: [] } }]
);
assert.equal(rows.length, 2);
assert.equal(rows[0].playerId, 2, "trié par points");
const traded = rows[1];
assert.deepEqual(
  [traded.gamesPlayed, traded.goals, traded.assists, traded.points, traded.currentTeamAbbrev, traded.birthDate],
  [35, 8, 11, 19, "BOS", "2001-02-03"]
);
assert.equal(rows[0].birthDate, null, "hors effectif : date à compléter, jamais inventée");

// Première saison : LNH en saison régulière seulement.
assert.equal(
  firstNhlSeason({
    seasonTotals: [
      { leagueAbbrev: "OHL", gameTypeId: 2, season: 20232024 },
      { leagueAbbrev: "NHL", gameTypeId: 3, season: 20252026 },
      { leagueAbbrev: "NHL", gameTypeId: 2, season: 20262027 },
    ],
  }),
  20262027
);
assert.equal(firstNhlSeason({ seasonTotals: [] }), null);
assert.equal(firstNhlSeason(null), null);

console.log("Tous les tests NHL passent.");
