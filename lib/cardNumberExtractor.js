/**
 * Extracteur de numéros de carte depuis les titres eBay.
 *
 * Sport-readiness note (PR 14) :
 *  Les règles ci-dessous sont SPÉCIFIQUES AU HOCKEY NHL :
 *    - young-guns / young-guns-renewed (Upper Deck Series 1/2)
 *    - canvas (UD Canvas inserts)
 *    - opc (O-Pee-Chee — hockey only)
 *    - tim-hortons (Canadian hockey-only promo)
 *    - the-cup (UD The Cup — hockey)
 *    - clear-cut / spx / artifacts / black-diamond / sp-authentic — UD hockey lines
 *
 *  Génériques (à conserver pour tout sport) :
 *    - parallel, auto, patch, base, refractor (basketball/football)
 *
 *  Pour ajouter un sport, voir lib/sportConfig.js et créer une variante
 *  CARD_TYPE_RULES_NBA / NFL / MLB indexée par sport. La fonction
 *  detectCardGroup acceptera alors un param `sport` pour choisir la bonne table.
 */
const CARD_TYPE_RULES_NHL = [
  { type: "parallel", label: "parallel", re: /\bPARALLEL\b/i },
  {
    type: "young-guns-renewed",
    label: "young guns renewed",
    re: /\bYoung\s*Guns\s+Renewed\b|\bYG\s+Renewed\b/i,
  },
  {
    type: "young-guns",
    label: "young guns",
    re: /\bYoung\s*Guns\b|\bYG\b/i,
  },
  { type: "canvas", label: "canvas", re: /\b(?:UD\s*)?Canvas\b/i },
  { type: "auto", label: "auto", re: /\bAuto(?:graph)?s?\b|\bSigned\b|\bRPA\b/i },
  { type: "patch", label: "patch", re: /\bPatch\b/i },
  { type: "credentials", label: "credentials", re: /\bCredentials\b/i },
  { type: "spx", label: "spx", re: /\bSPx\b/i },
  { type: "allure", label: "allure", re: /\bAllure\b/i },
  { type: "artifacts", label: "artifacts", re: /\bArtifacts\b/i },
  { type: "mvp", label: "mvp", re: /\bMVP\b/i },
  { type: "opc", label: "opc", re: /\bO-?Pee-?Chee\b|\bOPC\b/i },
  { type: "premier", label: "premier", re: /\bPremier\b/i },
  { type: "trilogy", label: "trilogy", re: /\bTrilogy\b/i },
  { type: "clear-cut", label: "clear cut", re: /\bClear[\s-]?Cut\b|\bAcetate\b/i },
  { type: "exclusives", label: "exclusives", re: /\bExclusives\b/i },
  { type: "retro", label: "retro", re: /\bRetro\b/i },
  { type: "dazzlers", label: "dazzlers", re: /\bDazzlers\b/i },
  { type: "outburst", label: "outburst", re: /\bOutburst\b/i },
  { type: "ice", label: "ice", re: /\bUD\s*Ice\b|\bUpper\s*Deck\s*Ice\b/i },
  { type: "sp-authentic", label: "sp authentic", re: /\bSP\s*Authentic\b|\bSP\s*Auth\b/i },
  { type: "sp-game-used", label: "sp game used", re: /\bSP\s*Game\s*Used\b/i },
  { type: "tim-hortons", label: "tim hortons", re: /\bTim\s*Hortons\b/i },
  { type: "black-diamond", label: "black diamond", re: /\bBlack\s*Diamond\b/i },
  { type: "the-cup", label: "the cup", re: /\bThe\s*Cup\b/i },
  { type: "base", label: "base", re: /\bUpper\s*Deck\b|\bUD\b/i },
];

