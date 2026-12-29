// Decides whether two launches of different databases are the same one, also for landing places, and groups those of
// several databases. No imports and no files: the app uses the same rules on the device. matching/cases.json and
// matching/landing-cases.json hold the test cases.
//
// Both need `lat` and `lon`; `name` and `elevation` are used when they are known, for a launch also `wind`
// ({ good, possible }), for a landing place `launches`, the names of the launches that name it in their database.

/** Distances in metres up to which two launches are the same; the further apart, the more has to agree. */
export const LIMITS = {
  samePlace: 25,
  touching: 50,
  near: 150,
  sameName: 300,
  allAgrees: 600,
  /** Greatest difference in altitude: as a rule, for equal names with matching wind, for contained names far apart. */
  elevation: 50,
  elevationEqualName: 100,
  elevationFar: 30,
  /** Pairs that are not merged, but worth a look. */
  candidate: 300,
  candidateSameName: 1000,
};

/** The same for landing places. A meadow is large and has no wind, so near ones need little else; far ones stay open. */
export const LANDING_LIMITS = {
  samePlace: 10,
  touching: 50,
  near: 150,
  elevation: 50,
  candidate: 100,
  candidateRelated: 300,
  candidateSameName: 500,
};

const EARTH_RADIUS = 6371008;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

const wordSet = (words) => new Set(words.split(" "));
/** Words that say nothing about the place. */
const FILLERS = wordSet(
  "a al au aux d da das de deco decollage decollages decolagem decollo degli dei del della den der des despegue di die do du e el en et i il in " +
    "l la las launch le les lo los o of og on paragliding parapente parapendio rampa site start startplatz sur take takeoff the treuil und y zone",
);
/** Words that many places share: they make a name equal, but alone they do not relate two names. */
const COMMON = wordSet(
  "bas beach berg cap champ col colle colline cote crete croix fjell fjellet grand grande gros haut haute hill lac mont montagne monte mount mountain " +
    "pas petit petite pic pico plage plaine plateau pointe puy roc roche rocher saint sainte san santa serre signal sommet station tete vallee village",
);
const SHORT_FORMS = { st: "saint", ste: "sainte", mt: "mont", mte: "monte" };
const DIRECTION_WORDS = {
  nord: "N", north: "N", norte: "N", norden: "N",
  sud: "S", south: "S", sor: "S", sued: "S", syd: "S",
  est: "E", east: "E", ost: "E", este: "E",
  ouest: "W", west: "W", oeste: "W", ovest: "W", vest: "W",
};

