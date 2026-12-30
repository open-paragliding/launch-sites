// The search of launches by name in the files launches/names.tsv, other-names.tsv and ids.tsv of a set.

/** Letters that Unicode does not take apart into a plain letter and an accent. */
const SPECIAL_LETTERS = { ø: "o", ł: "l", ß: "ss", ı: "i", đ: "d", ð: "d", æ: "ae", œ: "oe", þ: "th", ħ: "h", ŋ: "n", ŧ: "t", ς: "σ" };

/** A text as the search compares it: small letters without accents, and one space for all that is no letter or digit. */
export const fold = (text) =>
  text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[øłßıđðæœþħŋŧς]/gu, (letter) => SPECIAL_LETTERS[letter])
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const rowsOf = (text) => text.split("\n").filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.split("\t"));

/** The launches of names.tsv by their ids, each with the names it can be found by; its own name comes first. */
export function readNames(names, otherNames = "") {
  const launches = new Map();
  for (const [id, lat, lon, country, name] of rowsOf(names)) {
    launches.set(id, { id, lat: Number(lat), lon: Number(lon), country: country.toUpperCase(), name, names: [{ name, folded: fold(name) }] });
  }
  for (const [id, name] of rowsOf(otherNames)) launches.get(id)?.names.push({ name, folded: fold(name) });
  return launches;
}

/** The ids of the places by the ids of the records that they hold, from ids.tsv. */
export const readIds = (text) => new Map(rowsOf(text));

/**
 * How well a name fits, 0 is best: it is the text, it starts with it, a later word starts with it, every word of the text
 * starts a word of it, or it has every word somewhere inside. Undefined when it does not fit.
 */
function rankOf(name, text, words) {
  if (name === text) return 0;
  if (name.startsWith(text)) return 1;
  if (name.includes(` ${text}`)) return 2;
  if (words.every((word) => name.startsWith(word) || name.includes(` ${word}`))) return 3;
  return words.every((word) => name.includes(word)) ? 4 : undefined;
}

/** From so many letters or digits on a text is searched. */
export const MIN_LETTERS = 2;

/**
 * The launches whose name fits, the best first: by how well the name fits, then the nearest to the middle of the map, when
 * `distanceTo` is given, then the shorter name. `otherName` is there when the launch is found by that one.
 */
export function searchNames(launches, query, { distanceTo, limit = 20 } = {}) {
  const text = fold(query);
  if (text.length < MIN_LETTERS) return [];
  const words = text.split(" ");
  const found = [];
  for (const { names, ...launch } of launches.values()) {
    let best;
    for (const { name, folded } of names) {
      const rank = rankOf(folded, text, words);
      if (rank !== undefined && (best === undefined || rank < best.rank)) best = { rank, name };
    }
    if (!best) continue;
    const otherName = best.name === launch.name ? undefined : best.name;
    found.push({ ...launch, otherName, rank: best.rank, distance: distanceTo?.(launch) });
  }
  const order = new Intl.Collator("en");
  return found
    .sort((a, b) => a.rank - b.rank || (a.distance ?? 0) - (b.distance ?? 0) || a.name.length - b.name.length || order.compare(a.name, b.name) || (a.id < b.id ? -1 : 1))
    .slice(0, limit);
}

/**
 * What a list says about each launch beside its name, by the ids. `details` are functions that say more and more about a
 * launch: those that look the same with one get the next.
 */
export function tellApart(launches, details) {
  const said = new Map();
  let alike = launches;
  for (const detail of details) {
    const groups = Map.groupBy(alike, (launch) => {
      said.set(launch.id, detail(launch));
      return JSON.stringify([fold(launch.name), launch.country, launch.otherName, said.get(launch.id)]);
    });
    alike = [...groups.values()].filter((group) => group.length > 1).flat();
  }
  return said;
}