/** Arrête l'extraction du nom joueur avant ville / équipe NHL connue. */
const TEAM_CITY_STOP_RE =
  /\b(?:EDMONTON|CALGARY|MONTREAL|TORONTO|VANCOUVER|OTTAWA|WINNIPEG|BOSTON|CHICAGO|DETROIT|BUFFALO|MINNESOTA|COLORADO|DALLAS|ST\.?\s*LOUIS|NASHVILLE|COLUMBUS|FLORIDA|TAMPA|WASHINGTON|PHILADELPHIA|PITTSBURGH|NEW\s+JERSEY|NEW\s+YORK|NY\s+RANGERS|NY\s+ISLANDERS|ISLANDERS|RANGERS|OILERS|FLAMES|CANADIENS|MAPLE\s+LEAFS|JETS|SENATORS|CANUCKS|BRUINS|BLACKHAWKS|RED\s+WINGS|SABRES|WILD|AVALANCHE|STARS|BLUES|PREDATORS|BLUE\s+JACKETS|PANTHERS|LIGHTNING|CAPITALS|FLYERS|DEVILS|KRAKEN|GOLDEN\s+KNIGHTS|COYOTES|UTAH|ANAHEIM|DUCKS|KINGS|SHARKS|ARIZONA|VEGAS)\b/i;

/** Arrête l'extraction du nom joueur avant ces ancres produit / grading. */
const PLAYER_NAME_STOP_RE =
  /\b(?:Upper\s+Deck|\bUD\b|O-?Pee-?Chee|\bOPC\b|Young\s+Guns|\bYG\b|PSA|BGS|SGC|Beckett|Canvas|Credentials|SPx|Allure|Artifacts|\bMVP\b|Premier|Trilogy|Clear\s+Cut|Acetate|Exclusives|Retro|Dazzlers|Outburst|Autograph|Auto(?:graph)?s?|Signed|\bRPA\b|Patch|Mosaic|Prizm|\bSP\b|\bSPA\b|Future\s+Watch|The\s+Cup|\bICE\b|Select|Chronology|Extended|Series|\bHockey\b|\bCard\b|\bCards\b|\bRC\b|\bRookie\b|\b20\d{2})\b/i;

const NOT_A_NAME =
  /^(fractal|parallel|gold|silver|ruby|rainbow|acetate|insert|base|rookie|hockey|upper|deck|series|tim|hortons|fanatics|skybox|metal|universe|premium|spectrum|holo|retro|canvas|classic|vintage|limited|exclusive|certified|authentic|premier|allure|artifacts|credentials|trilogy|outburst|dazzlers|opc|mvp|spx)$/i;

/**
 * Map sport → règles de types de carte. Sport-readiness (PR 14).
 * Pour ajouter un sport : ajouter CARD_TYPE_RULES_NBA = [...] et l'enregistrer ici.
 */
const CARD_TYPE_RULES_BY_SPORT = {
  NHL: CARD_TYPE_RULES_NHL,
};

/**
 * Retourne les règles applicables à un sport. Sans param → NHL.
 * @param {string} [sport]
 */
export function getCardTypeRules(sport = "NHL") {
  return CARD_TYPE_RULES_BY_SPORT[String(sport).toUpperCase()] ?? CARD_TYPE_RULES_NHL;
}

/**
 * @param {string} title
 * @param {string} [sport]
 */
function detectCardType(title, sport = "NHL") {
  const rules = getCardTypeRules(sport);
  const hit = rules.find((rule) => rule.re.test(title));
  return hit ? { cardType: hit.type, label: hit.label } : null;
}

/**
 * @param {string} title
 */
function detectYear(title) {
  const range = title.match(/\b(20\d{2})-(?:20)?(\d{2})\b/);
  if (range) return `${range[1]}-${range[2]}`;
  const single = title.match(/\b(20\d{2})\b/);
  return single ? single[1] : null;
}

/**
 * @param {string} title
 * @param {RegExp[]} patterns
 */
function findEarliestStopIndex(title, patterns) {
  let cut = title.length;
  for (const re of patterns) {
    const m = re.exec(title);
    if (m && m.index < cut) cut = m.index;
  }
  return cut;
}

/**
 * @param {string} title
 * @returns {string | null}
 */