/** Distance in metres. */
export function distanceOf(a, b) {
  const radians = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * radians) / 2) ** 2 +
    Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(((b.lon - a.lon) * radians) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A name without accents and case. */
const foldName = (name) =>
  String(name ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[łøæœßđ]/gu, (letter) => ({ ł: "l", ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d" })[letter]);

/** What a name is without accents, case and punctuation; two spellings of one name have the same key. */
export const nameKey = (name) => foldName(name).match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";

/** The words, numbers and directions of a name, without accents and case. */
function nameParts(name) {
  const parts = { words: new Set(), numbers: new Set(), directions: new Set() };
  for (const token of foldName(name).match(/\p{L}+|\p{N}+/gu) ?? []) {
    const word = SHORT_FORMS[token] ?? token;
    if (/^\p{N}/u.test(word)) parts.numbers.add(String(Number(word)));
    else if (Object.hasOwn(DIRECTION_WORDS, word)) parts.directions.add(DIRECTION_WORDS[word]);
    else if (!FILLERS.has(word) && word.length > 1) parts.words.add(word);
  }
  return parts;
}

/**
 * Whether two words are the same but for one letter added, left out or replaced, or for a long common beginning
 * (Schnepfenried, Schnepfenriedkopf). In short words only a plural s counts.
 */
function isSameWord(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 4 && (`${a}s` === b || `${b}s` === a)) return true;
  if (Math.min(a.length, b.length) >= 8 && (a.startsWith(b) || b.startsWith(a))) return true;
  if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length, b.length) - start - end <= 1;
}

const areApart = (a, b) => a.size > 0 && b.size > 0 && ![...a].some((entry) => b.has(entry));

/**
 * Compares two names: `equal`, `contained` when all words of one are in the other, `related` when they share a telling
 * word, `different`, or `unknown` without a name. `conflict` is true for another number or direction, such as north and south.
 */
export function compareNames(first, second) {
  const a = nameParts(first);
  const b = nameParts(second);
  const conflict = areApart(a.numbers, b.numbers) || areApart(a.directions, b.directions);
  if (a.words.size === 0 || b.words.size === 0) return { names: "unknown", conflict };
  const [few, many] = a.words.size <= b.words.size ? [a.words, b.words] : [b.words, a.words];
  const shared = [...few].filter((word) => [...many].some((other) => isSameWord(word, other)));
  const telling = shared.some((word) => !COMMON.has(word) && word.length > 2);
  if (shared.length === few.size && few.size === many.size) return { names: "equal", conflict };
  if (shared.length === few.size && telling) return { names: "contained", conflict };
  return { names: telling ? "related" : "different", conflict };
}

/** Compares the winds: `agree` when a good direction of one suits the other, `opposed` when none is even next to it. */
export function compareWinds(first, second) {
  const indexes = (names) => (names ?? []).map((name) => COMPASS.indexOf(name)).filter((index) => index >= 0);
  const goodA = indexes(first?.good);
  const goodB = indexes(second?.good);
  if (goodA.length === 0 || goodB.length === 0) return "unknown";
  const gap = (from, to) =>
    Math.min(...from.flatMap((i) => to.map((j) => Math.min(Math.abs(i - j), COMPASS.length - Math.abs(i - j)))));
  const least = Math.min(
    gap(goodA, [...goodB, ...indexes(second.possible)]),
    gap(goodB, [...goodA, ...indexes(first.possible)]),
  );
  if (least === 0) return "agree";
  return least === 1 ? "close" : "opposed";
}

function verdictOf({ distance, names, conflict, winds, climb }) {
  const isEqual = names === "equal";
  const hasSameName = isEqual || names === "contained";
  const isLevel = (limit) => climb === undefined || climb <= limit;
  const agrees = winds === "agree";
  if (!conflict && winds !== "opposed") {
    // At one place the names may differ, and an altitude that differs a lot is an error of one source.
    if (distance <= LIMITS.samePlace && (agrees || (winds === "unknown" && isLevel(LIMITS.elevation)))) return "same";
    if (distance <= LIMITS.touching && (names !== "different" || (agrees && isLevel(LIMITS.elevation)))) return "same";
    if (distance <= LIMITS.near && hasSameName && agrees) return "same";
    if (distance <= LIMITS.near && (hasSameName || names === "related") && isLevel(LIMITS.elevation)) return "same";
    if (distance <= LIMITS.sameName && hasSameName && winds !== "close") {
      if (isLevel(isEqual && agrees ? LIMITS.elevationEqualName : LIMITS.elevation)) return "same";
    }
    if (distance <= LIMITS.allAgrees && hasSameName && agrees && climb !== undefined) {
      if (isLevel(isEqual ? LIMITS.elevation : LIMITS.elevationFar)) return "same";
    }
    if (distance <= LIMITS.candidateSameName && hasSameName) return "candidate";
  }
  if (distance <= LIMITS.touching * 2) return "candidate";
  return distance <= LIMITS.candidate && (hasSameName || names === "related") ? "candidate" : "different";
}

/**
 * Compares two launches of different databases. `verdict` is `same`, `candidate` (perhaps the same, a person decides)
 * or `different`; `score` orders the pairs, the lowest is the best.
 */
export function compareSites(a, b) {
  const distance = distanceOf(a, b);
  const { names, conflict } = compareNames(a.name, b.name);
  const winds = compareWinds(a.wind, b.wind);
  const climb =
    a.elevation === undefined || b.elevation === undefined ? undefined : Math.abs(a.elevation - b.elevation);
  const score = distance + { equal: 0, contained: 30, related: 150, unknown: 100, different: 150 }[names] + (winds === "agree" ? 0 : 25);
  return { verdict: verdictOf({ distance, names, conflict, winds, climb }), distance, names, conflict, winds, climb, score };
}

/** Words in names of landing places that say nothing about the place. */
const LANDING_WORDS =
  /(?<!\p{L})(?:(?:top|para)?landings?(?:place|zone|area|site|field)?|landeplatz|lz|att?err?iss?age|att?err?o|aterrizaje|atterraggio|pouso|offici[ae]l(?:le)?|oficial|main|zone|area)(?!\p{L})/giu;

const NAME_ORDER = ["equal", "contained", "related", "different", "unknown"];

/** Compares the names of two landing places; `best` also counts the names of the launches that lead there. */
function compareLandingNames(a, b) {
  const own = ({ name }) => String(name ?? "").replace(LANDING_WORDS, " ");
  const { names, conflict } = compareNames(own(a), own(b));
  const all = (landing) => [own(landing), ...(landing.launches ?? [])];
  const found = all(a).flatMap((first) => all(b).map((second) => compareNames(first, second).names));
  return { own: names, conflict, best: NAME_ORDER.find((result) => found.includes(result)) };
}

function landingVerdictOf({ distance, own, best, conflict, climb }) {
  const hasSameName = best === "equal" || best === "contained";
  const isRelated = hasSameName || best === "related";
  const isLevel = climb === undefined || climb <= LANDING_LIMITS.elevation;
  if (distance <= LANDING_LIMITS.samePlace) return "same";
  if (!conflict) {
    if (distance <= LANDING_LIMITS.touching && (isLevel || isRelated)) return "same";
    // Two names of their own that differ are two meadows of one flying site, also when the launch fits both.
    if (distance <= LANDING_LIMITS.near && isRelated && isLevel && own !== "different") return "same";
  }
  if (distance <= LANDING_LIMITS.candidate) return "candidate";
  if (distance <= LANDING_LIMITS.candidateRelated && isRelated) return "candidate";
  return distance <= LANDING_LIMITS.candidateSameName && hasSameName ? "candidate" : "different";
}

/** Compares two landing places, with the result of `compareSites`. */
export function compareLandings(a, b) {
  const distance = distanceOf(a, b);
  const { own, best, conflict } = compareLandingNames(a, b);
  const climb =
    a.elevation === undefined || b.elevation === undefined ? undefined : Math.abs(a.elevation - b.elevation);
  const score = distance + { equal: 0, contained: 10, related: 30, unknown: 50, different: 50 }[best];
  return { verdict: landingVerdictOf({ distance, own, best, conflict, climb }), distance, names: best, conflict, climb, score };
}

/**
 * Whether two landing places of one source are one: when launch records name them, a meadow is there once for each
 * launch. A source with records of their own for landing places has entered them apart on purpose.
 */
function isNamedTwice(a, b) {
  if (!a.launches?.length && !b.launches?.length) return false;
  const { distance, climb, conflict } = compareLandings(a, b);
  if (distance <= LANDING_LIMITS.samePlace) return true;
  const isLevel = climb === undefined || climb <= LANDING_LIMITS.elevation;
  return distance <= LANDING_LIMITS.touching && isLevel && !conflict && compareLandingNames(a, b).own !== "different";
}

/** The rules for `groupSites`: how to compare, how far to look, and whether two records of one source can be one. */
export const LAUNCH_RULES = { compare: compareSites, reach: LIMITS.candidateSameName, isOneInSource: () => false };
export const LANDING_RULES = {
  compare: compareLandings,
  reach: LANDING_LIMITS.candidateSameName,
  isOneInSource: isNamedTwice,
};

/**
 * All pairs of launches or landing places that are the same or candidates, the best first. In one source only pairs that
 * are the same are listed: the source has probably entered a place twice.
 */
export function findPairs(sites, sourceOf, { compare, reach } = LAUNCH_RULES) {
  const sorted = [...sites].sort((a, b) => a.lat - b.lat || (a.id < b.id ? -1 : 1));
  const maxLatitude = (reach / EARTH_RADIUS) * (180 / Math.PI) * 1.001;
  const pairs = [];
  sorted.forEach((site, index) => {
    for (let next = index + 1; next < sorted.length && sorted[next].lat - site.lat <= maxLatitude; next++) {
      const other = sorted[next];
      if (distanceOf(site, other) > reach) continue;
      const [a, b] = site.id < other.id ? [site, other] : [other, site];
      const result = compare(a, b);
      const isListed = sourceOf(site) === sourceOf(other) ? result.verdict === "same" : result.verdict !== "different";
      if (isListed) pairs.push({ a: a.id, b: b.id, ...result });
    }
  });
  return pairs.sort((p, q) => p.score - q.score || (p.a + p.b < q.a + q.b ? -1 : 1));
}

/**
 * Groups the launches that are one, with LANDING_RULES the landing places. A group made by the rules has at most one
 * record of a source, unless the rules say that two are one. `decisions` holds the answers of people:
 * `{ same: [ids] }` and `{ different: [ids] }`. If the rules join what a person keeps apart, only the decisions count
 * for this group.
 *
 * @returns `{ groups, candidates, vetoed }`: lists of ids, the open pairs, and the groups undone by a decision
 */
export function groupSites(sites, sourceOf, decisions = [], rules = LAUNCH_RULES) {
  const byId = new Map(sites.map((site) => [site.id, site]));
  const known = (ids) => ids.filter((id) => byId.has(id));
  const groupOf = new Map(sites.map((site) => [site.id, [site.id]]));
  const join = (a, b) => {
    const [target, moved] = [groupOf.get(a), groupOf.get(b)];
    if (target === moved) return;
    target.push(...moved);
    for (const id of moved) groupOf.set(id, target);
  };

  const manual = decisions.filter((decision) => decision.same).map((decision) => known(decision.same));
  for (const ids of manual) ids.slice(1).forEach((id) => join(ids[0], id));
  const manualGroups = new Map([...groupOf].map(([id, group]) => [id, [...group]]));

  const apart = decisions
    .filter((decision) => decision.different)
    .map((decision) => known(decision.different))
    .flatMap((ids) => ids.flatMap((a, index) => ids.slice(index + 1).map((b) => [a, b])));
  const isDecided = (pair) => apart.some(([a, b]) => (pair.a === a && pair.b === b) || (pair.a === b && pair.b === a));

  for (const [a, b] of apart) {
    if (manualGroups.get(a).includes(b)) throw new Error(`The decisions both join and separate ${a} and ${b}`);
  }

  const pairs = findPairs(sites, sourceOf, rules).filter((pair) => !isDecided(pair));
  for (const pair of pairs) {
    if (pair.verdict !== "same") continue;
    const [ownGroup, otherGroup] = [pair.a, pair.b].map((id) => groupOf.get(id).map((member) => byId.get(member)));
    const fits = (a, b) => sourceOf(a) !== sourceOf(b) || rules.isOneInSource(a, b);
    if (ownGroup.every((a) => otherGroup.every((b) => fits(a, b)))) join(pair.a, pair.b);
  }

  const vetoed = [];
  for (const [a, b] of apart) {
    const group = groupOf.get(a);
    if (group !== groupOf.get(b)) continue;
    vetoed.push([...group].sort());
    for (const id of group) groupOf.set(id, manualGroups.get(id));
  }
  // The groups that were undone share their lists again.
  const groups = [...new Map([...groupOf.values()].map((group) => [[...group].sort().join(), group])).values()];
  const candidates = pairs.filter((pair) => !groupOf.get(pair.a).includes(pair.b));
  return { groups, candidates, vetoed };
}