function detectPlayerLastName(title) {
  const cut = findEarliestStopIndex(title, [
    TEAM_CITY_STOP_RE,
    PLAYER_NAME_STOP_RE,
  ]);
  const head = title.slice(0, cut).trim();
  if (!head) return null;

  const cleaned = head.replace(/^[^A-Za-z]+/, "").trim();
  const words = cleaned.match(/\b[A-Za-z][A-Za-z'.-]*\b/g) ?? [];
  if (words.length === 0) return null;

  let last = words[words.length - 1];
  if (/^[A-Za-z]\.?$/i.test(last) && words.length >= 2) {
    last = words[words.length - 2];
  }
  if (NOT_A_NAME.test(last) && words.length >= 2) {
    last = words[words.length - 2];
  }

  const normalized = last.toLowerCase();
  return normalized.length >= 2 ? normalized : null;
}

/**
 * @param {string} title
 */
function detectGrade(title) {
  const m = title.match(/\b(PSA|BGS|SGC)\s*(10|9(?:\.5)?|8)\b/i);
  if (!m) return null;
  return {
    grade: `${m[1].toUpperCase()} ${m[2]}`,
    fingerprintPart: `${m[1].toLowerCase()}${m[2].replace(".", "")}`,
    queryPart: `${m[1].toLowerCase()} ${m[2]}`,
  };
}

/**
 * @param {string} title
 * @param {string | null} [_cardType]
 */
function detectCardCode(title, _cardType) {
  const alphaCode =
    title.match(/\b([A-Z]{1,5}-\d{1,4})\b/i) ??
    title.match(/\b([A-Z]{1,5}\d{1,4})\b/i);
  if (alphaCode) return alphaCode[1].toUpperCase();

  const hashAlpha = title.match(/#\s*([A-Z]+\d{1,4}|[A-Z]+-\d{1,4})\b/i);
  if (hashAlpha) return hashAlpha[1].toUpperCase();

  const parallelNum = title.match(
    /(?:#|(?<=\s))(\d{3,4})\s+(?:PARALLEL|GOLD|SILVER|RUBY|RAINBOW)\b/i
  );
  if (parallelNum) return parallelNum[1];

  const numeric = title.match(/#\s*(\d{3,4})\b/i);
  if (numeric) return numeric[1];

  return null;
}

/**
 * Numéro de carte pour COMPARER des prix : comme `detectCardCode`, mais lit
 * aussi les numéros courts (« #12 », « #7 ») et jamais un tirage (« #12/99 »).
 * Fonction séparée : `detectCardCode` entre dans des clés déjà enregistrées.
 * @param {string} title
 * @returns {string | null}
 */
export function detectCardNumberForPricing(title) {
  const t = String(title ?? "").replace(/\b(?:PSA|BGS|SGC|CGC)\s*\d+(?:\.5)?\b/gi, " ");
  const hash = t.match(/#\s*([A-Z]{0,5}-?\d{1,4})\b(?!\s*\/)/i);
  const code = hash?.[1] ?? detectCardCode(t);
  return code ? code.toUpperCase().replace(/-/g, "") : null;
}

/**
 * @param {string} title
 */
function detectPrintRun(title) {
  // Print-runs courants UD/Topps. Note: les nombres sont triés par longueur
  // décroissante pour que la regex match /5000 avant /500, /299 avant /29, etc.
  const m = title.match(
    /\/(?:5000|3000|2500|2000|1500|1000|999|750|699|599|500|499|399|349|299|275|250|225|199|175|150|149|125|100|99|75|50|49|35|33|29|25|23|20|15|10|8|5|3|2|1)\b/i
  );
  return m ? m[0] : null;
}

/**
 * @param {string} title
 */
function detectSearchModifier(title) {
  if (/\bFractal\b/i.test(title)) return "fractal";
  return null;
}

/**
 * Noms de SETS Upper Deck/Topps. Détectés en plus du cardType pour préciser
 * la requête 130point (ex: "patch" → "patch premier" → comps homogènes).
 */
const SET_NAMES = [
  { label: "ultimate collection", re: /\bUltimate\s+(?:Collection|Memorabilia|Edition)\b/i },
  { label: "the cup", re: /\bThe\s*Cup\b/i },
  { label: "exquisite", re: /\bExquisite\b/i },
  { label: "premier", re: /\bPremier\b/i },
  { label: "artifacts", re: /\bArtifacts\b/i },
  { label: "trilogy", re: /\bTrilogy\b/i },
  { label: "ud ice", re: /\bUD\s*Ice\b|\bUpper\s*Deck\s*Ice\b/i },
  { label: "sp authentic", re: /\bSP\s*Authentic\b|\bSP\s*Auth\b/i },
  { label: "sp game used", re: /\bSP\s*Game\s*Used\b/i },
  { label: "black diamond", re: /\bBlack\s*Diamond\b/i },
  { label: "mvp", re: /\b(?:Upper\s+Deck\s+)?MVP\b/i },
  { label: "tim hortons", re: /\bTim\s*Hortons\b/i },
  { label: "synergy", re: /\bSynergy\b/i },
  { label: "stature", re: /\bStature\b/i },
  { label: "chronology", re: /\bChronology\b/i },
  { label: "extended series", re: /\bExtended\s+Series\b/i },
  { label: "opc platinum", re: /\bO-?Pee-?Chee\s+Platinum\b|\bOPC\s+Platinum\b/i },
  { label: "metal universe", re: /\bMetal\s+Universe\b/i },
  { label: "flair", re: /\bFlair(?:\s+NHL)?\b/i },
  { label: "parkhurst", re: /\bParkhurst\b/i },
  { label: "credentials", re: /\bCredentials\b/i },
  { label: "spx", re: /\bSPx\b/i },
  { label: "allure", re: /\bAllure\b/i },
];

/**
 * @param {string} title
 * @returns {string | null}
 */
function detectSetName(title) {
  for (const s of SET_NAMES) if (s.re.test(title)) return s.label;
  return null;
}

/**
 * Série Upper Deck : « Series 1 », « Series 2 » et « Extended » sont trois
 * produits MUTUELLEMENT EXCLUSIFS. La même carte n'existe pas dans deux d'entre
 * eux, et leurs prix n'ont aucun rapport.
 *
 * Pourquoi un détecteur séparé de `SET_NAMES` : celui-ci exige
 * `\bExtended\s+Series\b`, alors que les vendeurs écrivent le plus souvent
 * « Upper Deck Extended » tout court. Une « Extended Outburst 1st Round Draft »
 * (~130 $) se retrouvait donc sans discriminant face aux ventes d'une
 * « Series 1 Young Guns Outburst #205 » (~656 $) — d'où un faux « −81 % ».
 *
 * `extended` est testé en premier : c'est un produit à part entière, et un titre
 * « Extended Series 1 » désigne l'Extended, pas la Series 1.
 * @param {string} title
 * @returns {"series-1" | "series-2" | "extended" | null}
 */
function detectSeriesTag(title) {
  if (/\bextended\b/i.test(title)) return "extended";
  if (/\bseries\s*(?:1|one)\b|\bs1\b/i.test(title)) return "series-1";
  if (/\bseries\s*(?:2|two)\b|\bs2\b/i.test(title)) return "series-2";
  return null;
}

/**
 * Inserts nommés spécifiques (Premier, SP Authentic, etc.) qui définissent
 * une carte distincte au sein d'un même set.
 */
const NAMED_INSERTS = [
  { label: "on the forefront", re: /\bOn\s+the\s+Forefront\b/i },
  { label: "grand opus", re: /\bGrand\s+Opus\b/i },
  { label: "foundations", re: /\bFoundations\b/i },
  { label: "mega patch", re: /\bMega\s*Patch\b/i },
  { label: "rookie patch auto", re: /\bRookie\s+Patch\s+Auto(?:graph)?s?\b|\bRPA\b/i },
  { label: "future watch", re: /\bFuture\s+Watch\b/i },
  { label: "glimpses", re: /\bGlimpses\b/i },
  { label: "roots of greatness", re: /\bRoots\s+of\s+Greatness\b/i },
  { label: "blue line", re: /\bBlue\s+Line\b/i },
  { label: "shining stars", re: /\bShining\s+Stars\b/i },
];

/**
 * @param {string} title
 * @returns {string | null}
 */
function detectNamedInsert(title) {
  for (const i of NAMED_INSERTS) if (i.re.test(title)) return i.label;
  return null;
}

/**
 * Couleurs/parallèles SAFE — celles dont l'apparition dans un titre eBay
 * indique clairement une variante de couleur (vs un mot ambigu comme "gold medal").
 * On les ajoute à la query 130point pour différencier les parallèles.
 */
const PARALLEL_TAGS = [
  { label: "outburst", re: /\bOutburst\b/i },
  { label: "dazzlers", re: /\bDazzlers\b/i },
  { label: "printing plate", re: /\bPrinting\s*Plate\b/i },
  { label: "high gloss", re: /\bHigh\s*Gloss\b/i },
  { label: "rainbow foil", re: /\bRainbow\s+Foil\b/i },
  // Motifs O-Pee-Chee Platinum / Allure / Metal : chacun est une carte plus rare
  // que la base du même numéro. Sans eux, une « OPC Platinum Neon Yellow Surge
  // #268 » (82 $) partageait la cote de la base #268 (11 $) — faux « −87 % »
  // affiché sur la base (revue du site, 2026-12-28).
  { label: "surge", re: /\bSurge\b/i },
  { label: "seismic", re: /\bSeismic\b/i },
  { label: "pixels", re: /\bPixels?\b/i },
  { label: "checkers", re: /\bCheckers\b/i },
  { label: "magma", re: /\bMagma\b/i },
  { label: "cosmic", re: /\bCosmic\b/i },
  { label: "prism", re: /\bPri[sz]ms?\b/i },
  { label: "matte", re: /\bMatte\b/i },
  { label: "fractal", re: /\bFractal\b/i },
  { label: "speckled", re: /\bSpeckled?\b/i },
  { label: "color shift", re: /\bColou?r\s*Shift\b/i },
  { label: "rainbow", re: /\bRainbow\b/i },
  { label: "exclusives", re: /\bExclusives\b/i },
  { label: "clear cut", re: /\bClear[\s-]?Cut\b|\bAcetate\b/i },
];

/**
 * @param {string} title
 * @returns {string | null}
 */
function detectParallelTag(title) {
  for (const p of PARALLEL_TAGS) if (p.re.test(title)) return p.label;
  return null;
}

/**
 * Sous-variantes qui MODIFIENT une carte au sein d'une même ligne de produit
 * sans être un parallèle coloré ni un grade — la source du bug B1
 * (PLAN-HOTTEST-DEALS.md). Ex. « Young Guns Retro » et « Young Guns » régulière
 * sont deux cartes DIFFÉRENTES avec deux cotes différentes, mais detectCardType
 * s'arrête à « young-guns » (première règle) et « Retro » se perdait → cohortes
 * fusionnées → cote empruntée (Carlsson Retro affichée « −81 % »).
 *
 * DISJOINT de PARALLEL_TAGS à dessein : Outburst/Dazzlers/High Gloss/Exclusives/
 * Rainbow Foil/Clear Cut sont DÉJÀ séparés via detectParallelTag — ne pas les
 * dupliquer ici (double token = risque de re-split incohérent). On ne capte que
 * les modificateurs encore invisibles pour la cohortKey.
 */
const VARIANT_TAGS = [
  { label: "retro", re: /\bRetro\b/i },
  { label: "canvas", re: /\bCanvas\b/i },
  { label: "deluxe", re: /\bDeluxe\b/i },
  { label: "portrait", re: /\bPortraits?\b/i },
  { label: "jumbo", re: /\bJumbo\b/i },
];

/**
 * @param {string} title
 * @param {string | null} [cardType] - pour éviter de dupliquer le type
 *   (« UD Canvas » seul : cardType=canvas ET variant=canvas → on garde null).
 * @returns {string | null}
 */
function detectVariantTag(title, cardType = null) {
  for (const v of VARIANT_TAGS) {
    if (v.re.test(title)) {
      // Le variant ne double jamais le cardType : il ne sert qu'à distinguer
      // deux cartes qui partageraient sinon exactement le même cardType.
      return v.label === cardType ? null : v.label;
    }
  }
  return null;
}

/**
 * Couleur de parallèle. On ne capte QUE si le mot apparaît dans un contexte
 * de parallèle clair (à côté d'un "/N" tirage limité ou d'un tag connu) pour
 * éviter les faux positifs ("gold medal", "silver age").
 * @param {string} title
 * @returns {string | null}
 */
function detectParallelColor(title, lastName = null) {
  // Un mot de couleur peut venir d'ailleurs que du parallèle : nom de produit
  // (« O-Pee-Chee Platinum », « Black Diamond »), équipe (« Red Wings ») ou
  // joueur (« Colton White »). On les retire avant de chercher la couleur.
  let t = title
    .replace(/\b(?:O-?Pee-?Chee|OPC)\s+Platinum\b/gi, "OPCP")
    .replace(/\bBlack\s+(?:Diamond|Friday)\b/gi, " ")
    .replace(/\bRed\s+Wings?\b|\bBlue\s+Jackets?\b|\bBlue\s+Line\b/gi, " ")
    .replace(/\bGold\s+Medal(?:s|ist)?\b/gi, " ");
  if (lastName && COLOR_RE.test(lastName)) {
    t = t.replace(new RegExp(`\\b${lastName}\\b`, "gi"), " ");
  }
  const colorWord = t.match(COLOR_RE);
  if (!colorWord) return null;
  // Contexte de parallèle : tirage limité, motif connu, gamme dont les cartes se
  // déclinent en couleurs, ou carte gradée.
  const hasParallelContext =
    /\/\d{1,4}\b/.test(t) ||
    detectParallelTag(t) != null ||
    /\b(Foil|Parallel|Spectrum|Holo|Neon|Border|Script)\b/i.test(t) ||
    // Gammes dont les inserts se déclinent en couleurs (Planet Metal Gold,
    // Precious Metal Gems…) : sans ça, « Planet Metal Gold » partageait la
    // cote de la Planet Metal de base (audit 2026-09-23).
    /\b(OPCP|Allure|Metal\s+Universe|Precious\s+Metal|PMG|Prizm|Refractor)\b/i.test(t) ||
    /\b(PSA|BGS|SGC)\b/i.test(t);
  if (!hasParallelContext) return null;
  return colorWord[1].toLowerCase();
}

/** Mots de couleur qui désignent un parallèle (jamais utilisés sans contexte). */
const COLOR_RE =
  /\b(Gold|Silver|Bronze|Copper|Ruby|Sapphire|Emerald|Amethyst|Onyx|Platinum|Pink|Orange|Purple|Green|Blue|Red|Yellow|Teal|Violet|Magenta|Cyan|Aqua|Turquoise|Black|White)\b/i;

/**
 * Nom de famille normalisé depuis un nom complet connu ("Ivan Demidov" →
 * "demidov"). Sert de repli quand le titre eBay ne permet pas d'extraire le
 * nom (ex. joueur placé APRÈS le set : "2025-26 Dazzlers ... Demidov").
 * @param {string | null | undefined} knownName
 * @returns {string | null}
 */
function normalizeKnownLastName(knownName) {
  if (!knownName || typeof knownName !== "string") return null;
  const last = knownName.toLowerCase().trim().split(/\s+/).pop() ?? "";
  return last.length >= 2 ? last : null;
}

/**
 * @param {string | null | undefined} title
 * @param {string | null} [knownLastName] - nom (complet ou de famille) connu du
 *   contexte appelant (ex. Deal Finder cherche PAR joueur). Utilisé UNIQUEMENT
 *   en repli quand le titre ne livre pas de nom — les titres eBay placent
 *   souvent le joueur après le set, ce qui faisait échouer l'empreinte.
 * @returns {{ fingerprint: string; cardCode: string | null; cardType: string; printRun: string | null; grade: string | null; year: string | null; lastName: string | null; searchQuery: string } | null}
 */
export function extractCardFingerprint(title, knownLastName = null) {
  if (!title || typeof title !== "string") return null;
  const t = title.trim();
  if (!t) return null;

  const type = detectCardType(t);
  if (!type) {
    return null;
  }

  const lastName = detectPlayerLastName(t) || normalizeKnownLastName(knownLastName);
  const year = detectYear(t);
  if (!lastName || !year) return null;

  const grade = detectGrade(t);
  const cardCode = detectCardCode(t, type.cardType);
  const printRun = detectPrintRun(t);
  const setName = detectSetName(t);
  const namedInsert = detectNamedInsert(t);
  const parallelTag = detectParallelTag(t);
  const parallelColor = detectParallelColor(t, lastName);
  const variantTag = detectVariantTag(t, type.cardType);
  const modifier = detectSearchModifier(t);

  // Fingerprint : on inclut toutes les dimensions qui rendent une carte UNIQUE.
  // Ordre : nom-année-type-variante-set-insert-parallèle-couleur-grade-code-tirage.
  // Deux annonces avec le même fingerprint = même carte physique.
  const fingerprintParts = [
    lastName,
    year,
    type.cardType,
    variantTag,
    setName?.replace(/\s+/g, "-"),
    namedInsert?.replace(/\s+/g, "-"),
    parallelTag?.replace(/\s+/g, "-"),
    parallelColor,
    grade?.fingerprintPart,
    cardCode?.toLowerCase(),
    printRun,
  ].filter(Boolean);
  const fingerprint = fingerprintParts.join("-");

  // cohortKey : même chose SANS cardCode. Les vendeurs eBay incluent ou
  // omettent le #carte de façon aléatoire — un Demidov YG #205 et un
  // "Demidov YG" sans numéro sont la MÊME carte mais finissaient dans des
  // cohortes séparées, produisant des cotes différentes pour la même carte.
  const cohortParts = [
    lastName,
    year,
    type.cardType,
    variantTag,
    setName?.replace(/\s+/g, "-"),
    namedInsert?.replace(/\s+/g, "-"),
    parallelTag?.replace(/\s+/g, "-"),
    parallelColor,
    grade?.fingerprintPart,
    printRun,
  ].filter(Boolean);
  const cohortKey = cohortParts.join("-");

  // Query 130point : tokens lisibles séparés par espaces. On déduplique pour
  // éviter "premier premier" si le type matché est déjà "premier".
  const queryTokensRaw = [
    lastName,
    year,
    grade?.queryPart,
    setName,
    type.label,
    variantTag,
    namedInsert,
    parallelTag,
    parallelColor,
    modifier,
    cardCode?.toLowerCase() ?? printRun,
  ].filter(Boolean);
  const seen = new Set();
  const queryParts = [];
  for (const tok of queryTokensRaw) {
    const k = String(tok).toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    queryParts.push(tok);
  }

  return {
    fingerprint,
    cohortKey,
    cardCode,
    cardType: type.cardType,
    setName,
    namedInsert,
    parallelTag,
    parallelColor,
    variantTag,
    printRun,
    grade: grade?.grade ?? null,
    year,
    lastName,
    searchQuery: queryParts.join(" "),
  };
}

/**
 * Traits partiels d'un titre, SANS exiger nom+année (contrairement à
 * extractCardFingerprint qui retourne null dès que l'un des deux manque —
 * très fréquent : les titres eBay commencent souvent par l'année, ce qui
 * vide le nom). Permet de rejeter les mismatches durs (grade, parallèle,
 * tirage, #carte) même sur un titre trop bruité pour un fingerprint complet.
 * @param {string | null | undefined} title
 * @returns {{ grade: string | null; cardCode: string | null; printRun: string | null; parallelTag: string | null; parallelColor: string | null; namedInsert: string | null } | null}
 */
export function extractPartialFeatures(title) {
  if (!title || typeof title !== "string") return null;
  const t = title.trim();
  if (!t) return null;
  const grade = detectGrade(t);
  const type = detectCardType(t);
  return {
    grade: grade?.grade ?? null,
    // `cardType` distingue les familles de cartes qui n'ont RIEN à voir entre
    // elles malgré un parallèle homonyme. Cas réel : une « Series 1 Young Guns
    // Outburst #205 » (vendue ~656 $) et une « Extended Outburst 1st Round
    // Draft » (vendue ~130 $) partagent parallelTag « outburst » et n'avaient
    // aucun autre trait distinctif — la première polluait la cote de la
    // seconde, produisant un faux « −81 % sous la cote ».
    cardType: type?.cardType ?? null,
    // Série Upper Deck (Series 1 / Series 2 / Extended) — produits mutuellement
    // exclusifs. Même règle que `cardType` : un null ne tranche jamais.
    seriesTag: detectSeriesTag(t),
    cardCode: detectCardCode(t, null),
    printRun: detectPrintRun(t),
    parallelTag: detectParallelTag(t),
    parallelColor: detectParallelColor(t),
    namedInsert: detectNamedInsert(t),
    variantTag: detectVariantTag(t, type?.cardType ?? null),
  };
}

/**
 * @deprecated Use extractCardFingerprint.
 * @param {string | null | undefined} title
 */
export function extractCardNumber(title) {
  const fp = extractCardFingerprint(title);
  if (!fp?.cardCode) return null;
  return { cardNumber: fp.cardCode, searchQuery: fp.searchQuery };
}
