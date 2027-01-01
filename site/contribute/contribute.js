// The page for contributions: choose a launch, a landing place or a new place on the map, change what is wrong or say what is
// known, check it and send it. Who is not signed in does that first; signing in and sending are in account.js. Everything that comes from the
// data files gets into the page as text, never as markup.

import { addressOf, MAX_ZOOM, MIN_ZOOM, readAddress } from "./address.js";
import { countryAt, partOf } from "./borders.js";
import { changedTopics, placeAfter, topicOfEntry, topicOfField, topicsFor, withoutTopic } from "./changes.js";
import { textDiff } from "./diff.js";
import { draftFor, draftsFor, endDraft, readDrafts, saveDraft, takeDraft } from "./drafts.js";
import { ACCESS_WAYS, ACTIONS, AMENITIES, cleanValues, CONSENT, consentFor, CONTACT_ROLES, contactKey, FAR_LANDING_PROBLEM, fieldOf, FIELDS, FORMAT, isLandingId, isSameLanguage, KINDS, labelOf, lacksRules, LAUNCH_METHODS, levelText, licenceParts, MAX_LANDING_METRES, LEVELS, NONE, OFFICIAL, otherNameKey, problemOf, RADIO_USES, radioText, readId, readValues, replacedTexts, RULES_PROBLEM, SAME_LANDING_METRES, STATUSES, SURFACES, TEXT_FIELDS, TEXT_TOPICS, textKey, textOfKey, textKeysText, TRANSLATION, translationKey, UNKNOWN_LANGUAGE } from "./form.js";
import { finder } from "./finder.js";
import { personOnMap } from "./here.js";
import { LANGUAGE, parts, plural, t } from "./i18n.js";
import { LANGUAGE_NAMES, LANGUAGES } from "./languages.js";
import { contactProblems, contactsIn, moveContacts, publicTests, withoutContacts } from "./personal-data.js";
import { ADD_ZOOM, keepMiddle, ON_METRES, placer } from "./placing.js";
import { positionProblem, readPosition, readTypedPosition } from "./positions.js";
import { readIds, readNames, searchNames, tellApart } from "./search.js";
import { askOfLink, BASICS, firstPart, isPlacedIn, LINK_NAMES, linkOf, nextPart, partToRestore, readCheck, RING, stepsOf, topicsIn, wayBack } from "./steps.js";
import { linkedText, publishedText, textsBesideEdited, topicName, topicsOf, translatedText, translationOf } from "./texts.js";
import { translationLoader } from "./translations.js";
import { WIND_STATES, windChanges, windControl, windRose, windText } from "./wind.js";

/** The words of form.js in the language of the page. */
const [ACCESS_NAMES, AMENITY_NAMES, METHOD_NAMES, ROLE_NAMES, STATUS_NAMES, SURFACE_NAMES, USE_NAMES] =
  [ACCESS_WAYS, AMENITIES, LAUNCH_METHODS, CONTACT_ROLES, STATUSES, SURFACES, RADIO_USES].map((names) =>
    Object.fromEntries(Object.entries(names).map(([value, text]) => [value, t(text)])));

const L = globalThis.L;
const ROOT = new URL("../", import.meta.url);
/** The parts of the sets on the map: `kind` is the list in the manifest and in a tile. Those with one `entry` share a switch. */
const LAYERS = [
  { id: "combined-by-sa", kind: "launches", entry: "launches", title: t("Launches"), color: "--launch" },
  { id: "combined-by-sa", kind: "landings", entry: "landings", title: t("Landing places"), color: "--landing" },
  { id: "osm", kind: "launches", entry: "osm", title: t("Places of OpenStreetMap"), color: "--launch-osm" },
  { id: "osm", kind: "landings", entry: "osm", title: t("Places of OpenStreetMap"), color: "--landing" },
];
/** The set whose names are searched. */
const SEARCHED_SET = "combined-by-sa";
/** So far from a place of OpenStreetMap the ring starts: a phone shows 40 km in the Alps, and the spot is not below the ring. */
const ANEW = { zoom: 10, minMetres: 5000, maxMetres: 10_000 };
/** From this zoom on the launches or landing places are loaded. */
const MIN_ZOOMS = { launches: 7, landings: 10 };
/** The map goes at least so close to a place that it shows. */
const PLACE_ZOOM = 13;
const LISTS = { launch: "launches", landing: "landings" };
const NEAR_METRES = 300;
/** How far the page looks for more to correct after a contribution. */
const MORE_METRES = 1000;
const MORE_COUNT = 4;
const CENTRE_COUNTS = { launch: 6, landing: 4 };
const START = { zoom: MIN_ZOOM, centre: [30, 10] };

const byId = (id) => document.getElementById(id);
/** An element with the given properties and children; texts become text nodes. */
function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter((child) => child !== undefined && child !== null));
  return element;
}
/** The name of a field as the page shows it; the issue has the English one. */
const nameOfField = (id) => t(labelOf(id));
const problemText = ({ field, sentences }) => sentences.map(({ text, values }) => t(text, { label: nameOfField(field), ...values })).join(" ");
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const positionText = ({ lat, lon }) => `${Number(lat.toFixed(6))}, ${Number(lon.toFixed(6))}`;
const metresText = (metres) => t("{metres} m", { metres });
/** The same digits after the point for all numbers of a kind. */
const fixedNumber = (value, digits) => value.toLocaleString(LANGUAGE, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
const distanceText = (metres) => (metres < 1000 ? metresText(Math.round(metres)) : t("{kilometres} km", { kilometres: fixedNumber(metres / 1000, metres < 100_000 ? 1 : 0) }));
const kindOf = ({ id }) => (isLandingId(id) ? "landing" : "launch");
/** The loaded launches that lead to a landing place, by its id and then by theirs. Most landing places have no name. */
const launchesOf = new Map();
const launchesTo = ({ id }) => [...(launchesOf.get(id)?.values() ?? [])];
function nameOf(site) {
  if (site.name) return site.name;
  if (kindOf(site) === "launch") return t("Launch without a name");
  const launch = launchesTo(site).find(({ name }) => name);
  return launch ? t("Landing place of {name}", { name: launch.name }) : t("Landing place without a name");
}
const isOfOsm = (site) => site.id.startsWith("osm:");
/** In a list a place of OpenStreetMap is named as such: it is in a set of its own. */
const listedName = (site) => (isOfOsm(site) ? `${nameOf(site)} (OpenStreetMap)` : nameOf(site));
const countryNames = new Intl.DisplayNames([LANGUAGE], { type: "region" });
const languageNames = new Intl.DisplayNames([LANGUAGE], { type: "language" });
/** Browsers do not have all names; what they lack is taken from LANGUAGE_NAMES. */
const knownLanguages = new Intl.DisplayNames([LANGUAGE], { type: "language", fallback: "none" });
const RECOMMENDED_LANGUAGE = "en";
const codeOf = (tag) => LANGUAGES.find((code) => isSameLanguage(code, tag));
const PAGE_LANGUAGE = codeOf(LANGUAGE) ?? RECOMMENDED_LANGUAGE;
const isLanguageKnown = (lang) => Boolean(lang) && lang !== UNKNOWN_LANGUAGE;

// --- The map, the launches and the landing places ---

const { zoom, centre } = readAddress(location.hash).view ?? START;
const map = L.map("map", { worldCopyJump: true, minZoom: MIN_ZOOM, renderer: L.canvas({ tolerance: 8 }) }).setView(centre, zoom);
keepMiddle(map);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
/** Leaflet reads the credits and the names of the layers as HTML: a text of the page goes there only through this. */
const escapeHtml = (text) => text.replace(/[&<>"]/gu, (char) => `&#${char.codePointAt(0)};`);
const OSM_CREDIT = `© <a href="https://www.openstreetmap.org/copyright">${escapeHtml(t("OpenStreetMap contributors"))}</a>`;
const relief = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
  maxZoom: MAX_ZOOM,
  maxNativeZoom: 17,
  attribution: parts("Map data: {data} | Map style: {style}", {
    data: { html: `${OSM_CREDIT}, SRTM` },
    style: { html: '© <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)' },
  }).map((part) => part.html ?? escapeHtml(part)).join(""),
}).addTo(map);
const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: MAX_ZOOM, attribution: OSM_CREDIT });
L.control.scale({ imperial: false }).addTo(map);

/** On a small screen the list of the layers would cover the map. */
const isSmall = matchMedia("(max-width: 59.99rem)").matches;
const layerControl = L.control.layers(null, null, { collapsed: isSmall, position: "bottomleft" })
  .addBaseLayer(relief, escapeHtml(t("Relief"))).addBaseLayer(streets, escapeHtml(t("Streets"))).addTo(map);
// Leaflet has its own titles in English only.
for (const [part, title] of [["zoom-in", t("Zoom in")], ["zoom-out", t("Zoom out")], ["layers-toggle", t("Layers")]]) {
  const button = map.getContainer().querySelector(`.leaflet-control-${part}`);
  for (const name of ["title", "aria-label"]) if (button.hasAttribute(name)) button.setAttribute(name, title);
}

const person = personOnMap({ map, button: byId("here") }, {
  distanceText,
  colorOf: cssColor,
  minZoom: () => (placing.isOn() ? ADD_ZOOM : PLACE_ZOOM),
  onArrive: () => placing.unlock(),
  onChange() {
    showHint();
    placing.tellPerson();
  },
});

/** A new place, see placing.js. */
const placing = placer(map, {
  positionText,
  personText: (place) => person.textAt(place),
  lookAround: (place, kinds) => (current ? lookAroundPoint(place) : lookAround(place, kinds)),
  onAdd(kind, place, asked) {
    if (current) {
      setPoint(place);
      return;
    }
    // Neither a late position nor a draft that is still loaded comes in between.
    person.goOn();
    choice = {};
    startForm("add", kind, { place, ...asked });
  },
});

/** The entries of LAYERS that are loaded, with `manifestUrl, sources, translations, tiles, loads, group, sites, markers`. */
const layers = [];
/** What each switch shows, by `entry`. The places of OpenStreetMap are off until the person switches them on. */
const groups = new Map(LAYERS.map(({ id, entry }) => [entry, id === "osm" ? L.layerGroup() : L.layerGroup().addTo(map)]));
const isOsmOn = () => map.hasLayer(groups.get("osm"));
/** Whether places are missing on the map because a file could not be loaded. */
let isIncomplete = false;
let isLoading = false;
let lastUpdate = 0;
/** The files of the combined set for the search, by name: the addresses of names.tsv, other-names.tsv and ids.tsv. */
let searchFiles;

async function load(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}
const readJson = async (url) => (await load(url)).json();
const readText = async (url) => (await load(url)).text();

/** Loads the list of the tiles of a set, as index.json names it. */
async function loadSet({ id, formats }) {
  const manifestUrl = new URL(formats[FORMAT], ROOT);
  const manifest = await readJson(manifestUrl);
  if (id === SEARCHED_SET) {
    searchFiles = Object.fromEntries(Object.values(LISTS).map((kind) => [
      kind, Object.fromEntries(["names", "otherNames", "ids"].map((name) => [name, new URL(manifest[kind][name].path, manifestUrl)])),
    ]));
  }
  for (const layer of LAYERS.filter((it) => it.id === id)) {
    const { tiles } = manifest[layer.kind];
    const sources = manifest.sources.map(({ key }) => key);
    layers.push({ ...layer, manifestUrl, sources, translations: manifest.translations ?? [], tiles, loads: new Map(), group: groups.get(layer.entry), sites: new Map(), markers: L.layerGroup() });
  }
  showOsm();
}

/** The set of OpenStreetMap in index.json, if it is published. */
let osmSet;
/** Loads what the map needs at first. Returns whether all of it is there. */
async function loadCatalog() {
  const { sets } = await readJson(new URL("index.json", ROOT));
  const published = [...new Set(LAYERS.map(({ id }) => id))].map((id) => sets.find((set) => set.id === id)).filter(Boolean);
  osmSet = published.find(({ id }) => id === "osm");
  byId("credits").textContent = t("Launches and landing places: {credits}", { credits: published.map(({ attributionShort }) => attributionShort).join("; ") });
  for (const [entry, group] of groups) {
    const parts = LAYERS.filter((layer) => layer.entry === entry && published.some(({ id }) => id === layer.id));
    const keys = parts.map(({ kind, color }) => `<span class="key ${kind} ${color.slice(2)}"></span>`).join("");
    if (parts.length > 0) layerControl.addOverlay(group, `${keys} ${escapeHtml(parts[0].title)}`);
  }
  await Promise.all(published.filter((set) => set !== osmSet).map(loadSet));
  return true;
}
const catalog = loadCatalog().catch(() => false);
/** The set of OpenStreetMap is loaded only when its places are switched on or one of them is open. */
const loadOsm = once(async () => {
  await catalog;
  if (osmSet) await loadSet(osmSet);
});

/** A square on the canvas of the map, for landing places. Leaflet has only circles of a fixed size there. */
const SquareMarker = L.CircleMarker.extend({
  _updatePath() {
    const renderer = this._renderer;
    if (!renderer._drawing || this._empty()) return;
    const { x, y } = this._point;
    renderer._ctx.beginPath();
    renderer._ctx.rect(x - this._radius, y - this._radius, 2 * this._radius, 2 * this._radius);
    renderer._fillStroke(renderer._ctx, this);
  },
});

const markerStyle = ({ color }) => ({ radius: 7, weight: 2, color: cssColor("--launch-line"), fillColor: cssColor(color), fillOpacity: 1 });

/** Where the translations of the texts of a loaded place are, and its marker: `{ layer, area, marker }`. */
const homes = new WeakMap();
const loadTranslations = translationLoader(readJson);

async function loadTile(layer, tile) {
  const content = await readJson(new URL(tile.path, layer.manifestUrl));
  const Marker = layer.kind === "landings" ? SquareMarker : L.CircleMarker;
  for (const site of content[layer.kind]) {
    layer.sites.set(site.id, site);
    for (const { id } of site.landings ?? []) {
      if (!launchesOf.has(id)) launchesOf.set(id, new Map());
      launchesOf.get(id).set(site.id, site);
    }
    const marker = new Marker([site.lat, site.lon], { ...markerStyle(layer), bubblingMouseEvents: false });
    marker.on("click", ({ latlng, originalEvent }) => {
      if (current && placing.isOn()) placing.tap(latlng, originalEvent);
      else if (current) tapMap(latlng, site);
      else openSite(site);
    });
    marker.on("contextmenu", () => {
      if (!current) openSite(site);
    });
    layer.markers.addLayer(marker);
    homes.set(site, { layer, area: tile.area, marker });
  }
  raiseLaunches();
}

/** Some landing places are where their launch is: the launch stays on top, and the lists have both. */
function raiseLaunches() {
  for (const { kind, group, markers } of layers) {
    if (kind === "landings" && map.hasLayer(group)) markers.eachLayer((marker) => marker.bringToBack());
  }
}

/** The marker of the open place of OpenStreetMap: it is there also while the others are switched off. */
let osmMarker = null;
/**
 * A person sets a new place from what they know, not from OpenStreetMap: until it is sent, the map is without its places, also while a
 * tap on it can be the spot of a new landing place.
 */
function showOsm() {
  const isHidden = placing.isOn() || current?.action === "add" || landingIds.some(isPoint) || (current && nearCount > 0 && canHavePoints());
  for (const { id, group, markers } of layers) {
    if (id === "osm" && isHidden) group.removeLayer(markers);
    else if (!group.hasLayer(markers)) group.addLayer(markers);
  }
  if (!isOsmOn()) osmMarker?.remove();
  osmMarker = !isHidden && opened?.id && isOfOsm(opened) ? homes.get(loadedSite(opened.id))?.marker : null;
  osmMarker?.addTo(map);
  map.getContainer().toggleAttribute("data-without-osm", isHidden);
  raiseLaunches();
}
map.on("overlayadd overlayremove", () => {
  showOsm();
  updateMap();
});

/**
 * Loads the launches and landing places of an area, or only those of some kinds, with those of OpenStreetMap or without. Returns
 * whether all of them are there; a file that fails is tried again the next time.
 */
async function loadArea(area, hasOsm, kinds = ["launches", "landings"]) {
  const hasCatalog = await catalog;
  const load = (isOsm) => loadTiles(area, layers.filter(({ id, kind }) => (id === "osm") === isOsm && kinds.includes(kind)));
  // Our own places do not wait for the list of the others.
  const loads = [load(false), !hasOsm || loadOsm().then(() => load(true), () => false)];
  return (await Promise.all(loads)).every(Boolean) && hasCatalog;
}
async function loadTiles({ south, west, north, east }, from) {
  const loads = from.flatMap((layer) =>
    layer.tiles
      .filter((tile) => tile.south <= north && tile.north >= south && tile.west <= east && tile.east >= west)
      .map((tile) => {
        if (!layer.loads.has(tile.path)) {
          const load = loadTile(layer, tile).then(
            () => true,
            () => {
              layer.loads.delete(tile.path);
              return false;
            },
          );
          layer.loads.set(tile.path, load);
        }
        return layer.loads.get(tile.path);
      }),
  );
  return (await Promise.all(loads)).every(Boolean);
}

/** The loaded launches or landing places with their distance from a place, the nearest first; also those of a hidden layer. */
function sitesNear(kind, { lat, lon }, limit = Infinity) {
  return layers
    .filter((layer) => layer.kind === LISTS[kind])
    .flatMap(({ sites }) => [...sites.values()])
    .map((site) => ({ site, distance: map.distance([lat, lon], [site.lat, site.lon]) }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance);
}

function siteList(entries, onChoose = (site) => openSite(site, { isCentred: true })) {
  return entries.map(({ site, distance }) => {
    const button = make("button", { type: "button" }, make("span", {}, listedName(site)), make("span", { className: "distance" }, distanceText(distance)));
    button.addEventListener("click", () => onChoose(site));
    return make("li", {}, button);
  });
}

/** The kinds that the map has at its zoom. */
const shownKinds = () => Object.keys(MIN_ZOOMS).filter((kind) => map.getZoom() >= MIN_ZOOMS[kind]);

/** What the map says about the kinds that it does not show, by `kindsOf`. */
const HINTS = {
  zoom: {
    launches: t("Zoom in to see the launches"), landings: t("Zoom in to see the landing places"),
    both: t("Zoom in to see the launches and landing places"),
  },
  loading: {
    launches: t("Loading the launches …"), landings: t("Loading the landing places …"), both: t("Loading the launches and landing places …"),
  },
  incomplete: {
    launches: t("Some launches could not be loaded."), landings: t("Some landing places could not be loaded."),
    both: t("Some launches and landing places could not be loaded."),
  },
};
const kindsOf = (kinds) => (kinds.length > 1 ? "both" : kinds[0]);

function showHint() {
  const lines = [];
  // While the person adds a place, the question about it says where they are.
  if (person.text() && !placing.isOn()) lines.push(person.text());
  // An open place has the map for itself, and a form only what it asks for.
  const isBusy = !byId("place").hidden || Boolean(current);
  if (pick) lines.push(pick.hint);
  else if (placing.isOn()) lines.push(placing.hint());
  else if (current?.part === "position") lines.push({ launch: t("Drag the marker to move the launch"), landing: t("Drag the marker to move the landing place") }[current.kind]);
  // Whenever launches or landing places of this view are missing on the map, the map says so.
  const shown = shownKinds();
  const isFar = (kind) => map.getZoom() < MIN_ZOOMS[kind];
  // What the person has switched off is not missing.
  const isOn = (kind) => layers.length === 0 || layers.some((layer) => layer.kind === kind && map.hasLayer(layer.group));
  const missing = Object.keys(MIN_ZOOMS).filter((kind) => isFar(kind) && isOn(kind));
  if (missing.length > 0 && !placing.isOn() && !isBusy) lines.push(HINTS.zoom[kindsOf(missing)]);
  if (shown.length > 0) {
    if (isLoading && !isBusy) lines.push(HINTS.loading[kindsOf(shown)]);
    else if (isIncomplete && !isLoading) lines.push(`${HINTS.incomplete[kindsOf(shown)]} ${t("Move the map or reload the page to try again.")}`);
  }
  // It is read aloud when it is written, so only when it is another one.
  const text = lines.join("\n");
  if (byId("map-hint").textContent !== text) byId("map-hint").textContent = text;
}

async function updateMap() {
  const update = ++lastUpdate;
  isLoading = true;
  showHint();
  if (!(await catalog)) isIncomplete = true;
  const kinds = shownKinds();
  if (kinds.length > 0) {
    const bounds = map.getBounds();
    const area = { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
    isIncomplete = !(await loadArea(area, isOsmOn(), kinds));
  }
  // The map has moved on: the newer update shows its own state.
  if (update !== lastUpdate) return;
  isLoading = false;
  showHint();
  const { lat, lng } = map.getCenter().wrap();
  let isEmpty = true;
  for (const [kind, limit] of Object.entries(CENTRE_COUNTS)) {
    const nearest = kinds.includes(LISTS[kind]) ? listed(sitesNear(kind, { lat, lon: lng })).slice(0, limit) : [];
    byId(`centre-${LISTS[kind]}`).replaceChildren(...siteList(nearest));
    byId(`centre-${LISTS[kind]}`).previousElementSibling.hidden = nearest.length === 0;
    if (nearest.length > 0) isEmpty = false;
  }
  byId("centre").hidden = isEmpty;
}

// --- The chosen launch, landing place or new place ---

/**
 * What the form is about: `{ action, kind, site, initial, state, … }`, and where the person is in it: `part` and `isFirst` as
 * in steps.js, `depth`, how many entries of the history the form has before this one, and `key`, which names the form there.
 * `ring` is for the part RING: `{ lat, lon, isLocked, entry }`, where it starts and which entry of `landingIds` it moves, if any.
 * `question` is the topic that is open in the list.
 */
let current = null;
/** What a tap on the map means while the form is open: `{ hint, onTap(place, site) }`; `site` is what was tapped, if any. */
let pick = null;
let placeMarker = null;

/** The second press of a double tap was meant for what stood there before, not for what the first one has shown in its place. */
const DOUBLE_PRESS_MS = 400;
const DOUBLE_PRESS_PIXELS = 30;
let shownAt = -Infinity;
let pressed = { timeStamp: -Infinity };
/** account.js puts one thing in the place of another when an answer comes, whenever that is: so soon after it nobody has seen the new buttons. */
const UNSEEN_MS = 600;
let changedAt = -Infinity;
byId("panel").addEventListener("click", (event) => {
  const { timeStamp, clientX, clientY } = pressed;
  const isNear = Math.hypot(event.clientX - clientX, event.clientY - clientY) <= DOUBLE_PRESS_PIXELS;
  // A press of a key has no detail: the focus has moved away from the button.
  const isUnseen = event.timeStamp - changedAt < UNSEEN_MS && event.target.closest("#account, #send-bar");
  if (event.detail === 0 || (!isUnseen && (shownAt < timeStamp || event.timeStamp - timeStamp > DOUBLE_PRESS_MS || !isNear))) {
    pressed = event;
    return;
  }
  event.preventDefault();
  event.stopPropagation();
}, { capture: true });

const isInCheck = () => current?.part === "check";
/** Shows one of the views. On a phone it begins at the upper edge, with the map as far as the view needs it. */
function show(id, title) {
  // The check ends with sending.
  for (const section of ["placing", "start", "place", "ask", "form", "send"]) byId(section).hidden = section !== id && !(section === "send" && id === "form" && isInCheck());
  const isTask = ["ask", "form", "send"].includes(id);
  byId("task").hidden = !isTask;
  document.body.dataset.view = id;
  document.body.toggleAttribute("data-map", MAP_PARTS.includes(current?.part));
  byId("contributions").hidden = isTask;
  // While a form is open, the map is for its places.
  byId("here").hidden = isTask;
  byId("add-place").hidden = id !== "start";
  byId("find").hidden = !["start", "place"].includes(id);
  // Here the person can also type where the place is; above the map a phone has no room for it.
  const isAnew = id === "placing" && Boolean(opened.isAnew);
  byId("placing").toggleAttribute("data-anew", isAnew);
  if (isAnew) {
    byId("find").hidden = false;
    byId("placing-own").after(byId("find"));
  } else if (byId("placing").contains(byId("find"))) document.querySelector("main").prepend(byId("find"));
  shownAt = performance.now();
  showOsm();
  showHint();
  person.goOn();
  map.invalidateSize();
  if (isAccountLost) showLost();
  title.focus({ preventScroll: true });
  scrollTo(0, 0);
}
/** The parts of the form that ask for a place on the map. */
const MAP_PARTS = ["position", "place-landings", "place-parking"];

function showStart() {
  reset();
  map.closePopup();
  showDrafts();
  show("start", byId("start-title"));
}

/** The place that the person looks for on the map goes below the ring; `at` is where it is, if that is known. */
function showPlacing(at) {
  reset();
  map.closePopup();
  showRing(opened, at);
}
function showRing(asks, at) {
  if (at) map.setMiddle(L.latLng(at), Math.max(map.getZoom(), ADD_ZOOM));
  placing.start(asks);
  showHint();
  show("placing", byId("placing-title"));
  // On a phone the map and the question fill the screen together.
  if (isSmall) document.querySelector("main").scrollIntoView({ block: "start" });
  // It is the map that has to be moved, also with the keys.
  map.getContainer().focus({ preventScroll: true });
}

/** Where the places of OpenStreetMap are that were open: the page that is loaded anew has their files no more, but the map can still be there. */
const SEEN_OSM = "launch-sites-seen-osm";
function readSeenOsm() {
  try {
    return JSON.parse(sessionStorage.getItem(SEEN_OSM)) ?? [];
  } catch {
    return [];
  }
}
function rememberOsm({ lat, lon }) {
  try {
    const others = readSeenOsm().filter((it) => it.lat !== lat || it.lon !== lon);
    sessionStorage.setItem(SEEN_OSM, JSON.stringify([...others, { lat, lon }]));
  } catch {
    // Then only this page knows it.
  }
}
const isOnSeenOsm = (place) => readSeenOsm().some((it) => map.distance(place, it) <= ON_METRES);
/** The position of a place of OpenStreetMap must not get into a contribution unnoticed. Who was never shown one here has not looked at it. */
const isOnOsm = (place) => isOnSeenOsm(place) || Object.keys(LISTS).some((kind) => sitesNear(kind, place, ON_METRES).some(({ site }) => isOfOsm(site)));

/** The place of OpenStreetMap that is open or in the middle of the map. */
const osmPlaceHere = () => (opened?.id && isOfOsm(opened) ? opened : isOnOsm(currentView()) ? currentView() : undefined);

/** The map goes out and to a random side, so that the person finds their place without the one of OpenStreetMap. */
function goAway({ lat, lon }) {
  const metres = ANEW.minMetres + Math.random() * (ANEW.maxMetres - ANEW.minMetres);
  const angle = Math.random() * 2 * Math.PI;
  const degrees = metres / 111_195;
  map.setMiddle(L.latLng(lat + degrees * Math.cos(angle), lon + (degrees * Math.sin(angle)) / Math.cos((lat * Math.PI) / 180)), ANEW.zoom);
}

/**
 * The person adds a place, perhaps one that they have searched. The ring starts at `at`, else in the middle of the map, but far `from` a
 * place of OpenStreetMap: then they look for theirs anew.
 */
function startPlacing({ name = "", isLanding = false, at, from = at || opened?.isAnew ? undefined : osmPlaceHere() } = {}) {
  const asks = { name: cleanName(name), isLanding, isAnew: Boolean(from || opened?.isAnew) };
  const { lat, lon } = from ?? at ?? {};
  signInFirst({ action: "add", isRing: true, lat, lon, view: currentView(), ...asks }, () => {
    openStep({ ...asks, hasSignIn: Boolean(asked?.hasSignIn) });
    if (from) goAway(from);
    showPlacing(at);
    saveStep();
  });
}

// --- Signing in comes first, see account.js ---

/** The module account.js, once it is there: it is loaded after the page, which works without it. */
let account = null;
/** It could not be loaded: a blocker can take one of our own files by its name. */
let isAccountLost = false;
/** The newest that account.js has not heard yet: `{ tell, view }`. */
let untold = null;
/** Settled when account.js has started, or could not be loaded. */
let accountStart;

/** Tells account.js something, at once or when it is there, if the page still shows the same `view` then. */
function tellAccount(tell, view) {
  if (account) tell();
  else untold = { tell, view };
}

async function loadAccount() {
  try {
    const module = await import("./account.js");
    module.start({ goOnWith, endLink: () => { cleanAddress(); saveStep(); }, onChange: () => { changedAt = performance.now(); }, onSent });
    account = module;
  } catch (error) {
    console.warn("Account:", error.name);
    isAccountLost = true;
    showLost();
    if (!isEmailLink() || asked) return;
    byId("contributions").open = true;
    byId("trouble").scrollIntoView({ block: "center" });
    return;
  }
  if (untold && (!untold.view || document.body.dataset.view === untold.view)) untold.tell();
  untold = null;
}

/** Without account.js its place says so. A browser remembers that a script could not be loaded: only the page loaded anew asks again. */
function showLost() {
  const { view } = document.body.dataset;
  const box = byId("trouble");
  byId("trouble-title").textContent = t("The sign-in could not be loaded.");
  byId("trouble-text").textContent = t("A blocker in the browser can be the reason: switch it off for this page.");
  const isSending = view === "form" && isInCheck();
  byId("trouble-kept").textContent = !isSending ? t("Nothing is lost.")
    : hasContact() ? t("What you have filled in stays here, but not the contact: enter it once more after “Try again”.") : t("What you have filled in stays here.");
  byId("trouble-ways").hidden = true;
  byId("account-start").hidden = true;
  for (const id of ["ask-state", "send-state", "account-result"]) byId(id).textContent = "";
  if (view === "ask" || isSending) byId(view === "ask" ? "ask" : "send-here").append(box);
  else byId("account-title").after(box);
  box.hidden = false;
}
byId("trouble-again").addEventListener("click", () => {
  if (isAccountLost) location.reload();
});
byId("account-open").addEventListener("click", () => {
  if (!account) byId("account-result").textContent = t("Loading …");
  tellAccount(() => account.open());
});

const titleOf = ({ action, kind }, name) => (kind ? `${t(ACTIONS[action](kind))}${name ? `: ${name}` : ""}` : t("Add a place"));

/**
 * Does `open` for what the person has pressed: at once when they are signed in, else after the page to sign in, which is a step
 * of its own in the history. Returns what `open` does, in the first case. `name` is that of the place.
 */
function signInFirst(ask, open, name = ask.name) {
  const answer = {
    ask,
    onNeeded() {
      asked.hasSignIn = true;
      saveStep();
      showSteps({ ...ask, part: "sign-in", hasSignIn: true });
    },
    async goOn() {
      if ((await open()) === false) showOwnPlace();
    },
  };
  if (account?.canBegin()) return open();
  const { id, lat, lon, isLanding, isAnew } = ask;
  openStep({ id, lat, lon, name: ask.name, isLanding, isAnew }, { isForm: true, ask: { ...ask, hasSignIn: Boolean(asked?.hasSignIn) } });
  reset();
  map.closePopup();
  // Where the ring for a new place starts is not yet a place.
  if (lat !== undefined && !ask.isRing) markPlace(ask, ask.kind, name);
  byId("task-title").textContent = ask.part === "wind" ? `${t("Edit wind")}${name ? `: ${name}` : ""}` : titleOf(ask, name);
  byId("task-back").hidden = false;
  byId("steps").hidden = !asked.hasSignIn;
  if (asked.hasSignIn) showSteps({ ...ask, part: "sign-in", hasSignIn: true });
  if (!account) byId("ask-state").textContent = t("Loading …");
  show("ask", byId("task-title"));
  tellAccount(() => account.ask(answer), "ask");
  return undefined;
}

/** What the person has pressed, once more: the page was loaded anew, or the link of an e-mail has opened it. */
async function askAgain({ action, kind, part, draftId, id, lat, lon, name, isLanding, isAnew, isRing, view, text, into, isFromLink }) {
  const draft = readDrafts().find((it) => it.id === draftId);
  // The page was opened somewhere else. A link that names only an id does not know yet where that is.
  if (isFromLink && (draft || !(id || isRing))) map.setView([lat, lon], Math.max(map.getZoom(), PLACE_ZOOM), { animate: false });
  if (draft) startDraft(draft, part);
  else if (isRing) {
    if (view) map.setMiddle(L.latLng([view.lat, view.lon]), view.zoom);
    startPlacing({ name, isLanding, ...(lat !== undefined && { [isAnew ? "from" : "at"]: { lat, lon } }) });
  } else if (!id) startForm(action, kind, { place: { lat, lon }, name, isLanding });
  else {
    showLoading();
    const isLatest = latest();
    const { site, isChecked } = await findSite(id, { lat, lon });
    // What this browser knows about it can still come.
    if (!site && isFromLink) await accountStart;
    if (!isLatest()) return;
    // The link says only the id: the map goes there now.
    if (site && isFromLink) map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
    if (site) startForm(action, kind, { site, text, into }, part === "check" ? undefined : part);
    else if (isFromLink) {
      const goOn = () => {
        goToStart();
        notify(isChecked ? t("This place was not found. Choose it on the map.") : t("The place could not be loaded"));
      };
      if (!isEmailLink()) goOn();
      else {
        // The link of an e-mail signs the person in all the same.
        signInFirst({ action, kind, id, lat, lon, part, text, into, isFromLink }, goOn);
        opened = null;
        saveStep();
      }
    } else showOwnPlace();
  }
}
/** The entry of the page becomes that of what was pressed elsewhere or before. */
function openPressed(ask) {
  const { id, lat, lon } = ask;
  opened = { id, lat, lon };
  asked = { ...ask, hasSignIn: true };
  isFormStep = true;
  saveStep();
  askAgain(asked);
}
/**
 * What this browser remembers of what was pressed, for account.js: it can know more about it than a link does, such as a name or a
 * form that is filled in. Something else that was pressed there before does not count. Without a link it is opened only `isToResume`, and if the page shows nothing else. Returns whether something
 * that was pressed is open now.
 */
function goOnWith(ask, isToResume) {
  const isLinked = Boolean(ask && linked && asked) && linkOf(asked) === linkOf(ask);
  const isResumed = Boolean(ask) && isToResume && !isAskLeft && !asked && !isFormStep && (!opened || (Boolean(opened.id) && opened.id === ask.id));
  if (isLinked || isResumed) openPressed({ ...ask, isFromLink: true });
  return Boolean(asked) || isFormStep;
}
// In another language the person goes on with what they have pressed.
document.addEventListener("click", ({ target }) => {
  const link = target.closest("#language a");
  if (!link) return;
  const language = new URL(link.href).searchParams.get("language");
  const query = new URLSearchParams(isEmailLink() ? location.search : asked ? linkOf(asked) : "");
  query.delete("language");
  link.search = [language && `language=${language}`, query.toString()].filter(Boolean).join("&");
});

/** A name as the form takes it. */
const cleanName = (name) => name.replace(/\s+/gu, " ").trim().slice(0, 100);

/** What the question about a new place says about its surroundings, see placing.js. */
async function lookAround(place, kinds) {
  const isChecked = await loadAround(place);
  const found = kinds.map((kind) => [kind, sitesNear(kind, place, NEAR_METRES)]);
  const lists = found.map(([kind, sites]) => [kind, withoutOsm(sites)]).filter(([, sites]) => sites.length > 0);
  // They are in a set of their own, so the same place is no duplicate in the others.
  const hasOsm = found.some(([, sites]) => listed(sites).some(({ site }) => isOfOsm(site)));
  const metres = NEAR_METRES;
  const nothing = kinds.length > 1 ? t("No launch or landing place is known within {metres} m.", { metres }) : t("No landing place is known within {metres} m.", { metres });
  // Who comes from a place of OpenStreetMap knows of one, and is not told how close it is.
  const isFree = isChecked && lists.length === 0 && !hasOsm && !opened?.isAnew;
  return {
    content: [
      ...unfinishedHere({ place }, byId("placing-title")),
      ...(isChecked ? [] : [uncheckedNotice()]),
      ...(isFree ? [make("p", {}, nothing)] : lists.flatMap(([kind, sites]) => [make("p", {}, NEAR_QUESTIONS[kind]), make("ul", { className: "sites" }, ...siteList(sites))])),
      ...(hasOsm ? [make("p", {}, HIDDEN_OSM)] : []),
    ],
    said: [isChecked ? "" : UNCHECKED, isFree ? nothing : "", ...lists.map(([kind]) => NEAR_QUESTIONS[kind]), hasOsm ? HIDDEN_OSM : ""].filter(Boolean).join(" "),
    near: lists.map(([kind]) => kind),
    isChecked,
  };
}
const NEAR_QUESTIONS = { launch: t("These launches are close to it. Is it one of them?"), landing: t("These landing places are close to it. Is it one of them?") };
const HIDDEN_OSM = t("The places of OpenStreetMap are hidden while you add yours.");
const withoutOsm = (entries) => entries.filter(({ site }) => !isOfOsm(site));
/** Without the places of OpenStreetMap when they are switched off, unless the list is about one of them, `id`. */
const listed = (entries, id = "") => (isOsmOn() || isOfOsm({ id }) ? entries : withoutOsm(entries));

/** A free spot of the map: says where it is, and offers to add a place there. */
function showSpot(place) {
  const add = actionButton(t("Add a place here"), () => startPlacing({ at: place }));
  const box = make("div", { className: "spot" }, make("p", {}, positionText(place)), add);
  box.addEventListener("keydown", ({ key }) => {
    if (key !== "Escape") return;
    map.closePopup();
    map.getContainer().focus({ preventScroll: true });
  });
  L.popup({ closeButton: false, minWidth: 150 }).setLatLng([place.lat, place.lon]).setContent(box).openOn(map);
  return add;
}

/** A position that was typed: the map goes there, and a place that was open is left. */
function showPosition(place) {
  if (placing.isOn()) {
    map.setMiddle(L.latLng(place), Math.max(map.getZoom(), ADD_ZOOM));
    byId("placing-title").focus({ preventScroll: true });
    return;
  }
  if (opened) {
    openStep(null);
    showStart();
  }
  map.setMiddle(L.latLng(place), Math.max(map.getZoom(), PLACE_ZOOM));
  showSpot(place).focus({ preventScroll: true });
}

function removeMarker() {
  placeMarker?.remove();
  placeMarker = null;
}

/** Renewed whenever the page shows something else. */
let choice = {};
/** Tells whoever waits for a file whether the page still shows what it was asked for. */
function latest() {
  const own = choice;
  return () => choice === own;
}

function reset() {
  choice = {};
  keepDraft();
  current = null;
  placing.end();
  removeMarker();
  clearLists();
  showHint();
}

function dragMarker(latlng, className, title, onMove, sign = "") {
  const icon = L.divIcon({ className, iconSize: [28, 28], html: sign });
  const marker = L.marker(latlng, { draggable: true, icon, title, alt: title, zIndexOffset: 1000 }).addTo(map);
  marker.on("drag", () => {
    const { lat, lng } = marker.getLatLng().wrap();
    onMove({ lat, lon: lng });
  });
  marker.on("dragend", changed);
  return marker;
}

/** The ring around the place that the page is about, as in the form, where it can be moved; with its name if it has one. */
function markPlace({ lat, lon }, kind, name) {
  removeMarker();
  const icon = L.divIcon({ className: kind === "landing" ? "pin landing" : "pin", iconSize: [28, 28] });
  placeMarker = L.marker([lat, lon], { icon, interactive: false, keyboard: false, alt: name ?? "", zIndexOffset: 1000 }).addTo(map);
  if (name) L.popup({ closeButton: false, autoPan: false, offset: [0, -6], className: "name" }).setLatLng([lat, lon]).setContent(make("span", {}, name)).openOn(map);
  else map.closePopup();
}

/** What is special about a landing place; the data can have kinds that this page does not know. */
const LANDING_KINDS = { emergency: t("For emergencies"), top: t("Top landing, at or above a launch") };
/** What is known about a landing place beside its name, in a few words. */
const LANDING_LIMITS = { top: t("top landing"), emergency: t("for emergencies"), closed: t("closed"), restricted: t("restricted") };
function landingName(site) {
  if (site.isNew) return t("New landing place");
  const limits = [site.kind, site.status].filter((value) => value && value !== "open").map((value) => LANDING_LIMITS[value] ?? value);
  return limits.length > 0 ? `${nameOf(site)} (${limits.join(", ")})` : nameOf(site);
}
const SPORT_NAMES = { paragliding: t("Paragliding"), hanggliding: t("Hang gliding"), rigid: t("Rigid wings") };
const namesFrom = (names, values = []) => values.map((value) => names[value] ?? value).join(", ");
/** A level as its scale writes it, such as "IPPI 4". */
const levelName = ({ system, value, sport }) => `${system.toUpperCase()} ${value}${sport ? ` (${namesFrom(SPORT_NAMES, [sport])})` : ""}`;

const otherNameText = ({ name, lang }) => (isLanguageKnown(lang) ? `${name} (${languageName(lang)})` : name);

/** The word of the form for `official`; undefined when it is unknown. */
const officialOf = ({ official }) => Object.keys(OFFICIAL).find((word) => OFFICIAL[word] === official);
const STATUS_QUESTIONS = { launch: t("May anyone fly here?"), landing: t("May anyone land here?") };
const contactText = ({ role, name, phone, email, url, note }) => [ROLE_NAMES[role] ?? role, name, phone, email, url, note].filter(Boolean).join(", ");
/** A channel for people: "143.9875 MHz, club". */
const channelText = ({ channel, use }) => [channel, CHANNEL_USES[use] ?? use?.toLowerCase()].filter(Boolean).join(", ");
const CHANNEL_USES = { club: t("club"), air: t("pilots in the air"), rescue: t("rescue") };

/** What is known, as pairs of a name and a value; those without a value are left out. */
const factList = (rows) => {
  const known = rows.filter(([, value]) => value);
  return known.length > 0 ? make("dl", {}, ...known.flatMap(([name, value]) => [make("dt", {}, name), make("dd", {}, value)])) : "";
};

const heightText = (from, to) => {
  const metres = Math.round(to.elevation - from.elevation);
  if (Number.isNaN(metres)) return undefined;
  if (metres === 0) return t("same altitude");
  return metres < 0 ? t("{metres} m lower", { metres: -metres }) : t("{metres} m higher", { metres });
};

/** The landing places of a launch, or the launches of a landing place: `{ id, site, isMain }`; `site` is missing until it is loaded. */
const linkedSites = (site) =>
  kindOf(site) === "launch"
    ? (site.landings ?? []).map(({ id, main }) => ({ id, site: landingOf(id), isMain: main }))
    : launchesTo(site).map((launch) => ({ id: launch.id, site: launch }));

/** A button for each linked place, which opens it on the map. */
function linkedList(site, isLoaded) {
  const entries = linkedSites(site);
  if (entries.length === 0) return undefined;
  return make("ul", { className: "sites leads" }, ...entries.map(({ id, site: linked, isMain }) => {
    if (!linked) return make("li", {}, isLoaded ? t("{id} could not be loaded", { id }) : t("Loading …"));
    const facts = [distanceText(map.distance(site, linked)), heightText(site, linked)].filter(Boolean).join(" · ");
    const button = actionButton("", () => openSite(linked, { isCentred: true }));
    button.append(make("span", {}, landingName(linked), isMain ? make("strong", {}, ` ${t("(main)")}`) : ""), make("span", { className: "distance" }, facts));
    return make("li", {}, button);
  }));
}

/** All texts of some topics as they are written, each also in `shown` as `{ entry, element }`; a long one is folded, see `foldTexts`. */
const topicTexts = (topics, shown) =>
  topics.map(([topic, texts]) =>
    make("section", { className: topic === "warnings" ? "topic note warnings" : "topic" }, make("h3", {}, topicName(topic)), ...texts.map((entry) => {
      const element = publishedText(entry, languageName);
      shown.push({ topic, entry, element });
      return element;
    })));

/**
 * Puts the translations in the place of the texts when they arrive, as long as they are shown. Without them the originals stay.
 * `buttonFor` makes what stands below a translation, from its topic, its original and itself.
 */
function translateTexts(site, shown, { isLatest = latest(), buttonFor } = {}) {
  const { layer, area } = homes.get(site) ?? {};
  if (!area) return;
  let open = shown;
  loadTranslations(layer, area, shown.map(({ entry }) => entry), PAGE_LANGUAGE, (dictionaries) => {
    if (!isLatest()) return;
    open = open.filter(({ topic, entry, element }) => {
      const translation = translationOf(entry, dictionaries, PAGE_LANGUAGE);
      if (!translation) return true;
      const next = element.nextElementSibling;
      const button = next?.classList.contains("unfold") ? next : undefined;
      const box = translatedText(entry, translation, { languages: navigator.languages, languageName, button: buttonFor?.(topic, entry, translation) });
      element.replaceWith(box);
      foldTexts(box);
      // What the person has opened stays open.
      if (button?.getAttribute("aria-expanded") === "true") box.querySelector(".unfold")?.click();
      button?.remove();
      return false;
    });
  });
}

/** Gives each text that is longer than its fold a button that opens it. One behind its translation is opened by a tap already. */
function foldTexts(box) {
  for (const text of box.querySelectorAll(".topic .published:not(details *)")) {
    text.classList.add("folded");
    if (text.scrollHeight <= text.clientHeight + 2) {
      text.classList.remove("folded");
      continue;
    }
    const button = actionButton(t("Show all"), () => setFolded(!text.classList.contains("folded")), "unfold");
    const setFolded = (isFolded) => {
      text.classList.toggle("folded", isFolded);
      button.textContent = isFolded ? t("Show all") : t("Show less");
      button.setAttribute("aria-expanded", String(!isFolded));
      if (isFolded) text.scrollIntoView({ block: "nearest" });
    };
    button.setAttribute("aria-expanded", "false");
    // A link in the hidden part can get the focus.
    text.addEventListener("focusin", () => setFolded(false));
    text.after(button);
  }
}

/** Shows a launch or a landing place: first what forbids or warns, then the main facts, the texts, and all else. */
function showSite(site) {
  reset();
  if (isOfOsm(site)) rememberOsm(site);
  const kind = kindOf(site);
  const country = site.country && countryNames.of(site.country);
  const [warnings, others] = topicsOf(site.texts, PAGE_LANGUAGE);
  const shownTexts = [];
  const links = (site.links ?? []).filter(({ url }) => /^https?:\/\//u.test(url));
  const isLimited = Boolean(site.status) && site.status !== "open";
  // Who needs a permission reads first which one.
  const isUrgent = ([topic]) => isLimited && topic === "rules";
  const correct = (part) => startForm("correct", kind, { site }, part);
  const linked = make("div", { className: "linked" });
  const showLinked = (isLoaded) => {
    byId("place-title").textContent = nameOf(site);
    const list = linkedList(site, isLoaded);
    linked.replaceChildren(...(list ? [make("h3", {}, kind === "launch" ? t("Landing places") : t("Launches")), list] : []));
  };
  showLinked(false);
  byId("place-details").replaceChildren(
    make("p", { className: "kind" }, [
      { launch: t("Launch"), landing: t("Landing place") }[kind], country, site.elevation === undefined ? undefined : metresText(site.elevation),
    ].filter(Boolean).join(" · ")),
    ...unfinishedHere({ site }),
    isLimited ? make("p", { className: `status ${site.status}` }, STATUS_NAMES[site.status] ?? site.status) : "",
    isOfOsm(site)
      ? make("div", { className: "own" },
          actionButton({ launch: t("Add your own launch"), landing: t("Add your own landing place") }[kind], () => startPlacing({ isLanding: kind === "landing", from: site }), "primary"),
          make("p", { className: "hint" }, t("This entry of OpenStreetMap is kept apart from the other data. Do you know a place here yourself? Add it from what you know, not from this entry.")))
      : "",
    ...topicTexts([...warnings, ...others.filter(isUrgent)], shownTexts),
    kind === "launch" || hasWind(site.wind)
      ? make("section", { className: "wind" },
          make("div", {}, make("h3", {}, t("Wind")), kind === "launch" && !isOfOsm(site) ? actionButton(t("Edit wind"), () => correct("wind"), "link") : ""),
          windRose(site.wind) ?? make("p", {}, t("Not known")))
      : "",
    linked,
    factList([
      [t("Special"), namesFrom(LANDING_KINDS, site.kind && [site.kind])],
      [t("Height difference"), site.heightDifference && metresText(site.heightDifference)],
      [t("Sports"), namesFrom(SPORT_NAMES, site.sports)],
      [t("Not for"), namesFrom(SPORT_NAMES, site.notFor)],
      [t("Level"), site.level?.map(levelName).join("; ")],
      [t("How to launch"), namesFrom(METHOD_NAMES, site.launchBy)],
      [STATUS_QUESTIONS[kind], site.status === "open" && STATUS_NAMES.open],
      [t("Whom to ask"), site.contacts && make("ul", { className: "contacts" }, ...site.contacts.map((contact) => make("li", { dir: "auto" }, ...linkedText(contactText(contact)))))],
    ]),
    ...topicTexts(others.filter((topic) => !isUrgent(topic)), shownTexts),
    make("h3", {}, t("More about the place")),
    factList([
      [t("Other names"), site.otherNames?.map(otherNameText).join("; ")],
      [t("How to get there"), namesFrom(ACCESS_NAMES, site.accessBy)],
      [t("Walk from parking"), site.walkMinutes && t("{minutes} min", { minutes: site.walkMinutes })],
      [t("Surface"), namesFrom(SURFACE_NAMES, site.surface)],
      [t("What is there"), namesFrom(AMENITY_NAMES, site.amenities)],
      [t("Radio"), site.radio?.map(channelText).join("; ")],
      [t("Official place"), { yes: t("Yes"), no: t("No") }[officialOf(site)]],
      [t("Position"), positionText(site)],
      [t("Id"), site.id],
    ]),
    links.length > 0
      ? make("p", {}, ...parts("Source: {links}", { links: links.flatMap(({ source, url }, index) => [index > 0 ? ", " : "", make("a", { href: url, target: "_blank", rel: "noopener" }, source)]) }))
      : "",
  );
  byId("place-share").hidden = false;
  byId("place-shared").textContent = "";
  byId("place-actions").replaceChildren(
    actionButton(t("It is gone"), () => startForm("gone", kind, { site }), "quiet"),
    actionButton(isOfOsm(site) ? t("Correct the OpenStreetMap entry") : t("Correct"), () => correct(), "main"),
  );
  markPlace(site, kind, nameOf(site));
  show("place", byId("place-title"));
  // The small map of a phone keeps the place in view, with its name above it.
  if (!map.getBounds().pad(-0.15).contains([site.lat, site.lon])) map.panTo([site.lat, site.lon], { animate: false });
  foldTexts(byId("place-details"));
  // What forbids or warns gets the whole screen.
  if (isLimited || warnings.length > 0) setExpanded(true);
  translateTexts(site, shownTexts, { buttonFor(topic, entry, { lang }) {
    const button = actionButton(t("Correct the translation"), () => startForm("translate", kind, { site, text: entry.id, into: lang }), "link");
    button.setAttribute("aria-label", `${button.textContent}: ${topicName(topic)}`);
    return button;
  } });
  // The other end of a link can lie in a tile that the map has not needed yet.
  const isLatest = latest();
  if (kind === "landing" || !linkedSites(site).every(({ site: it }) => it)) loadAround(site, site.id).then(() => isLatest() && showLinked(true));
}

function actionButton(text, onClick, className = "") {
  const button = make("button", { type: "button", className }, text);
  button.addEventListener("click", onClick);
  return button;
}

/** The handle of an open place on a phone: scrolls the map away, or back. */
function setExpanded(isExpanded) {
  if (isSmall) scrollTo({ top: isExpanded ? byId("place").getBoundingClientRect().top + scrollY : 0 });
}
byId("place-more").addEventListener("click", ({ currentTarget }) => setExpanded(currentTarget.getAttribute("aria-expanded") !== "true"));
new IntersectionObserver(([{ intersectionRatio }]) => byId("place-more").setAttribute("aria-expanded", String(intersectionRatio < 0.5)), { threshold: 0.5 })
  .observe(byId("map-box"));

/** Not all files could be loaded, so nothing is said about how many are close. */
const UNCHECKED = t("What is close to it could not be checked. Reload the page to try again.");
const uncheckedNotice = () => make("p", { className: "problem" }, UNCHECKED);

/**
 * Loads what is around a place, wide enough for the landing places of a launch: at least 27 km to each side. The places of
 * OpenStreetMap come along when they are switched on, or when it is for one of them, `id`.
 */
function loadAround({ lat, lon }, id = "") {
  const width = Math.min(180, 0.25 / Math.cos((lat * Math.PI) / 180));
  return loadArea({ south: lat - 0.25, north: lat + 0.25, west: lon - width, east: lon + width }, isOsmOn() || isOfOsm({ id }));
}

const isTouch = ({ pointerType }) => (pointerType ? pointerType === "touch" : matchMedia("(pointer: coarse)").matches);
map.on("click", ({ latlng, originalEvent }) => {
  const { lat, lng: lon } = latlng.wrap();
  // An open form has data in it: a tap beside the marker does not throw it away.
  if (current) {
    tapMap(latlng);
    return;
  }
  if (placing.isOn()) placing.tap(latlng, originalEvent);
  else if (map.getZoom() < MIN_ZOOMS.launches) map.setView(latlng, map.getZoom() + 3);
  // A finger that has missed a launch does not want to add one: there a long press is for a spot.
  else if (!isTouch(originalEvent)) showSpot({ lat, lon });
});
map.on("contextmenu", ({ latlng }) => {
  if (current || placing.isOn() || map.getZoom() < MIN_ZOOMS.launches) return;
  const { lat, lng: lon } = latlng.wrap();
  showSpot({ lat, lon });
});
map.on("moveend", () => {
  updateMap();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveStep, SAVE_DELAY_MS);
});
/** The markers take their colours from the styles, which change with the system and with the button (theme.js). */
function paintMarkers() {
  for (const layer of layers) layer.markers.eachLayer((marker) => marker.setStyle(markerStyle(layer)));
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintMarkers);
addEventListener("theme", paintMarkers);

// --- The search ---

/** Loads something once; what has failed is loaded again the next time. */
function once(loadIt) {
  let result;
  return () => {
    result ??= loadIt().catch((error) => {
      result = undefined;
      throw error;
    });
    return result;
  };
}
/** The address of a file for the search; without the list of files there is nothing to search in. */
async function searchFile(kind, name) {
  await catalog;
  if (!searchFiles) throw new Error("The list of the files is missing");
  return readText(searchFiles[kind][name]);
}
/** The names of the launches or landing places, and the places that hold the records; loaded when somebody needs them. */
const placeNames = {
  launch: once(async () => readNames(...(await Promise.all([searchFile("launches", "names"), searchFile("launches", "otherNames")])))),
  landing: once(async () => readNames(await searchFile("landings", "names"))),
};
const placeIds = {
  launch: once(async () => readIds(await searchFile("launches", "ids"))),
  landing: once(async () => readIds(await searchFile("landings", "ids"))),
};
const shortPosition = ({ lat, lon }) => `${lat.toFixed(2)}, ${lon.toFixed(2)}`;

/** The launches for a text as options of the list: by their name, or by the id of one of their records. */
async function searchOptions(text) {
  const names = await placeNames.launch();
  const optionOf = (launch, more = []) => ({
    name: launch.name,
    detail: [launch.otherName, launch.country && countryNames.of(launch.country), ...more].filter(Boolean).join(" · "),
    open: () => openById(launch.id, launch),
  });
  const id = readId(text.trim());
  if (id) {
    const launch = names.get(id) ?? names.get((await placeIds.launch()).get(id));
    return launch ? [optionOf(launch)] : [];
  }
  // On a map of the whole world its middle says nothing about where the person looks.
  const middle = map.getZoom() >= MIN_ZOOMS.launches ? map.getCenter().wrap() : undefined;
  const found = searchNames(names, text, { distanceTo: middle && ((launch) => map.distance(middle, launch)) });
  const distance = ({ distance: metres }) => (middle ? [distanceText(metres)] : []);
  const details = tellApart(found, [
    distance,
    (launch) => [...distance(launch), shortPosition(launch)],
    (launch) => [...distance(launch), positionText(launch)],
    (launch) => [...distance(launch), positionText(launch), launch.id],
  ]);
  return found.map((launch) => optionOf(launch, details.get(launch.id)));
}

finder(
  { form: byId("go"), input: byId("go-position"), list: byId("go-list"), said: byId("go-said"), problem: byId("go-problem") },
  {
    search: searchOptions,
    optionOfPosition: (place) => ({ name: positionText(place), detail: t("Show this position"), open: () => showPosition(place) }),
    optionToAdd: (name, isAmongOthers) => ({
      name: t("Add “{name}”", { name: cleanName(name) }),
      detail: isAmongOthers ? t("None of these? Add it as a new place.") : t("Not on the map yet? Add it as a new place."),
      className: "add",
      open: () => startPlacing({ name }),
    }),
  },
);

// --- The address and the way back ---

const SAVE_DELAY_MS = 300;
let saveTimer;
/**
 * What the page shows: `{ id, lat, lon }` of a published place, which the address names too, or null at the start. For a new place
 * `{ name, isLanding, isAnew, hasSignIn }`: it is in the middle of the map, and only when its form is open it has its own `lat, lon`.
 */
let opened = null;
/**
 * What the person has pressed and has to sign in for first, as `readPressed` in steps.js gives it, until its form or the ring is
 * open. `hasSignIn`: the sign-in was shown, so it is one of the steps up to the end.
 */
let asked = null;
/** Whether the page to sign in was left before account.js was there: then nothing opens it again by itself. */
let isAskLeft = false;
/** Whether the current entry of the history is that of a form; it is one more than that of its place. */
let isFormStep = false;
/** The number of the current entry in the history of this page. */
let step = Number.isInteger(history.state?.step) ? history.state.step : 0;
/** The address has the code of an e-mail, or what says for which address it was, until account.js is done with it, and stays as it is so long. */
function isEmailLink() {
  const query = new URLSearchParams(location.search);
  return query.has("oobCode") || readCheck(query) !== "";
}
/** Takes away what a link has said, not the choice of the language. */
function cleanAddress() {
  const url = new URL(location.href);
  for (const name of ["mode", "oobCode", "apiKey", "lang", "continueUrl", ...LINK_NAMES]) url.searchParams.delete(name);
  history.replaceState(history.state, "", url);
}
const stepOf = ({ id, lat, lon }) => ({ id, lat, lon });

function currentView() {
  const { lat, lng: lon } = map.getCenter().wrap();
  return { zoom: map.getZoom(), lat, lon };
}

/** What the page shows, as the arguments for the history. */
function currentStep() {
  const view = currentView();
  const { action, kind, key, part, isFirst, depth, hasSignIn, ring, question, text, into } = current ?? {};
  return [{ step, opened, isFormStep, ask: asked ?? undefined, form: current ? { action, kind, key, part, isFirst, depth, hasSignIn, ring, question, text, into } : undefined, view }, "", isEmailLink() ? undefined : addressOf({ ...view, id: opened?.id })];
}

/** Writes what the page shows into the current entry of the history. */
function saveStep() {
  clearTimeout(saveTimer);
  history.replaceState(...currentStep());
}

/** The person opens a place or a form: one entry more, so Back closes it. What they had to sign in for takes the entry of the sign-in. */
function openStep(next, { isForm = false, ask = null } = {}) {
  saveStep();
  const isSameEntry = isForm ? isFormStep : Boolean(asked) || (!isFormStep && opened && next && opened.id === next.id);
  opened = next;
  asked = ask;
  isFormStep = isForm;
  if (isSameEntry) {
    saveStep();
    return;
  }
  step += 1;
  history.pushState(...currentStep());
}

// Chromium loses the state of an entry that is written while the page is loaded again.
addEventListener("beforeunload", () => clearTimeout(saveTimer));

function openSite(site, { isCentred = false } = {}) {
  openStep(stepOf(site));
  if (isCentred) map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
  showSite(site);
}

/** The current entry becomes that of the start. */
function goToStart() {
  if (asked && !account) isAskLeft = true;
  opened = null;
  asked = null;
  isFormStep = false;
  saveStep();
  showStart();
}

/** Closes the place or the whole form, as Back of the browser does; without an entry before it a form leads to its place, all else to the start. */
function leave() {
  const entries = (current?.depth ?? 0) + 1;
  reset();
  if (step >= entries) history.go(-entries);
  else if (isFormStep && opened?.id) showOwnPlace();
  else goToStart();
}
/** The entry of a form or of the sign-in becomes that of its place. */
function showOwnPlace() {
  if (asked && !account) isAskLeft = true;
  asked = null;
  isFormStep = false;
  return showById(opened.id, { keepsView: true });
}
byId("place-back").addEventListener("click", leave);

/** The person would leave the form and lose something that the browser does not keep. */
const sayStillOpen = () => notify(byId("cancel").getClientRects().length > 0 && !form.inert ? t("Your form is still open. “Cancel” closes it.") : t("Your form is still open."));

let noticeTimer;
function notify(text) {
  byId("notice").textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => byId("notice").replaceChildren(), 10_000);
}

const loadedSite = (id) => {
  for (const { sites } of layers) {
    const site = sites.get(id) ?? [...sites.values()].find(({ members }) => members?.includes(id));
    if (site) return site;
  }
  return undefined;
};

/**
 * Looks for the place that has an id or holds the record of it: close to `at`, then where the lists of the names say.
 * Returns `{ site, isChecked }`.
 */
async function findSite(id, at) {
  let isChecked = await loadAround(at, id);
  if (loadedSite(id)) return { site: loadedSite(id), isChecked };
  const kind = kindOf({ id });
  try {
    const own = (await placeIds[kind]()).get(id) ?? id;
    // Most landing places have no name. That of ParaglidingEarth has the number of its launch.
    const place = (await placeNames[kind]()).get(own) ?? (kind === "landing" ? (await placeNames.launch()).get(own.replace(":landing-", ":")) : undefined);
    if (place) isChecked = await loadAround(place);
    return { site: loadedSite(own) ?? loadedSite(id), isChecked };
  } catch {
    return { site: undefined, isChecked: false };
  }
}

function openById(id, { lat, lon }) {
  openStep({ id, lat, lon });
  // The entry has the view of the place also when the place is never loaded.
  map.setView([lat, lon], Math.max(map.getZoom(), PLACE_ZOOM), { animate: false });
  saveStep();
  return showById(id);
}

function showLoading() {
  reset();
  map.closePopup();
  byId("place-title").textContent = t("Loading the place …");
  byId("place-share").hidden = true;
  byId("place-shared").textContent = "";
  byId("place-details").replaceChildren();
  byId("place-actions").replaceChildren();
  show("place", byId("place-title"));
}

/**
 * Shows a place of which only the id and, in `opened`, about where it is are known. The map goes to it if it is not on the
 * map, but not with `keepsView`.
 */
async function showById(id, { keepsView = false } = {}) {
  showLoading();
  const isLatest = latest();
  const { site, isChecked } = await findSite(id, opened);
  if (!isLatest()) return;
  if (!site && isChecked) {
    goToStart();
    const gone = { launch: t("This launch is not in the data any more."), landing: t("This landing place is not in the data any more.") }[kindOf({ id })];
    notify(`${gone} ${t("The map shows where the link leads.")}`);
    return;
  }
  if (!site) {
    // The address keeps the id, so loading the page again is another try.
    byId("place-title").textContent = t("The place could not be loaded");
    byId("place-details").replaceChildren(make("p", { className: "problem" }, t("Reload the page to try again.")));
    return;
  }
  opened = stepOf(site);
  if (!keepsView && (map.getZoom() < MIN_ZOOMS.launches || !map.getBounds().contains([site.lat, site.lon]))) {
    map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
  }
  saveStep();
  showSite(site);
}

/** Shows what the current entry of the history names, and writes nothing into it. A form comes back with its draft, else as its place. */
function restoreStep() {
  const { state } = history;
  const { view, id = state?.opened?.id } = readAddress(location.hash);
  const known = state?.view ? { zoom: state.view.zoom, centre: [state.view.lat, state.view.lon] } : view;
  if (known) map.setMiddle(L.latLng(known.centre), known.zoom);
  clearTimeout(saveTimer);
  const { lat, lon } = currentView();
  opened = state?.opened ?? (id ? { id, lat, lon } : null);
  isFormStep = Boolean(state?.isFormStep);
  asked = state?.ask ?? null;
  const draft = isFormStep && state.form && draftFor({ ...state.form, ...(id ? { site: { id } } : { place: opened }) });
  if (draft) restoreForm(draft, state.form, () => showById(id, { keepsView: true }));
  else if (asked) askAgain(asked);
  else if (isFormStep && id && state.form?.action === "translate") {
    // Nothing was typed yet.
    const { kind, text, into } = state.form;
    restoreForm({ action: "translate", kind, site: id, place: opened, text, into }, { ...state.form, part: TRANSLATION, isFirst: true }, () => {
      showById(id, { keepsView: true });
      notify(NO_TRANSLATION);
    });
  } else if (id) showById(id, { keepsView: Boolean(state?.view) });
  else if (opened) {
    const { lat: ownLat, lon: ownLon, name = "", isLanding = false, isAnew = false, hasSignIn = false } = opened;
    opened = { name, isLanding, isAnew, hasSignIn };
    showPlacing(ownLat === undefined ? undefined : { lat: ownLat, lon: ownLon });
  } else showStart();
}

/** A form that was open comes back as it was left. */
async function restoreForm(draft, form, orElse) {
  showLoading();
  if ((await continueDraft(draft, form)) === false) orElse();
}

/** What is to be done when the history has gone back to the first entry of a form that is finished. */
let afterBack = null;
/** Goes back to the first entry of a form with `depth` entries before this one, and does `then` there: Back does not lead through what is done. */
function endEntries(depth, then) {
  if (depth === 0) then();
  else {
    afterBack = then;
    history.go(-depth);
  }
}

addEventListener("popstate", ({ state }) => {
  clearTimeout(saveTimer);
  // An address that a person has typed or pasted has no number yet.
  const isTyped = !Number.isInteger(state?.step);
  if (!isTyped && state.step === step) return;
  if (afterBack) {
    step = state.step;
    const then = afterBack;
    afterBack = null;
    then();
    return;
  }
  const isWithinForm = Boolean(current) && state?.form?.key === current.key;
  if (form.inert || (!isWithinForm && isLostByLeaving())) {
    sayStillOpen();
    history.go(isTyped ? -1 : step - state.step);
    return;
  }
  step = isTyped ? step + 1 : state.step;
  if (isWithinForm) {
    const { part } = current;
    leavePart();
    Object.assign(current, { part: partToRestore(state.form.part), isFirst: state.form.isFirst, depth: state.form.depth, ring: state.form.ring, question: state.form.question });
    showPart(part);
    return;
  }
  if (isTyped) history.replaceState({ step }, "");
  if (asked && !account) isAskLeft = true;
  restoreStep();
});

/** The address of the open place, with the place in the middle of the map. Without the language of this page: the link opens in the one of the reader. */
const linkOfPlace = () => new URL(addressOf({ ...opened, zoom: Math.max(map.getZoom(), PLACE_ZOOM) }), new URL("contribute/", ROOT)).href;
// On a phone the link goes to another app at once.
const canShare = isSmall && matchMedia("(pointer: coarse)").matches && typeof navigator.share === "function";
if (canShare) byId("place-share").querySelector("span").textContent = t("Share");
byId("place-share").title = byId("place-share").textContent;
byId("place-share").addEventListener("click", async () => {
  byId("place-shared").textContent = "";
  if (!canShare) await copy(linkOfPlace(), byId("place-shared"));
  // The person can close the choice of the app: that is no error.
  else await navigator.share({ title: byId("place-title").textContent, url: linkOfPlace() }).catch(() => {});
});

// --- The wind ---

const wind = windControl(
  { marks: byId("wind-marks"), rose: byId("rose"), lines: byId("rose-text"), rest: byId("wind-rest"), clear: byId("wind-clear"), said: byId("wind-said") },
  () => changed(),
);
const hasWind = (marks) => WIND_STATES.some((state) => marks?.[state]?.length > 0);

// --- The parking and landing places in the form ---

/** Where the launch or landing place of the form is now; while the position cannot be read, where its marker is. */
const formPlace = () => {
  const { lat, lng: lon } = placeMarker.getLatLng();
  return readPosition(control("position").value) ?? { lat, lon };
};

// --- The country in the form ---

/** The files of the borders by their names, while they are loaded too; undefined stands for open sea. */
const borderParts = new Map();
async function loadBorders(name) {
  const response = await fetch(new URL(`borders/${name}`, import.meta.url));
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** The number of the last question: an answer to an earlier one comes too late. */
let countryAsked = 0;
/**
 * Asks the map for the country again when the place has moved. Nothing waits for the answer: without it the form is sent as it is,
 * and the check of the contribution (src/contribution.mjs) sets the country.
 */
async function updateCountry() {
  const about = current;
  if (!about || !hasPlaceFields(about)) return;
  const place = formPlace();
  const name = partOf(place);
  countryAsked += 1;
  const asked = countryAsked;
  showCountry();
  try {
    if (!borderParts.has(name)) borderParts.set(name, loadBorders(name));
    const onMap = countryAt(place, await borderParts.get(name));
    // The answer for an earlier place comes too late.
    if (current !== about || asked !== countryAsked) return;
    about.border = { at: positionText(place), onMap };
  } catch {
    // The next place tries it again.
    borderParts.delete(name);
    return;
  }
  showCountry();
  if (about.part === "country" && !countryField()) showPart();
  else showRows();
}

/**
 * The field for the country, as `{ options, value, isSuggested }`; undefined where a place gets the country of the map without a
 * question. While the map has not answered, only what the person has chosen counts. `isSuggested`: the place has no country, and
 * nobody has said yet that it is this one.
 */
function countryField() {
  const { action, site, border, chosenCountry } = current;
  if (action === "gone") return undefined;
  const at = positionText(formPlace());
  const { country, choices } = border?.at === at ? border.onMap : { choices: chosenCountry && [chosenCountry] };
  if (!choices) return undefined;
  // A place of our own that moves gets its country anew, that of a source keeps it.
  const isKept = site?.country && !(site.id.startsWith("own:") && at !== positionText(site));
  const options = [...new Set(isKept ? [...choices, site.country] : choices)];
  const value = [chosenCountry, site?.country, country].find((code) => options.includes(code));
  return { options, value, isSuggested: action === "correct" && !site.country && value !== chosenCountry };
}

function showCountry() {
  const { options, value } = countryField() ?? { options: [] };
  const names = options.map((code) => [code, countryNames.of(code)]).sort(([, a], [, b]) => a.localeCompare(b, LANGUAGE));
  control("country").replaceChildren(...names.map(([code, text]) => make("option", { value: code }, text)));
  if (value) control("country").value = value;
}

/** The person says that it is this country. That of the published place is no change. */
function chooseCountry() {
  const { value } = control("country");
  current.chosenCountry = value === current.site?.country ? undefined : value;
}

function setPick(next) {
  pick = next;
  showHint();
}

function tapMap(latlng, site) {
  const { lat, lng: lon } = latlng.wrap();
  pick?.onTap({ lat, lon }, site);
}

/** Goes to what a tap on the map has changed. */
function goBackTo(element) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: isSmall ? "center" : "nearest" });
}

/** The rows of the parking places: `{ item, marker }`, a published one also with `place`, a new one with `input`. */
let parkings = [];
/**
 * The landing places of the launch: the ids of published ones, and the positions of new ones, as they are sent. An id stays also when
 * its landing place could not be loaded.
 */
let landingIds = [];
const isPoint = (entry) => !isLandingId(entry);
const landingMarks = L.layerGroup().addTo(map);
const NEAR_STEP = 5;
/** The map first shows so much around the launch, and the landing places there: farther out nobody could tap the spot of a new one. */
const CLOSE_METRES = 5000;
const AROUND_METRES = 1500;
/** How many landing places there are to choose from; 0 while the choice is closed. */
let nearCount = 0;

function clearLists() {
  for (const { marker, item } of parkings) {
    marker?.remove();
    item.remove();
  }
  parkings = [];
  landingIds = [];
  nearCount = 0;
  pick = null;
  landingMarks.clearLayers();
}

/** The position in a field in the plain way in which it is sent; a text without one stays. */
const plainPosition = (text) => {
  const place = readTypedPosition(text);
  return place ? positionText(place) : text;
};

/** What is in the row of a new parking place, as it is checked; only a position is sent. */
const parkingText = ({ input }) => cleanValues({ "place-parking": input.value })["place-parking"] ?? "";

/** Puts the marker of a new parking place where its row says. */
function showParking(row) {
  const place = readPosition(parkingText(row));
  if (!place) {
    row.marker?.remove();
    row.marker = null;
  } else if (row.marker) row.marker.setLatLng([place.lat, place.lon]);
  else {
    row.marker = dragMarker([place.lat, place.lon], "sign", t("Parking place"), (moved) => {
      row.input.value = positionText(moved);
    }, "P");
  }
}

/** Adds a row with `content` and a button that takes it away; `label` says so in full. */
function addParkingRow(row, content, label) {
  const removal = actionButton(t("Remove"), () => {
    row.marker?.remove();
    row.item.remove();
    parkings = parkings.filter((it) => it !== row);
    if (pick?.row === row) setPick(null);
    changed();
    byId("parking-add").focus();
  });
  removal.setAttribute("aria-label", label);
  row.item = make("li", {}, make("div", { className: "row" }, content, removal));
  parkings.push(row);
  byId("parking-list").append(row.item);
  return removal;
}

/** A published parking place can only be removed; another position is a new one. */
function showPublishedParking(place) {
  const icon = L.divIcon({ className: "sign", iconSize: [28, 28], html: "P" });
  const marker = L.marker([place.lat, place.lon], { icon, interactive: false, keyboard: false, alt: t("Parking place") }).addTo(map);
  const text = positionText(place);
  addParkingRow({ place, marker }, make("span", {}, text), t("Remove the parking place {position}", { position: text }));
}

/** Adds a row for a new parking place. */
function newParkingRow(text = "") {
  const input = make("input", { autocomplete: "off", maxLength: 500, placeholder: "47.12345, 11.12345" });
  input.setAttribute("aria-label", t("Position of the parking place"));
  input.value = text;
  const row = { input, marker: null };
  input.addEventListener("change", () => {
    input.value = plainPosition(input.value);
    showParking(row);
    if (row.marker && pick?.row === row) pick.stop();
  });
  const removal = addParkingRow(row, input, t("Remove this parking place"));
  showParking(row);
  return { row, removal };
}

function addParking() {
  const { row, removal } = newParkingRow();
  const { input } = row;
  const hint = make("p", { className: "hint" }, t("Tap it on the map, or type its position."));
  row.item.append(hint);
  const endPick = () => {
    hint.remove();
    setPick(null);
  };
  pick?.stop?.();
  closeChoice();
  setPick({
    row,
    hint: t("Tap the parking place"),
    stop: endPick,
    onTap(tapped) {
      input.value = positionText(tapped);
      endPick();
      showParking(row);
      changed();
      goBackTo(removal);
    },
  });
  // On a phone the keys would cover the map, where most people tap it.
  (isSmall ? removal : input).focus({ preventScroll: true });
}
byId("parking-add").addEventListener("click", addParking);

/** A launch of OpenStreetMap can name only landing places from there, and the others only the others: the sets are apart. */
const isInSetOfLaunch = (site) => isOfOsm(site) === Boolean(current.site && isOfOsm(current.site));
/** The landing place of an entry of `landingIds`; undefined while a published one is not loaded. */
const landingOf = (entry) => (isPoint(entry) ? { id: entry, ...readPosition(entry), isNew: true } : layers.map(({ sites }) => sites.get(entry)).find(Boolean));
/** A launch of OpenStreetMap gets no new landing places: they are in another set. */
const canHavePoints = () => !(current.site && isOfOsm(current.site));
const distanceToForm = (site) => map.distance(formPlace(), site);

function closeChoice() {
  if (nearCount === 0) return;
  nearCount = 0;
  setPick(null);
  showLandings();
}

async function chooseLanding({ id }) {
  landingIds = [...landingIds, id];
  nearCount = 0;
  setPick(null);
  await changed();
  goBackTo(byId("landing-list").lastElementChild.querySelector("button"));
}

function openChoice() {
  pick?.stop?.();
  nearCount = NEAR_STEP;
  setPick({
    hint: canHavePoints() ? t("Tap the landing place, or the spot where it is") : t("Tap the landing place"),
    onTap(place, site) {
      if (!site && canHavePoints()) openRing({ ...place, isLocked: isOnOsm(place) });
      if (!site || kindOf(site) !== "landing" || landingIds.includes(site.id)) return;
      if (!isInSetOfLaunch(site)) byId("map-hint").textContent = t("This one cannot be chosen here: the data of OpenStreetMap is kept apart");
      else if (distanceToForm(site) > MAX_LANDING_METRES) byId("map-hint").textContent = problemText(FAR_LANDING_PROBLEM);
      else chooseLanding(site);
    },
  });
  showLandings({ reach: CLOSE_METRES });
}
byId("landing-choose").addEventListener("click", () => (nearCount > 0 ? closeChoice() : openChoice()));
byId("landing-more").addEventListener("click", async () => {
  const before = nearCount;
  nearCount += NEAR_STEP;
  await showLandings({ reach: MAX_LANDING_METRES });
  byId("landing-near").children[before]?.querySelector("button").focus();
});

/** The ring for a new landing place, or to move the one of `entry`; from the launch it is locked, so nobody sends that by mistake. */
function openRing(ring) {
  if (current.part !== RING) openPart(RING, false, ring);
}
byId("landing-point").addEventListener("click", () => openRing({ ...formPlace(), isLocked: true }));

/** The published landing place that is where a new one would be: the check would take it too, see src/contribution.mjs. */
const landingAt = (place) => withoutOsm(sitesNear("landing", place, SAME_LANDING_METRES))[0]?.site;

/** What the ring says about the landing places close to it. */
async function lookAroundPoint(place) {
  const isChecked = await loadAround(place);
  const found = sitesNear("landing", place, NEAR_METRES);
  const near = withoutOsm(found);
  const hasOsm = near.length < listed(found).length;
  const problem = distanceToForm(place) > MAX_LANDING_METRES ? problemText(FAR_LANDING_PROBLEM) : "";
  const text = near.length > 0 ? NEAR_QUESTIONS.landing : isChecked && !hasOsm ? t("No landing place is known within {metres} m.", { metres: NEAR_METRES }) : "";
  return {
    content: [
      ...(problem ? [make("p", { className: "problem" }, problem)] : []),
      ...(isChecked ? [] : [uncheckedNotice()]),
      ...(text ? [make("p", {}, text)] : []),
      ...(near.length > 0 ? [make("ul", { className: "sites" }, ...siteList(near, ({ id }) => endRing(id)))] : []),
      ...(hasOsm ? [make("p", {}, HIDDEN_OSM)] : []),
    ],
    said: [problem, isChecked ? "" : UNCHECKED, text, hasOsm ? HIDDEN_OSM : ""].filter(Boolean).join(" "),
    near: near.length > 0 ? ["landing"] : [],
    isSame: Boolean(landingAt(place)),
    isChecked,
  };
}

/** The person has said that the landing place is below the ring. */
function setPoint(place) {
  const twin = landingIds.find((entry) => isPoint(entry) && entry !== current.ring.entry && map.distance(landingOf(entry), place) <= SAME_LANDING_METRES);
  endRing(landingAt(place)?.id ?? twin ?? positionText(place));
}

/** The ring gives its place to the list: a new entry, or the one that was moved. One that is there already is not added again. */
function endRing(next) {
  // The history goes back a little later, and the button could be pressed twice.
  if (!placing.isOn()) return;
  if (distanceToForm(landingOf(next)) > MAX_LANDING_METRES) {
    notify(problemText(FAR_LANDING_PROBLEM));
    return;
  }
  placing.end();
  const { entry } = current.ring;
  const others = landingIds.filter((it) => it !== entry);
  if (others.includes(next)) {
    landingIds = others;
    notify(t("This landing place is in the list already."));
  } else if (!entry) landingIds = [...others, next];
  // After Forward of the browser the entry can have been moved or removed already: then there is nothing to move.
  else landingIds = landingIds.map((it) => (it === entry ? next : it));
  changed();
  history.back();
}

function noLandingText(isChosen) {
  const kilometres = MAX_LANDING_METRES / 1000;
  return isChosen
    ? t("No other published landing place is within {kilometres} km.", { kilometres })
    : t("No published landing place is within {kilometres} km.", { kilometres });
}

/**
 * Shows the chosen landing places, and while the choice is open the nearest others, in the list and on the map. With `reach` the map
 * goes to them, to the others only up to so many metres from the launch.
 */
async function showLandings({ reach } = {}) {
  const about = current;
  if (about?.kind !== "launch" || !hasPlaceFields(about)) return;
  const isOpen = nearCount > 0;
  byId("landing-choice").hidden = !isOpen;
  byId("landing-choose").setAttribute("aria-expanded", String(isOpen));
  if (isOpen && byId("landing-near").children.length === 0) byId("landing-state").textContent = t("Looking for landing places …");
  byId("landing-new").hidden = !canHavePoints();
  showOsm();
  const isChecked = !isOpen && landingIds.every(landingOf) ? true : await loadAround(formPlace(), current.site?.id);
  if (current !== about) return;

  const place = formPlace();
  byId("landing-choose").textContent = nearCount > 0 ? t("Close the list") : landingIds.length > 0 ? t("Add another landing place") : t("Choose a landing place");
  // Without a landing place there is nothing else to see here; only what could not be loaded asks to open the list again.
  byId("landing-choose").hidden = isOpen && landingIds.length === 0 && isChecked;
  landingMarks.clearLayers();
  const lineColor = cssColor("--landing");
  byId("landing-list").replaceChildren(...landingIds.map((id) => {
    const site = landingOf(id);
    const name = site ? landingName(site) : id;
    // What is being moved is below the ring.
    if (site && !(about.part === RING && about.ring.entry === id)) {
      L.polyline([[place.lat, place.lon], [site.lat, site.lon]], { color: lineColor, weight: 3, interactive: false }).addTo(landingMarks);
      const icon = L.divIcon({ className: "pin landing", iconSize: [28, 28] });
      L.marker([site.lat, site.lon], { icon, interactive: false, keyboard: false, alt: name }).addTo(landingMarks);
    }
    const removal = actionButton(t("Remove"), () => {
      landingIds = landingIds.filter((it) => it !== id);
      if (landingIds.length === 0) openChoice();
      changed();
      byId(landingIds.length === 0 ? "task-title" : "landing-choose").focus({ preventScroll: true });
    });
    // Several new ones have the same name.
    const fullName = site?.isNew ? `${name}, ${id}` : name;
    removal.setAttribute("aria-label", t("Remove {name}", { name: fullName }));
    const move = site?.isNew && actionButton(t("Move"), () => openRing({ lat: site.lat, lon: site.lon, entry: id }));
    if (move) move.setAttribute("aria-label", t("Move {name}", { name: fullName }));
    const distance = site && make("span", { className: "distance" }, `, ${distanceText(distanceToForm(site))}`);
    const isMain = about.site?.landings?.some((entry) => entry.id === id && entry.main);
    return make("li", {}, make("div", { className: "row" }, make("span", {}, name, isMain ? ` ${t("(main)")}` : "", distance ?? ""), move || "", removal));
  }));

  const near = nearCount > 0 ? sitesNear("landing", place, MAX_LANDING_METRES).filter(({ site }) => isInSetOfLaunch(site) && !landingIds.includes(site.id)) : [];
  const shown = near.slice(0, nearCount);
  byId("landing-near").replaceChildren(...shown.map(({ site, distance }, index) => {
    const number = String(index + 1);
    const icon = L.divIcon({ className: "sign number", iconSize: [26, 26], html: number });
    L.marker([site.lat, site.lon], { icon, title: landingName(site), alt: `${number}: ${landingName(site)}`, zIndexOffset: 500 }).on("click", () => chooseLanding(site)).addTo(landingMarks);
    const button = actionButton("", () => chooseLanding(site));
    button.append(
      make("span", { className: "number" }, number),
      make("span", { className: "name" }, landingName(site)),
      make("span", { className: "distance" }, distanceText(distance)),
    );
    return make("li", {}, button);
  }));
  byId("landing-more").hidden = near.length <= nearCount;
  byId("landing-state").textContent = [
    near.length > 0 ? "" : noLandingText(landingIds.length > 0),
    isChecked ? "" : `${HINTS.incomplete.landings} ${t("Close the list and open it to try again.")}`,
  ].filter(Boolean).join(" ");
  // The person can have gone on to the ring while the files were loaded.
  if (reach && about.part === "place-landings") {
    const seen = [...landingIds.map(landingOf).filter(Boolean), ...shown.filter(({ distance }) => distance <= reach).map(({ site }) => site)];
    const bounds = L.latLng(place).toBounds(2 * AROUND_METRES);
    for (const { lat, lon } of seen) bounds.extend([lat, lon]);
    // On a wide screen the list of the layers is open at the left.
    const paddingTopLeft = [isSmall ? 30 : 280, 30];
    map.fitBounds(bounds, { paddingTopLeft, paddingBottomRight: [30, 30], maxZoom: map.getZoom() });
  }
}

// --- The form ---

const form = byId("form");
const control = (id) => form.elements.namedItem(id);
/**
 * The published texts that the person edits, by the ids of the fields, as `{ key, entry, told }`; `entry` is missing when the
 * text is not there any more since the draft was made. `told` is the language that the person has chosen for a text whose
 * language nobody knew: then this alone is the change.
 */
let editedTexts = {};

/** The fields that are a list of boxes, with their values; an emptied list removes the published one. */
const CHECKED_LISTS = {
  "place-access-by": ["accessBy", ACCESS_NAMES],
  "place-surface": ["surface", SURFACE_NAMES],
  "place-amenities": ["amenities", AMENITY_NAMES],
};
/** The fields with one choice of several. */
const CHOICES = ["place-status", "place-official"];
const CONTACT_FIELDS = ["contact-note", "contact-role", "contact-name", "contact-phone", "contact-email", "contact-url"];
/** The published contacts, radio channels and levels of the place that the person has not removed. */
let kept = { contacts: [], radio: [], level: [], otherNames: [] };
/** `keyOf` names an entry in the contribution; `removals` is the field with such keys, `typed` are those of a new entry. */
const KEPT_LISTS = {
  contacts: { list: "contact-list", field: "place-contact", textOf: contactText, keyOf: contactKey, removals: "place-contact", typed: [...CONTACT_FIELDS, "contact-consent"] },
  radio: { list: "radio-list", field: "place-radio", textOf: channelText, keyOf: radioText },
  level: { list: "level-list", field: "pilot-level", textOf: levelName, keyOf: levelText },
  // Those without a language are most often the names of the joined records: they stay.
  otherNames: { list: "other-name-list", field: "other-name", textOf: otherNameText, keyOf: otherNameKey, removals: "removed-names", typed: ["other-name", "other-name-language"], isFixed: ({ lang }) => !lang },
};

/** Shows the published entries that are kept; each can only be removed. */
function showKept(name) {
  const { list, field, textOf, isFixed } = KEPT_LISTS[name];
  byId(list).replaceChildren(...kept[name].map((entry) => {
    if (isFixed?.(entry)) return make("li", {}, textOf(entry));
    const removal = actionButton(t("Remove"), () => {
      kept[name] = kept[name].filter((it) => it !== entry);
      showKept(name);
      changed();
      byId(field).focus();
    });
    removal.setAttribute("aria-label", t("Remove {name}", { name: textOf(entry) }));
    return make("li", {}, make("div", { className: "row" }, make("span", {}, textOf(entry)), removal));
  }));
}

/** The keys of the published entries, and of those that the person has removed. */
const keysOf = (name) => (current.site?.[name] ?? []).map(KEPT_LISTS[name].keyOf);
const removedOf = (name) => (current.site?.[name] ?? []).filter((entry) => !kept[name].includes(entry)).map(KEPT_LISTS[name].keyOf);

/** A contact that is typed in needs a consent; a role alone is refused by the check. */
const isContactNew = () => CONTACT_FIELDS.some((id) => byId(id).value.trim() !== "");
/** The names of the licences in a text as links. */
const withLinks = (text) => licenceParts(text).map((part) => (typeof part === "string" ? part : make("a", { href: part.url, target: "_blank", rel: "noopener" }, part.text)));
/**
 * Shows a statement as a person agrees to it. It is stored in English, so in another language the English text is below the
 * translation, one tap away.
 */
function showStatement(id, english) {
  const box = byId(id);
  // It is shown again after each change of the form: an open text stays open.
  if (box.dataset.statement === english) return;
  box.dataset.statement = english;
  box.replaceChildren(...withLinks(t(english)));
  if (LANGUAGE === RECOMMENDED_LANGUAGE) return;
  byId(`${id}-english`).replaceChildren(
    make("details", {}, make("summary", {}, t("The English text counts")), make("p", { lang: RECOMMENDED_LANGUAGE }, ...withLinks(english))),
  );
}
const consentText = () => consentFor(byId("contact-role").value);

function showContactBox() {
  byId("contact-box").hidden = !isContactNew();
  showStatement("contact-consent-text", consentText());
}

/** The new level as the form sends it, also one that is not complete, so that the check can say it. */
function levelValue() {
  const system = byId("level-system").value;
  const name = system === "other" ? byId("level-name").value.trim().toLowerCase().replace(/\s+/gu, "-") : system;
  return [system === "other" ? name || "?" : name, byId("level-value").value.trim()].filter(Boolean).join(" ");
}

function showLevelFields() {
  const system = byId("level-system").value;
  byId("level-name-box").hidden = system !== "other";
  byId("level-value").placeholder = LEVELS[system]?.[2] ?? "";
}
byId("level-system").addEventListener("change", showLevelFields);

const landingIdsOf = (site) => (site?.landings ?? []).map(({ id }) => id);

/** The published values of a list without a box in the form: they stay. */
const furtherValues = (name, site) => (site?.[name] ?? []).filter((value) => !form.querySelector(`input[name="${name}"][value="${CSS.escape(value)}"]`));
const checkedValues = (name) => [...[...form.querySelectorAll(`input[name="${name}"]:checked`)].map(({ value }) => value), ...furtherValues(name, current.site)].join(", ");

/** The changes of a published list as the form sends them. What is added and published already stays, also when it was removed. */
const changesOf = (published, removed, added) =>
  [...removed.filter((text) => !added.includes(text)).map((text) => `remove ${text}`), ...added.filter((text) => text && !published.includes(text))].join("; ");

/** The values in the form as texts by the ids of the fields; empty ones are missing. */
function formValues() {
  const values = {};
  for (const { id } of FIELDS) {
    const element = byId(id);
    if (element?.name) values[id] = element.value.trim();
  }
  for (const id of CHOICES) values[id] = control(id).value;
  values.sports = checkedValues("sports");
  for (const [state, directions] of Object.entries(wind.get())) values[`wind-${state}`] = directions.join(", ");
  values["launch-type"] = [...form.querySelectorAll('input[name="launch-by"]:checked')].map(({ value }) => value).join(", ");
  // Of the lists only what changes: other entries can have come since the page was loaded.
  const { parking = [] } = current.site ?? {};
  const landings = landingIdsOf(current.site);
  values["place-parking"] = changesOf(
    parking.map(positionText),
    parking.filter((place) => !parkings.some((row) => row.place === place)).map(positionText),
    parkings.filter(({ input }) => input).map((row) => readPosition(parkingText(row))).filter(Boolean).map(positionText),
  );
  values["place-landings"] = changesOf(landings, landings.filter((id) => !landingIds.includes(id)), landingIds.filter((id) => !landings.includes(id)));
  for (const [id, [name]] of Object.entries(CHECKED_LISTS)) values[id] = checkedValues(name);
  const country = countryField();
  values.country = country && !country.isSuggested ? country.value : "";
  const [channel, use] = [byId("radio-channel").value.trim(), byId("radio-use").value];
  values["place-radio"] = changesOf(keysOf("radio"), removedOf("radio"), [channel && radioText({ channel, use })]);
  values["pilot-level"] = changesOf(keysOf("level"), removedOf("level"), [levelValue()]);
  values["place-contact"] = changesOf([], removedOf("contacts"), []);
  values["removed-names"] = changesOf([], removedOf("otherNames"), []);
  values["contact-consent"] = byId("contact-consent").checked ? consentText() : "";
  return values;
}

function fillForm(site) {
  form.reset();
  clearLists();
  for (const id of LANGUAGE_FIELDS) control(id).value = PAGE_LANGUAGE;
  control("site-name").value = site.name ?? "";
  control("position").value = positionText(site);
  control("altitude").value = site.elevation ?? "";
  control("place-status").value = site.status ?? "";
  control("place-official").value = officialOf(site) ?? "";
  for (const [name] of Object.values(CHECKED_LISTS)) {
    for (const box of form.querySelectorAll(`input[name="${name}"]`)) box.checked = Boolean(site[name]?.includes(box.value));
  }
  showLevelFields();
  for (const box of form.querySelectorAll('input[name="launch-by"]')) box.checked = Boolean(site.launchBy?.includes(box.value));
  for (const box of form.querySelectorAll('input[name="sports"]')) box.checked = Boolean(site.sports?.includes(box.value));
  const further = furtherValues("sports", site);
  byId("sports-further").textContent = further.length > 0 ? t("Also published: {names}", { names: namesFrom(SPORT_NAMES, further) }) : "";
  editedTexts = {};
  for (const element of form.querySelectorAll(".published-texts, .text-effect")) element.remove();
  for (const id of Object.keys(TEXT_TOPICS)) showPublishedTexts(id, publishedTexts(id, site));
}

// --- The texts and their languages ---

const LANGUAGE_FIELDS = ["text-language", "other-name-language"];
/** Of a published tag, such as pt-BR, too. */
const languageName = (lang) => (LANGUAGE === RECOMMENDED_LANGUAGE ? LANGUAGE_NAMES[lang] : knownLanguages.of(lang) ?? LANGUAGE_NAMES[lang]) ?? languageNames.of(lang);
const publishedTexts = (id, site) => site?.texts?.[TEXT_TOPICS[id]] ?? [];
const languageOf = ({ lang }) => (isLanguageKnown(lang) ? languageName(lang) : t("language not known"));
/** The names of the languages of some texts, each once. */
const languagesOf = (texts) => [...new Set(texts.map(languageOf))].join(", ");
const textIn = (id) => cleanValues({ [id]: byId(id).value })[id] ?? "";
const isTextEdited = (id) => editedTexts[id] !== undefined;
const isTextOf = (id, entry) => Boolean(entry) && cleanValues({ [id]: entry.text })[id] === textIn(id);
const isLanguageTold = (id) => {
  const { entry, told } = editedTexts[id] ?? {};
  return Boolean(told) && told === control("text-language").value && isTextOf(id, entry);
};
/** Whether a field has a published text, only opened or typed again. It is not sent, unless its language is told. */
const isTextUnchanged = (id) => publishedTexts(id, current.site).some((entry) => isTextOf(id, entry)) && !isLanguageTold(id);
/** The choice of a language is for a published text only when that is the one text in the form. */
function tellLanguage() {
  const [id, ...others] = Object.keys(TEXT_TOPICS).filter((it) => textIn(it) !== "");
  const edited = editedTexts[id];
  if (others.length === 0 && edited?.entry && !isLanguageKnown(edited.entry.lang) && isTextOf(id, edited.entry)) edited.told = control("text-language").value;
}
control("text-language").addEventListener("input", tellLanguage);
const filledTexts = () => Object.keys(TEXT_TOPICS).filter((id) => textIn(id) !== "" && !isTextUnchanged(id));
const editedText = (id) => ({ lang: control("text-language").value, key: editedTexts[id]?.key });
/** The published texts that the text in a field replaces. */
const replacedBy = (id) => replacedTexts(publishedTexts(id, current.site), editedText(id));
/** The published texts that stay beside the one that is edited in a field. */
const othersBeside = (id) => textsBesideEdited(publishedTexts(id, current.site), editedText(id));

const SHORT_TEXT = 300;
/** Shows the published texts above their field, each with a button to edit it, and below the field what becomes of them. */
function showPublishedTexts(id, texts) {
  if (texts.length === 0) return;
  const entries = texts.map((entry) => {
    const button = actionButton(t("Edit this text"), () => editText(id, entry));
    button.setAttribute("aria-label", t("Edit this text ({language})", { language: languageOf(entry) }));
    return [publishedText(entry, languageName), button];
  });
  // A long one would take the field out of view.
  const open = texts.reduce((sum, { text }) => sum + text.length, 0) < SHORT_TEXT;
  byId(`contact-way-${id}`).before(make("details", { className: "published-texts", open }, make("summary", {}, t("Published: {languages}", { languages: languagesOf(texts) })), ...entries.flat()));
  const effect = make("p", { className: "hint text-effect", id: `effect-${id}` });
  effect.setAttribute("role", "status");
  byId(id).after(effect);
}

/** Puts a published text into its field. All texts of a contribution are in one language. */
function editText(id, entry) {
  const others = filledTexts().filter((it) => it !== id);
  const { value: lang } = control("text-language");
  const say = (text) => (byId(`effect-${id}`).textContent = text);
  if (textIn(id) !== "" && !isTextUnchanged(id)) return say(t("Your text is still in the field. Empty the field first to edit this one."));
  if (isLanguageKnown(entry.lang) && others.length > 0 && !isSameLanguage(entry.lang, lang || UNKNOWN_LANGUAGE)) {
    return say(t("Your other texts are in another language. Send them first, then edit this one ({language}).", { language: languageOf(entry) }));
  }
  // An unchanged text in another language is not sent, and the choice of the language is for this one now.
  for (const it of Object.keys(TEXT_TOPICS).filter((other) => other !== id && isTextUnchanged(other))) {
    const other = editedTexts[it]?.entry?.lang;
    if (isLanguageKnown(other) && !isSameLanguage(other, entry.lang)) byId(it).value = "";
  }
  editedTexts[id] = { key: textKey(entry), entry };
  byId(id).value = entry.text;
  // Nobody knows the language of some texts: whoever edits one can tell it.
  if (others.length === 0) control("text-language").value = LANGUAGES.find((code) => isSameLanguage(code, entry.lang)) ?? "";
  changed();
  byId(id).focus();
  return undefined;
}

/** Says for each text what becomes of the published ones. */
function showEffects() {
  const { value: lang } = control("text-language");
  for (const id of Object.keys(TEXT_TOPICS)) {
    byId(id).lang = lang;
    if (textIn(id) === "") delete editedTexts[id];
    const effect = byId(`effect-${id}`);
    if (!effect) continue;
    const texts = publishedTexts(id, current.site);
    const old = replacedBy(id);
    const isGone = isTextEdited(id) && !texts.some((entry) => textKey(entry) === editedTexts[id].key);
    const language = lang && languageName(lang);
    const isOne = texts.length === 1;
    let sentences = [];
    if (textIn(id) === "") {
      const stays = isOne ? t("The published text stays; “Edit this text” changes one.") : t("The published texts stay; “Edit this text” changes one.");
      sentences = [t("A new text is added."), stays];
    } else if (isTextUnchanged(id)) {
      const isAlone = Object.keys(TEXT_TOPICS).every((it) => it === id || textIn(it) === "");
      const canTell = isAlone && isTextEdited(id) && !isLanguageKnown(editedTexts[id].entry?.lang);
      sentences = [
        isTextEdited(id) ? t("This is the published text. Change it here.") : t("This is a published text. It is not added again."),
        canTell && t("If you only know its language, choose it below."),
      ];
    } else if (isLanguageTold(id)) sentences = [t("Only the language changes: it is then {language}.", { language })];
    else if (!lang) sentences = [t("Choose the language of your texts below.")];
    else if (isGone) {
      sentences = [t("The published text that you have edited has changed or is gone. Yours is added in {language} and replaces none.", { language })];
    } else if (old.length > 0) {
      sentences = [
        t("Replaces the published text ({languages}).", { languages: languagesOf(old) }),
        old.some((entry) => !isLanguageKnown(entry.lang)) && t("Its language is then {language}.", { language }),
      ];
    } else {
      const languages = languagesOf(texts);
      const stays = isOne
        ? t("The published text stays ({languages}); “Edit this text” changes one.", { languages })
        : t("The published texts stay ({languages}); “Edit this text” changes one.", { languages });
      sentences = [t("Is added in {language}.", { language }), stays];
    }
    const text = sentences.filter(Boolean).join(" ");
    if (effect.textContent !== text) effect.textContent = text;
  }
}

/**
 * Who edits a text sees the others on its topic below, translated as on the page of the place: they can be outdated too. The check
 * asks for that where it can be written. What is shown stays as it is until other texts belong there.
 */
function showOtherTexts() {
  const changedTexts = filledTexts().filter((id) => !isLanguageTold(id));
  const languages = languagesOf(changedTexts.flatMap(othersBeside));
  byId("basis-others").textContent = languages && t("If another text on the topic ({languages}) is outdated too, write so here.", { languages });

  const { part: id, site } = current;
  if (!Object.hasOwn(TEXT_TOPICS, id)) return;
  const box = byId("other-texts");
  const others = othersBeside(id);
  const key = [site?.id, id, ...others.map(textKey)].join(" ");
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const shown = others.map((entry) => ({ entry, element: publishedText(entry, languageName) }));
  const topic = make("div", { className: "topic" }, ...shown.flatMap(({ entry, element }) => [make("p", { className: "hint" }, t("There is also a text ({language}):", { language: languageOf(entry) })), element]));
  box.replaceChildren(...(others.length > 0 ? [topic] : []));
  if (others.length === 0) return;
  foldTexts(box);
  translateTexts(site, shown, { isLatest: () => topic.isConnected });
}

/** The fields that show how long their text is, from so many characters before the limit on. */
const COUNTED_RESTS = { ...Object.fromEntries(Object.keys(TEXT_TOPICS).map((id) => [id, 500])), [TRANSLATION]: 500, "contact-note": 50 };

function showCounts() {
  for (const [id, countedRest] of Object.entries(COUNTED_RESTS)) {
    const { max } = fieldOf(id);
    const { length } = textIn(id);
    const isTooLong = length > max;
    const number = (value) => value.toLocaleString(LANGUAGE);
    const count = byId(`count-${id}`);
    const values = { count: number(length), max: number(max), rest: number(length - max) };
    if (length < max - countedRest) count.textContent = "";
    else count.textContent = isTooLong ? t("{count} of {max} characters: {rest} too many", values) : t("{count} of {max} characters", values);
    count.classList.toggle("problem", isTooLong);
  }
}

// --- What looks like a contact or a name in a text ---

/** The fields for which the page asks what to do with it. It asks when the person leaves a field, and before sending. */
const askedTexts = new Set();
const foundTexts = () => contactsIn(changedValues(), current.site?.texts);
const MOVED_FIELDS = CONTACT_FIELDS.filter((id) => id !== "contact-role");
/** Only for a new or corrected place the form has the fields of a place. */
const hasPlaceFields = ({ action }) => ["add", "correct"].includes(action);
const typedContact = () => Object.fromEntries(MOVED_FIELDS.map((id) => [id, byId(id).value.trim()]));

function askAbout(ids) {
  if (!current) return;
  const texts = foundTexts().filter(({ id }) => ids.includes(id) && !askedTexts.has(id));
  for (const { id } of texts) askedTexts.add(id);
  updateFound();
  if (texts.length > 0) byId("found-said").textContent = texts.map(({ id }) => `${nameOfField(id)}: ${foundTitle(id)}`).join(" ");
}
const foundTitle = (id) => byId(`found-title-${id}`).textContent;

/** Shows the questions as the texts are now, and takes away those that are answered. */
function updateFound() {
  const texts = askedTexts.size > 0 ? foundTexts().filter(({ id }) => askedTexts.has(id)) : [];
  askedTexts.clear();
  for (const { id } of texts) askedTexts.add(id);
  for (const box of form.querySelectorAll(".found")) if (!askedTexts.has(box.dataset.field)) box.remove();
  for (const found of texts) {
    const { id } = found;
    const box = foundBox(found);
    const old = byId(`found-${id}`);
    if (!old) byId(id).after(box);
    else if (!old.isEqualNode(box)) old.replaceWith(box);
  }
}

function foundBox(found) {
  const { id, contacts } = found;
  const isName = contacts.every(({ kind }) => kind === "name");
  const things = [...new Set(contacts.map(({ text }) => `“${text}”`))].join(", ");
  const canMove = hasPlaceFields(current) && moveContacts(found, typedContact()) !== undefined;
  const isContactGiven = Object.values(typedContact()).some(Boolean);
  const reason = isContactGiven
    ? t("There is a contact already: add it there, or send another one afterwards.")
    : t("It is not complete enough for the fields of a contact.");
  const question = isName ? t("This looks like the name of a person: {things}", { things }) : t("This looks like a contact: {things}", { things });
  const title = make("p", { id: `found-title-${id}` }, make("strong", {}, question));
  const text = [
    t("It would be removed from this text."),
    hasPlaceFields(current) && !canMove && reason,
    t("If it is something else, write it in other words."),
  ].filter(Boolean).join(" ");
  const way = !hasPlaceFields(current) ? [] : [canMove ? actionButton(t("Move it to the contact"), () => moveFound(id)) : actionButton(t("Open the contact"), openContact)];
  const box = make(
    "div", { className: "found", id: `found-${id}` }, title, make("p", {}, text),
    make("div", { className: "row" }, ...way, actionButton(t("Leave it out"), () => leaveOut(id))),
  );
  box.dataset.field = id;
  box.setAttribute("role", "group");
  box.setAttribute("aria-labelledby", title.id);
  return box;
}

/** The text stays as it is, and Back leads to it. */
const openContact = () => openPart("place-contact");
const foundIn = (id) => foundTexts().find((found) => found.id === id);

function leaveOut(id) {
  const found = foundIn(id);
  if (found) byId(id).value = found.cleaned;
  changed();
  byId("found-said").textContent = t("Left out.");
  byId(id).focus();
}

/** The person says whose contact it is, and gives the consent: neither is known from the text. */
function moveFound(id) {
  const found = foundIn(id);
  const moved = found && moveContacts(found, typedContact());
  if (!moved) {
    updateFound();
    return;
  }
  for (const [field, value] of Object.entries(moved.values)) byId(field).value = value;
  byId("contact-consent").checked = false;
  byId(id).value = moved.text;
  showContactBox();
  changed();
  openContact();
  byId("contact-role").focus();
  byId("found-said").textContent = t("Moved to “{label}”. Say whose contact it is, and tick the consent below it.", { label: nameOfField("place-contact") });
}

// The question comes only after the button of the mouse is up again: it moves what is below it, also a button that is
// just being pressed.
let isPressed = false;
const leftTexts = new Set();
function askAboutLeft() {
  if (isPressed || leftTexts.size === 0) return;
  setTimeout(() => {
    askAbout([...leftTexts]);
    leftTexts.clear();
  });
}
addEventListener("pointerdown", () => (isPressed = true), true);
for (const type of ["pointerup", "pointercancel"]) {
  addEventListener(type, () => {
    isPressed = false;
    askAboutLeft();
  }, true);
}
form.addEventListener("change", ({ target }) => {
  if (!TEXT_FIELDS.includes(target.id)) return;
  leftTexts.add(target.id);
  askAboutLeft();
});

/** After any change of the form: what the page says about it, and the draft. */
function refresh() {
  if (!current) return;
  if (hasPlaceFields(current)) showEffects();
  showCounts();
  updateFound();
  updateDragging();
  showRows();
  showOtherTexts();
  clearTimeout(draftTimer);
  current.isTouched = true;
  draftTimer = setTimeout(keepDraft, DRAFT_DELAY_MS);
}

// --- The draft of a form that is not finished ---

const DRAFT_DELAY_MS = 500;
let draftTimer;
const isPlainField = ({ id, type }) => id !== "" && !["checkbox", "radio", "submit", "button", "fieldset"].includes(type) && !CONTACT_FIELDS.includes(id);
const isTicked = (box) => (box.checked ? "yes" : "");
const draftBoxes = () => [...form.querySelectorAll('input[type="checkbox"]:not(#contact-consent)')];

/** The value of a field for a draft: of the country only what the person has said, not what the map has filled in. */
const stateOf = (id, value) => (id === "position" ? plainPosition(value) : id === "country" ? (current.chosenCountry ?? "") : value);

/** What is in the form as texts by names, without anything of a contact and without published texts that are not changed. */
function formState() {
  const entries = [
    ...[...form.elements].filter(isPlainField).filter(({ id }) => !isTextUnchanged(id) && !isLanguageTold(id)).map(({ id, value }) => [`text ${id}`, stateOf(id, value)]),
    ...CHOICES.map((id) => [`text ${id}`, control(id).value]),
    ...draftBoxes().map((box) => [`box ${box.name} ${box.value}`, isTicked(box)]),
    ...Object.entries(wind.get()).flatMap(([state, directions]) => directions.map((direction) => [`wind ${direction}`, state])),
    ...parkings.map((row, index) => (row.input ? [`parking ${index}`, plainPosition(row.input.value)] : [`published-parking ${positionText(row.place)}`, "yes"])),
    ...landingIds.map((id) => [`landing ${id}`, "yes"]),
    ...DRAFT_LISTS.flatMap((name) => kept[name].map((entry) => [`${name} ${KEPT_LISTS[name].keyOf(entry)}`, "yes"])),
    ...Object.entries(editedTexts).filter(([id]) => !isTextUnchanged(id)).map(([id, { key }]) => [`edited ${id}`, key]),
    // The language is the change, not the text.
    ...Object.keys(editedTexts).filter(isLanguageTold).map((id) => [`language ${id}`, editedTexts[id].told]),
  ];
  return Object.fromEntries(entries);
}
const DRAFT_LISTS = ["radio", "level", "otherNames"];

/** Whether the contribution adds or removes a contact: a draft does not have that. */
const hasContact = () => isContactNew() || removedOf("contacts").length > 0;

/** What the person has changed in the form, by the names of `formState`. */
function formChanges() {
  const { state } = current;
  const now = formState();
  const names = [...new Set([...Object.keys(state), ...Object.keys(now)])];
  return Object.fromEntries(names.filter((name) => (now[name] ?? "") !== (state[name] ?? "")).map((name) => [name, now[name] ?? ""]));
}
/** Whether the form has input that is not sent yet. */
const hasInput = () => Boolean(current?.state) && (Object.keys(formChanges()).length > 0 || hasContact());

/** The changes for a draft. Its page can have another language than the one that goes on with it. */
function draftChanges() {
  const changes = formChanges();
  for (const [id, isFilled] of [["text-language", filledTexts().length > 0], ["other-name-language", control("other-name").value.trim() !== ""]]) {
    if (isFilled) changes[`text ${id}`] = control(id).value;
  }
  return changes;
}

/** Whether something of the form would be gone with it: a contact is in no draft, and a browser can keep none. */
function isLostByLeaving() {
  if (!hasInput()) return false;
  keepDraft({ isPrepared: true });
  return hasContact() || !readDrafts().some(({ id }) => id === current.draftId);
}

/** Keeps what the person has changed in this tab since the last time; `isPrepared`: also without that, before it is sent. */
function keepDraft({ isPrepared = false } = {}) {
  clearTimeout(draftTimer);
  if (!current?.state || current.isSent || !(current.isTouched || isPrepared)) return;
  const { action, kind, site, draftId, start, text, into, translation } = current;
  const changes = draftChanges();
  // It was searched, not typed into the form, so it is no change there.
  if (current.name) changes[`text ${control("site-name").id}`] ??= current.name;
  const name = site ? nameOf(site) : control("site-name").value.trim() || positionText(formPlace());
  saveDraft({ id: draftId, action, kind, ...(site && { site: site.id }), place: start, ...(translation && { text, into, key: current.translationKey }), title: `${t(ACTIONS[action](kind))}: ${name}${translation ? `, ${translationLabel(translation)}` : ""}`, isWithoutContact: hasContact() || current.lacksContact, changes, isPublicIn: publicTests(changedValues(), site?.texts) });
  current.isTouched = false;
}
addEventListener("pagehide", () => keepDraft());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") keepDraft();
});

/** The contribution is sent: the draft is not needed any more. */
function forgetDraft() {
  current.isSent = true;
  clearTimeout(draftTimer);
  endDraft(current.draftId);
}

/** Puts the changes of a draft into the form that was just opened. What the page or the place no longer has is left out. */
function applyDraft({ changes }) {
  current.chosenCountry = changes[`text ${control("country").id}`] || undefined;
  const marks = Object.fromEntries(Object.entries(wind.get()).flatMap(([state, directions]) => directions.map((direction) => [direction, state])));
  const isRemoved = (name) => changes[name] === "";
  const hasText = (...ids) => ids.some((id) => changes[`text ${id}`]);
  // A draft of the time when the page was only in English does not say its language.
  if (hasText(...Object.keys(TEXT_TOPICS))) control("text-language").value = RECOMMENDED_LANGUAGE;
  if (hasText("other-name")) control("other-name-language").value = RECOMMENDED_LANGUAGE;
  for (const [name, value] of Object.entries(changes)) {
    const [, type, rest] = /^(\S+) (.+)$/su.exec(name) ?? [];
    if (type === "text") {
      const element = byId(rest);
      if (CHOICES.includes(rest)) control(rest).value = value;
      else if (element && form.contains(element) && isPlainField(element) && element !== control("country")) element.value = value;
    } else if (type === "box") {
      const box = draftBoxes().find((it) => `${it.name} ${it.value}` === rest);
      if (box) box.checked = value !== "";
    } else if (type === "wind" && (value === "" || WIND_STATES.includes(value))) marks[rest] = value;
    else if (type === "parking" && value !== "") newParkingRow(value);
    else if (type === "landing" && value !== "" && (isLandingId(rest) || readPosition(rest)) && !landingIds.includes(rest)) landingIds.push(rest);
    else if (type === "edited" && value !== "" && Object.hasOwn(TEXT_TOPICS, rest)) {
      const entry = textOfKey(publishedTexts(rest, current.site), value);
      editedTexts[rest] = { key: entry ? textKey(entry) : value, entry };
    } else if (type === "language" && editedTexts[rest]) {
      const { entry } = editedTexts[rest];
      if (entry) editedTexts[rest].told = value;
      byId(rest).value = entry?.text ?? "";
    }
  }
  wind.set(Object.fromEntries(WIND_STATES.map((state) => [state, Object.keys(marks).filter((direction) => marks[direction] === state)])));
  landingIds = landingIds.filter((id) => !isRemoved(`landing ${id}`));
  for (const row of parkings.filter(({ place }) => place && isRemoved(`published-parking ${positionText(place)}`))) {
    row.marker.remove();
    row.item.remove();
    parkings = parkings.filter((it) => it !== row);
  }
  for (const name of DRAFT_LISTS) {
    kept[name] = kept[name].filter((entry) => !isRemoved(`${name} ${KEPT_LISTS[name].keyOf(entry)}`));
    showKept(name);
  }
  showLevelFields();
  const place = readPosition(control("position").value);
  if (place && placeMarker) {
    placeMarker.setLatLng([place.lat, place.lon]);
    map.panTo([place.lat, place.lon]);
  }
}

/**
 * Opens the form of a draft again. Returns whether its place is there; undefined when the person has opened something else
 * while it was loaded. `form` is what the history has of a form that comes back.
 */
async function continueDraft({ id: draftId, action, kind, site: id, place, text, into }, form) {
  const isLatest = latest();
  if (!id) {
    openForm(action, kind, { place: { ...place } }, draftId, form);
    return true;
  }
  await loadAround(place, id);
  if (!isLatest()) return undefined;
  const site = sitesNear(kind, place).map((entry) => entry.site).find((it) => it.id === id || it.members?.includes(id));
  if (site && action === "translate") {
    const isOpen = await openTranslation(kind, { site, text, into }, draftId, form);
    if (isOpen === false) lostDrafts.add(draftId);
    return isOpen;
  }
  if (site) openForm(action, kind, { site }, draftId, form);
  return Boolean(site);
}

/** Goes on with a draft, up to `part`. Returns as `continueDraft` does when the person is signed in. */
function startDraft(draft, part) {
  const { id: draftId, action, kind, site: id, place: { lat, lon }, title, text, into } = draft;
  return signInFirst({ action, kind, id, lat, lon, draftId, part, text, into }, async () => {
    const isFound = await continueDraft(draft);
    if (isFound && part === "check" && current.isFromDraft && !isInCheck()) openPart("check");
    return isFound;
  }, title.slice(title.indexOf(":") + 1).trim());
}

/** The drafts of translations that were not there when somebody wanted to go on with them. */
const lostDrafts = new Set();
/** The text of such a draft, to copy it. */
const lostText = ({ changes }) => [
  make("p", {}, t("What you have written:")),
  make("p", { className: "original", dir: "auto" }, changes[`text ${TRANSLATION}`] ?? ""),
];
const NO_TRANSLATION = t("This translation is not shown any more, or it could not be loaded.");

/** What the person is asked about a draft: the text and its two buttons. */
function draftQuestion(draft, onDiscard) {
  const text = make("p", {}, t("{title}, {date}. Continue?", { title: draft.title, date: new Date(draft.time).toLocaleDateString(LANGUAGE, { dateStyle: "medium" }) }));
  const problem = make("p", { className: "problem" });
  problem.setAttribute("role", "alert");
  const lost = make("div", {});
  const showLost = () => {
    problem.textContent = NO_TRANSLATION;
    lost.replaceChildren(...lostText(draft));
  };
  if (lostDrafts.has(draft.id)) showLost();
  const proceed = actionButton(t("Continue"), async () => {
    problem.textContent = "";
    lost.replaceChildren();
    lostDrafts.delete(draft.id);
    for (const button of [proceed, discard]) button.disabled = true;
    const isFound = await startDraft(draft);
    for (const button of [proceed, discard]) button.disabled = false;
    if (isFound !== false) return;
    if (lostDrafts.has(draft.id)) showLost();
    else problem.textContent = t("This place could not be loaded, or it is no longer published. Try again later, or discard this.");
  });
  const discard = actionButton(t("Discard"), () => {
    endDraft(draft.id);
    onDiscard();
  });
  for (const button of [proceed, discard]) button.setAttribute("aria-label", `${button.textContent}: ${draft.title}`);
  return [text, make("div", { className: "row" }, proceed, discard), problem, lost];
}

/** The forms for a place that are not finished, for the view of it: also after a reload the person finds them. */
function unfinishedHere({ site, place }, title = byId("place-title")) {
  const drafts = Object.keys(ACTIONS).flatMap((action) => Object.keys(KINDS).flatMap((kind) => {
    const all = draftsFor({ action, kind, site, place });
    return action === "translate" ? all : all.slice(0, 1);
  }));
  return drafts.map((draft) => {
    const box = make("div", { className: "note" }, make("h3", {}, t("Not finished yet")));
    box.append(...draftQuestion(draft, () => {
      box.remove();
      title.focus();
    }));
    return box;
  });
}

/** At the start: the forms that are not finished. */
function showDrafts() {
  const drafts = readDrafts();
  byId("drafts").hidden = drafts.length === 0;
  byId("draft-list").replaceChildren(...drafts.map((draft) => make("li", {}, ...draftQuestion(draft, () => {
    showDrafts();
    byId("start-title").focus();
  }))));
}

/** Opens a form, or a part of it, for somebody who is signed in. */
function startForm(action, kind, about, part) {
  const { site, place = site, name, isLanding, text, into } = about;
  const { lat, lon } = place;
  signInFirst({ action, kind, id: site?.id, lat, lon, part, name, isLanding, text, into }, () => decideForm(action, kind, about, part), site ? nameOf(site) : name);
}
/** When a form for the same place and action is not finished, the person decides first. */
function decideForm(action, kind, about, part) {
  const draft = draftFor({ action, kind, ...about });
  if (!draft && action === "translate") {
    startTranslation(kind, about);
    return;
  }
  if (!draft) {
    openForm(action, kind, about);
    if (part) openPart(part);
    return;
  }
  reset();
  byId("place-title").textContent = t("Not finished yet");
  byId("place-details").replaceChildren(...draftQuestion(draft, () => decideForm(action, kind, about, part)));
  byId("place-share").hidden = true;
  byId("place-actions").replaceChildren();
  show("place", byId("place-title"));
}

/** The text of a place with this id and its published translation, as `{ id, topic, entry, lang, text }`; undefined when one of both is not there. */
async function findTranslation(site, id, into) {
  const texts = Object.entries(site.texts ?? {}).flatMap(([topic, entries]) => entries.map((entry) => ({ topic, entry })));
  const found = texts.find(({ entry }) => entry.id === id);
  const { layer, area } = homes.get(site) ?? {};
  if (!found || !area) return undefined;
  let translation;
  await loadTranslations(layer, area, [found.entry], into, (dictionaries) => (translation = translationOf(found.entry, dictionaries, into)));
  return translation && isSameLanguage(translation.lang, into) ? { id, ...found, lang: translation.lang, text: translation.text } : undefined;
}

/** Opens the form for a translation, with the one that is published now. Returns as `continueDraft` does. */
async function openTranslation(kind, { site, text, into }, from, form) {
  const isLatest = latest();
  const translation = await findTranslation(site, text, into);
  if (!isLatest()) return undefined;
  if (translation) openForm("translate", kind, { site, translation }, from, form);
  return Boolean(translation);
}
async function startTranslation(kind, about) {
  if ((await openTranslation(kind, about)) !== false) return;
  notify(NO_TRANSLATION);
  if (asked) showOwnPlace();
}

/**
 * `name` and `isLanding` are what the person has asked for with a new place, `translation` is that of `findTranslation`, `from` is the
 * id of the draft that this form goes on with, and `form` what the entry of the history has of it, when the page is there already.
 */
function openForm(action, kind, { site, place, name, isLanding, translation }, from, form) {
  choice = {};
  const hasSignIn = Boolean(asked?.hasSignIn || opened?.hasSignIn);
  if (!form) openStep(site ? stepOf(site) : { lat: place.lat, lon: place.lon, name, isLanding }, { isForm: true });
  placing.end();
  const draftId = crypto.randomUUID();
  const draft = from && takeDraft(from, draftId);
  // The published translation can be another one than the person has begun with: the contribution names theirs.
  const key = translation && (draft?.key ?? translationKey(translation.text));
  const target = site ?? { ...place, name, sports: ["paragliding"] };
  removeMarker();
  map.closePopup();
  const { lat, lon } = target;
  current = {
    action, kind, site, target, initial: {}, start: { lat, lon }, draftId, name,
    translation, text: translation?.id, into: translation?.lang, translationKey: key,
    isFromDraft: Boolean(draft), lacksContact: Boolean(draft?.isWithoutContact),
    ...(form ? { ...form, part: partToRestore(form.part) } : { key: crypto.randomUUID(), hasSignIn, part: draft && action === "add" ? "list" : firstPart(action), isFirst: (action === "add" && !draft) || action === "translate", depth: 0 }),
  };
  byId("form").dataset.action = action;
  byId("form").dataset.kind = kind;
  byId("status-label").textContent = STATUS_QUESTIONS[kind];
  // The list still has the items of the form before.
  byId("list").after(byId("fields"));
  map.setView([lat, lon], Math.max(map.getZoom(), PLACE_ZOOM));
  if (!hasPlaceFields({ action })) markPlace(target, kind);
  else {
    placeMarker = dragMarker([lat, lon], kind === "landing" ? "pin landing" : "pin", { launch: t("Position of the launch"), landing: t("Position of the landing place") }[kind], (moved) => {
      control("position").value = positionText(moved);
    });
  }
  fillAll();
  if (action !== "add") current.initial = { ...formValues(), country: site.country ?? "" };
  showNear();
  showProblems([]);
  askedTexts.clear();
  current.state = formState();
  if (draft) applyDraft(draft);
  current.notice = from && !draft ? t("What you had begun is not here any more: it was sent, discarded or continued in another tab. The form starts anew.")
    : translation && key !== translationKey(translation.text) ? t("The published translation has changed since you began. The check shows it under “Before”.") : "";
  refresh();
  // Until now it is the page that has filled the form.
  clearTimeout(draftTimer);
  current.isTouched = false;
  updateCountry();
  updateNear();
  byId("landing-near").replaceChildren();
  showLandings();
  saveStep();
  showPart();
}

/** Puts what is published of the place into the form, or what is known of a new one. */
function fillAll() {
  const { action, site, target } = current;
  fillForm(target);
  showTranslation();
  wind.start(action === "add" ? undefined : (site.wind ?? {}));
  for (const name of Object.keys(KEPT_LISTS)) {
    kept[name] = [...(target[name] ?? [])];
    showKept(name);
  }
  if (hasPlaceFields(current)) for (const parking of target.parking ?? []) showPublishedParking(parking);
  landingIds = landingIdsOf(target);
  placeMarker?.setLatLng([target.lat, target.lon]);
  showContactBox();
}

const translationLabel = ({ topic, lang }) => `${topicName(topic)} (${languageName(lang)})`;
/** Puts the original and its present translation into their part of the form. */
function showTranslation() {
  const { translation } = current;
  if (!translation) return;
  const { entry, lang, text } = translation;
  byId("original-title").textContent = t("Original: {language}", { language: languageOf(entry) });
  byId("original").lang = isLanguageKnown(entry.lang) ? entry.lang : "";
  byId("original").replaceChildren(...linkedText(entry.text));
  byId("translation-label").textContent = t("Translation: {language}", { language: languageName(lang) });
  byId(TRANSLATION).lang = lang;
  byId(TRANSLATION).value = text;
}

/** Takes the changes of a topic back: the form is filled anew, with all others. */
function undo(topic) {
  const changes = withoutTopic(draftChanges(), topic);
  if (filledTexts().every((id) => id === topic)) delete changes[`text ${LANGUAGE_FIELDS[0]}`];
  const contact = { kept: kept.contacts, values: CONTACT_FIELDS.map((id) => byId(id).value), hasConsent: byId("contact-consent").checked };
  fillAll();
  applyDraft({ changes });
  if (topic !== "place-contact") {
    kept.contacts = contact.kept;
    showKept("contacts");
    CONTACT_FIELDS.forEach((id, index) => (byId(id).value = contact.values[index]));
    showContactBox();
    byId("contact-consent").checked = contact.hasConsent;
  }
  return changed();
}

/** What of the same kind is close to the place of the form, without itself: `{ near, isChecked }`. */
async function sitesNearForm(kind, place, id) {
  const isChecked = await loadAround(place, id);
  return { near: listed(sitesNear(kind, place, NEAR_METRES), id).filter(({ site }) => site.id !== id), isChecked };
}

/** The last question, `{ at }`: an answer to an earlier one comes too late. */
let nearAsked = {};
/** Shows which places of the same kind are close to a new one, again when it has moved, or to one that is gone. */
async function updateNear() {
  const about = current;
  const place = about?.action === "gone" ? about.site : readPosition(control("position").value);
  if (!["add", "gone"].includes(about?.action) || !place) return;
  const asked = { at: positionText(place) };
  if (asked.at !== nearAsked.at) showNear();
  nearAsked = asked;
  const { near, isChecked } = await sitesNearForm(about.kind, place, about.site?.id);
  if (current !== about || asked !== nearAsked) return;
  const intro = {
    add: { launch: t("Close to it are these launches. Add only a different one."), landing: t("Close to it are these landing places. Add only a different one.") },
    gone: {
      launch: t("Close to it are these launches. They stay; report each one that is gone as well."),
      landing: t("Close to it are these landing places. They stay; report each one that is gone as well."),
    },
  }[about.action][about.kind];
  const others = about.action === "add" ? withoutOsm(near) : near;
  const texts = others.map(({ site, distance }) => make("li", {}, `${listedName(site)}, ${distanceText(distance)}`));
  showNear(
    ...(isChecked ? [] : [uncheckedNotice()]),
    ...(others.length > 0 ? [make("p", {}, intro), make("ul", {}, ...texts)] : []),
  );
}
const showNear = (...content) => byId("near").replaceChildren(...content);

/** What can follow: what else is close to the place. */
async function showNext(about, values) {
  byId("send-next").hidden = true;
  byId("send-near").replaceChildren();
  if (about.action === "translate") return;
  if (about.action !== "gone") {
    const here = readPosition(values.position ?? "") ?? about.start;
    const others = ["launch", "landing"].flatMap((kind) => listed(sitesNear(kind, here, MORE_METRES), about.site?.id)).filter(({ site }) => site.id !== about.site?.id)
      .sort((a, b) => a.distance - b.distance).slice(0, MORE_COUNT);
    if (others.length > 0) byId("send-near").append(make("p", {}, t("Is something wrong at one of these as well?")), make("ul", { className: "sites" }, ...siteList(others)));
    return;
  }
  const { near } = await sitesNearForm(about.kind, about.site, about.site.id);
  if (current !== about || near.length === 0) return;
  byId("send-near").replaceChildren(
    make("p", {}, t("Is one of these gone as well?")),
    make("ul", { className: "sites" }, ...siteList(near)),
  );
}

/** The values of the form that change something: for a correction only the changed ones. */
function changedValues() {
  const { action, kind, site, initial, translation } = current;
  if (translation) {
    const { id, lang } = translation;
    return cleanValues({
      "change-type": action, "place-kind": kind, "place-id": site.id, "text-id": id, "translation-language": lang, "replaced-translation": current.translationKey,
      [TRANSLATION]: byId(TRANSLATION).value,
    });
  }
  const all = formValues();
  const values = { "change-type": action, "place-kind": kind, "place-id": site?.id, observed: all.observed, basis: all.basis };
  if (action === "gone") return cleanValues(values);
  for (const { id } of FIELDS) if (!(id in values) && all[id] && all[id] !== initial[id]) values[id] = all[id];
  // The three lists replace the published ones together; without any direction they clear the wind.
  const winds = WIND_STATES.map((state) => `wind-${state}`);
  if (winds.some((id) => all[id] !== (initial[id] ?? ""))) for (const id of winds) values[id] = all[id] || NONE;
  for (const id of Object.keys(TEXT_TOPICS)) if (isTextUnchanged(id)) delete values[id];
  const texts = filledTexts();
  values["text-language"] = texts.length > 0 ? all["text-language"] : "";
  values["replaced-texts"] = textKeysText(Object.fromEntries(texts.filter(isTextEdited).map((id) => [TEXT_TOPICS[id], editedTexts[id].key])));
  values["other-name-language"] = values["other-name"] ? all["other-name-language"] : "";
  if (!isContactNew()) delete values["contact-consent"];
  for (const id of Object.keys(CHECKED_LISTS)) if (initial[id] && !all[id]) values[id] = NONE;
  return cleanValues(values);
}

/**
 * What the form sends, the one source for the list of changes and the queue: without contact data in the texts, and
 * without a name or contact that is published already, also when it was removed and entered again. Returns
 * `{ values, fields, problems }`: `fields` are the values as the check reads them.
 */
function contributionNow() {
  const { values } = withoutContacts(changedValues(), current.site?.texts);
  const read = () => readValues(values, new Date(), current.site);
  const { fields } = read().contribution;
  for (const [name, { keyOf, removals, typed }] of Object.entries(KEPT_LISTS)) {
    const [added] = fields[name]?.added ?? [];
    if (!typed || !added || !keysOf(name).includes(keyOf(added))) continue;
    for (const id of typed) delete values[id];
    values[removals] = changesOf([], removedOf(name).filter((key) => key !== keyOf(added)), []);
  }
  const { contribution, problems } = read();
  return { values: cleanValues(values), fields: contribution.fields, problems: [...problems, ...contactProblems(contribution.fields)] };
}

const isTranslationUnchanged = () => Boolean(current.translation) && textIn(TRANSLATION) === cleanValues({ [TRANSLATION]: current.translation.text })[TRANSLATION];

/** What stands in the way of sending the form as it is now. */
function problemsNow() {
  const { fields, problems: found } = contributionNow();
  // That nothing is changed the list says itself.
  const isUnchanged = ({ field }) => field === "site-name" && current.action === "correct" && control(field).value.trim() === (current.site.name ?? "");
  const problems = found.filter((problem) => !isUnchanged(problem)).map((problem) => ({ field: problem.field, text: problemText(problem) }));
  const add = (problem) => problems.push({ field: problem.field, text: problemText(problem) });
  if (isTranslationUnchanged()) problems.push({ field: TRANSLATION, text: t("Nothing is changed yet.") });
  if (current.action === "correct" && lacksRules(fields, current.site)) add(RULES_PROBLEM);
  const isFarLanding = (id) => {
    const site = landingIdsOf(current.site).includes(id) ? undefined : landingOf(id);
    return site && distanceToForm(site) > MAX_LANDING_METRES;
  };
  const wrongParking = parkings.find((row) => row.input && parkingText(row) && !readPosition(parkingText(row)));
  if (wrongParking) {
    const text = problemText(problemOf("place-parking", "“{label}” cannot be read.", ...positionProblem(parkingText(wrongParking))));
    problems.unshift({ field: "place-parking", text });
  }
  if (hasPlaceFields(current) && landingIds.some(isFarLanding)) add(FAR_LANDING_PROBLEM);
  if (hasPlaceFields(current) && filledTexts().length > 0 && !control("text-language").value) {
    problems.push({ field: "text-language", text: t("Choose the language of your texts.") });
  }
  for (const { id } of foundTexts()) problems.push({ field: id, text: t("“{label}” has something that looks like a contact or a name. Choose below it what to do.", { label: nameOfField(id) }) });
  return problems;
}

const describedBy = (element) => (element.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);

/** Takes the message away from a field. */
function removeProblem(id) {
  byId(`problem-${id}`)?.remove();
  const element = byId(id);
  if (!element) return;
  element.removeAttribute("aria-invalid");
  const others = describedBy(element).filter((it) => it !== `problem-${id}`);
  if (others.length > 0) element.setAttribute("aria-describedby", others.join(" "));
  else element.removeAttribute("aria-describedby");
}

/** The message at a field, a new one or other words for the one that is there. */
function setProblem(id, text) {
  const shown = byId(`problem-${id}`);
  if (shown) {
    if (shown.textContent !== text) shown.textContent = text;
    return;
  }
  const element = byId(id);
  element.setAttribute("aria-invalid", "true");
  element.closest(".field").append(make("p", { className: "problem", id: `problem-${id}` }, text));
  element.setAttribute("aria-describedby", [...describedBy(element), `problem-${id}`].join(" "));
}

/** The fields whose problems are followed, by their ids. */
let saidProblems = [];

/**
 * After a change: what is solved goes away. What is new is said when the person goes on. Only that of a box comes back at once
 * when it is empty again; in a field it would come while the person still types.
 */
function updateProblems() {
  if (!current || saidProblems.length === 0) return;
  const now = new Map(problemsNow().map(({ field, text }) => [field, text]));
  for (const id of saidProblems) {
    if (now.has(id)) setProblem(id, now.get(id));
    else removeProblem(id);
  }
  saidProblems = saidProblems.filter((id) => now.has(id) || byId(id)?.type === "checkbox");
}

/** Each problem stands at its field, and the first of them gets the focus. */
function showProblems(problems) {
  for (const id of saidProblems) removeProblem(id);
  const shown = new Map(problems.map(({ field, text }) => [field, text]));
  saidProblems = [...shown.keys()];
  for (const [id, text] of shown) setProblem(id, text);
  if (saidProblems.length > 0) byId(saidProblems[0]).focus();
}

// --- The parts of the form: the list, one topic at a time, the check ---

/** The name of a landing place with its distance from the launch, and where a new one is: others close to it can have the same name. */
function landingText(id, launch) {
  const site = landingOf(id);
  if (!site) return id;
  const text = launch.lat === undefined ? landingName(site) : `${landingName(site)}, ${distanceText(map.distance(launch, site))}`;
  return site.isNew ? `${text} (${id})` : text;
}

/** Each topic in the words of the form: its name, its value as text, and how that is shown. The free texts have `rowOfText`. */
const TOPICS = {
  "site-name": [t("Name"), ({ name }) => name],
  position: [t("Position"), (place) => (place.lat === undefined ? "" : positionText(place))],
  sports: [t("Sports"), ({ sports }) => namesFrom(SPORT_NAMES, sports)],
  "launch-type": [t("How to launch"), ({ launchBy }) => namesFrom(METHOD_NAMES, launchBy)],
  wind: [t("Wind"), (place) => windText(place.wind), (place) => windRose(place.wind, { isSmall: true })],
  "place-status": [STATUS_QUESTIONS, ({ status }) => STATUS_NAMES[status]],
  "place-landings": [t("Landing place"), ({ landings, lat, lon }) => landings?.map(({ id }) => landingText(id, { lat, lon })).join("; ")],
  "place-access-by": [t("How to get there"), ({ accessBy }) => namesFrom(ACCESS_NAMES, accessBy)],
  "place-parking": [t("Parking"), ({ parking }) => parking?.map(positionText).join("; ")],
  "place-contact": [t("Whom to ask before flying"), ({ contacts }) => contacts?.map(contactText).join("; ")],
  "other-name": [t("Another name"), ({ otherNames }) => otherNames?.map(otherNameText).join("; ")],
  altitude: [t("Altitude"), ({ elevation }) => (elevation === undefined ? "" : metresText(elevation))],
  country: [t("Country"), ({ country }) => country && countryNames.of(country)],
  "place-official": [t("Is it an official place?"), (place) => ({ yes: t("Yes"), no: t("No") })[officialOf(place)]],
  "place-surface": [t("Surface"), ({ surface }) => namesFrom(SURFACE_NAMES, surface)],
  "place-amenities": [t("What is there"), ({ amenities }) => namesFrom(AMENITY_NAMES, amenities)],
  "place-radio": [t("Radio"), ({ radio }) => radio?.map(channelText).join("; ")],
  "pilot-level": [t("Pilot level"), ({ level }) => level?.map(levelName).join("; ")],
};
const topicLabel = (topic) => (TOPICS[topic] ? (TOPICS[topic][0][current.kind] ?? TOPICS[topic][0]) : nameOfField(topic));

/**
 * What the form has about each topic, as `{ topic, label, isGiven, isChanged, before, after, note, hints }`: `before` and `after`
 * are texts or elements, empty when there is nothing, and `note` says in short what has changed. What is changed the values say
 * that are sent, never those texts: two places can have the same name. A contact in it is published
 * already, or has its consent; it is only shown here, not kept.
 */
function rowsNow() {
  const { kind, site, translation } = current;
  const { values, fields, problems } = contributionNow();
  if (translation) {
    return [{ topic: TRANSLATION, label: translationLabel(translation), isGiven: true, isChanged: !isTranslationUnchanged(), before: translation.text, after: values[TRANSLATION], hints: [] }];
  }
  const sent = changedTopics(values);
  const unread = new Set(problems.map(({ field }) => topicOfField(field)));
  const place = site ?? { id: "" };
  const next = placeAfter(place, fields, landingIds);
  return topicsFor(kind).filter((topic) => topic !== "country" || countryField()).map((topic) => {
    if (Object.hasOwn(TEXT_TOPICS, topic)) return rowOfText(topic, values[topic]);
    const [, textOf, show = textOf] = TOPICS[topic];
    const [before, after] = [place, next].map((it) => textOf(it) || "");
    const isChanged = sent.has(topic) && (before !== after || !unread.has(topic));
    const note = topic === "wind" && before ? windChanges(place.wind, next.wind) : before && `${t("Before")}: ${before}`;
    return { topic, label: topicLabel(topic), isGiven: Boolean(before || after), isChanged, before: before && show(place), after: after && show(next), note: isChanged ? note : "", hints: topic === "wind" && note ? [note] : [] };
  });
}

/** The same for a free text: the published ones are many, and most often a new one comes beside them. */
function rowOfText(topic, text) {
  const { site } = current;
  const label = nameOfField(topic);
  const texts = publishedTexts(topic, site);
  if (!filledTexts().includes(topic)) return { topic, label, isGiven: texts.length > 0, isChanged: false, before: "", after: make("span", {}, ...texts.map(textLine)), hints: [] };
  const { value: lang } = control("text-language");
  const old = replacedBy(topic);
  const stays = texts.filter((entry) => !old.includes(entry));
  const hints = [
    lang && old.some((entry) => !isSameLanguage(entry.lang, lang)) && t("The language of the published text was not known. Now it is {language}.", { language: languageName(lang) }),
    stays.length > 0 && staysText(stays, old.length > 0),
  ].filter(Boolean);
  const before = old.map((entry) => entry.text).join("\n\n");
  return { topic, label: lang ? `${label} (${languageName(lang)})` : label, isGiven: true, isChanged: true, before, after: text, note: before ? `${t("Before")}: ${before}` : hints[0], hints };
}
const textLine = ({ source, sources = [source], lang, text }) =>
  make("span", { className: "text-line" }, make("span", { className: "origin" }, `${[sources.join(", "), isLanguageKnown(lang) && languageName(lang)].filter(Boolean).join(", ")}: `), make("span", { dir: "auto" }, text));

/** Which published texts stay beside a new one; `isOther`: another one is replaced. */
function staysText(stays, isOther) {
  const languages = languagesOf(stays);
  if (isOther) return stays.length > 1 ? t("The other published texts stay ({languages}).", { languages }) : t("The other published text stays ({languages}).", { languages });
  return stays.length > 1 ? t("The published texts stay ({languages}).", { languages }) : t("The published text stays ({languages}).", { languages });
}

/** A new place needs some of its topics, and a translation is the whole contribution. */
const canUndo = (topic) => topic !== TRANSLATION && (current.action === "correct" || !["site-name", "position", "sports", "country"].includes(topic));
function undoButton({ topic, label }) {
  const button = actionButton(t("Undo"), () => {
    if (current.question === topic) {
      holdPlace(topic, () => {
        undo(topic);
        setQuestion();
      });
      buttonOf(topic).focus();
      return;
    }
    undo(topic);
    // Without a change there is nothing to check.
    if (current.part === "check" && current.action === "correct" && !rowsNow().some(({ isChanged }) => isChanged)) history.back();
    else byId("task-title").focus({ preventScroll: true });
  }, "link");
  button.setAttribute("aria-label", `${t("Undo")}: ${label}`);
  return button;
}

/** The topics that are answered by ticking or with one short entry: in the list they open below their button. */
const QUESTIONS = ["sports", "launch-type", "place-status", "place-access-by", "altitude", "place-official", "place-surface", "place-amenities", "pilot-level"];
const buttonOf = (topic) => form.querySelector(`[data-row="${topic}"]`);
function topicButton(topic, text, className) {
  const isQuestion = QUESTIONS.includes(topic);
  const button = actionButton(text, () => {
    if (!isReadable()) return;
    if (isQuestion) toggleQuestion(topic);
    else openPart(topic);
  }, className);
  button.dataset.row = topic;
  if (isQuestion) {
    button.setAttribute("aria-expanded", current.question === topic);
    button.setAttribute("aria-controls", "fields");
  }
  return button;
}

/** Does something that changes the list, and keeps the button of a topic where it is on the screen. */
function holdPlace(topic, change) {
  const { top } = buttonOf(topic).getBoundingClientRect();
  change();
  scrollBy(0, buttonOf(topic).getBoundingClientRect().top - top);
}

/** Opens a question in the list, or none; the one that was open is left. */
function setQuestion(topic) {
  byId("notice").replaceChildren();
  leavePart();
  current.question = topic;
  saveStep();
  showRows();
}

/** Whether the open question can be left. What is wrong in it is said at its field first, so nothing that was typed is lost. */
function isReadable() {
  const problems = current.question ? problemsNow().filter((problem) => topicOfProblem(problem) === current.question) : [];
  if (problems.length > 0) showProblems(problems);
  return problems.length === 0;
}

function toggleQuestion(topic) {
  const isOpen = current.question === topic;
  holdPlace(topic, () => setQuestion(isOpen ? undefined : topic));
  const button = buttonOf(topic);
  button.focus({ preventScroll: true });
  if (isOpen) return;
  if (TYPED_TOPICS.includes(topic)) byId(topic).focus({ preventScroll: true });
  // All of the question is in view if there is room, and its button in any case.
  for (const element of [button.nextElementSibling, button]) element.scrollIntoView({ block: "nearest" });
}

/**
 * Puts the topics into the list. The item of the open question stays as it is until the question is closed: so nothing moves while
 * the person ticks, and the focus stays. The fields are there only once, so they go into that item and back.
 */
function showList(rows) {
  const { question } = current;
  const fields = byId("fields");
  let open = fields.closest("li");
  if (open && !(question && open.contains(buttonOf(question)))) {
    byId("list").after(fields);
    open = null;
  }
  if (current.part !== "list") return;
  fields.hidden = !question;
  const { scrollY } = window;
  const heldTop = open && buttonOf(question).getBoundingClientRect().top;
  const isMissing = ({ topic, isGiven }) => (open && topic === question ? open.parentElement === byId("missing-list") : !isGiven);
  const missing = rows.filter(isMissing);
  byId("missing").hidden = missing.length === 0;
  for (const [list, items, itemOf] of [
    [byId("rows"), rows.filter((row) => !isMissing(row)), rowItem],
    [byId("missing-list"), missing, ({ topic, label }) => make("li", {}, topicButton(topic, label))],
  ]) {
    const all = items.map((row) => (open && row.topic === question ? open : itemOf(row)));
    const at = all.indexOf(open);
    for (const item of [...list.children]) if (item !== open) item.remove();
    if (at >= 0) open.before(...all.slice(0, at));
    list.append(...all.slice(at + 1));
  }
  const row = question && rows.find(({ topic }) => topic === question);
  if (row) {
    if (!open) buttonOf(question).after(make("div", { className: "question" }, fields, undoButton(row)));
    for (const group of form.querySelectorAll("[data-topic]")) group.hidden = group.dataset.topic !== question;
    fields.nextElementSibling.hidden = !row.isChanged || !canUndo(question);
  }
  // While the items were replaced, the browser has scrolled the page; and a row can have come above the open question.
  if (open) scrollBy(0, buttonOf(question).getBoundingClientRect().top - heldTop);
  else if (window.scrollY !== scrollY) scrollTo(0, scrollY);
}

/** A topic in the list: what is published or, marked, what the person has made of it. */
function rowItem(row) {
  const { topic, label, isChanged, before, after, note } = row;
  const isMarked = isChanged && current.action === "correct";
  const button = topicButton(topic, "", "open");
  button.append(
    make("span", { className: "label" }, label, isMarked ? make("strong", { className: "tag" }, before ? t("Changed") : t("Added")) : ""),
    make("span", { className: isChanged ? "value text-line" : "value", dir: "auto" }, after || t("not given")),
    isMarked && note ? make("span", { className: "was text-line" }, note) : "",
  );
  return make("li", { className: isMarked ? "changed" : "" }, button, isMarked && topic !== current.question ? undoButton(row) : "");
}

/** Two versions of a text with the words that differ marked. A line break that has changed shows a sign, else nobody sees it. */
function markedTexts(before, after) {
  const sides = textDiff(before, after);
  const show = (parts, name) => make("div", {}, ...parts.map(({ text, isChanged }) => (isChanged ? make(name, {}, text.replaceAll("\n", "↵\n")) : text)));
  return [show(sides.before, "del"), show(sides.after, "ins")];
}
/** A change as it was and as it will be; of a new place only what is given. */
function changeItem(row, hasActions) {
  const { topic, label, before, after, hints } = row;
  const line = (className, name, value) => make("div", { className: `change ${className}` }, make("span", { className: "when" }, name), make("div", { dir: "auto" }, value || t("not given")));
  const [was, is] = typeof before === "string" && typeof after === "string" && before && after ? markedTexts(before, after) : [before, after];
  const values = current.action === "add" ? [make("div", { className: "given", dir: "auto" }, after)]
    : before ? [line("before", t("Before"), was), line("after", t("After"), is)] : [line("after", t("Added"), after)];
  const item = make("li", {}, make("strong", {}, label), ...values, ...hints.map((hint) => make("p", { className: "hint" }, hint)));
  if (!hasActions) return item;
  const change = actionButton(t("Change"), () => openPart(topic), "link");
  change.dataset.row = topic;
  change.setAttribute("aria-label", `${t("Change")}: ${label}`);
  item.append(make("div", { className: "acts" }, change, canUndo(topic) ? undoButton(row) : ""));
  return item;
}
/** The changes for the last look at them, before or after they are sent. A place that is gone has none. */
const changeItems = (hasActions) => rowsNow().filter(({ isChanged }) => isChanged).map((row) => changeItem(row, hasActions));

/** The topics with a field to type in: it gets the focus. */
const TYPED_TOPICS = ["site-name", "altitude", ...Object.keys(TEXT_TOPICS)];

const isRequired = (id) => current.action !== "translate" && (id === "observed" || current.action !== "add");

/** The topic that is asked for now, on a page of its own or in the list. */
const openTopic = () => current.question ?? topicsIn(current.part)[0];

/** What the open part shows of the form as it is now, and what the bar below it says. */
function showRows() {
  const { action, kind, part, isFirst } = current;
  byId("form-notice").textContent = noticeNow();
  const rows = action === "gone" ? [] : rowsNow();
  const count = rows.filter(({ isChanged }) => isChanged).length;
  // A list that is made anew loses the focus.
  const focused = document.activeElement?.dataset.row;
  showList(rows);
  if (part === "check") byId("change-list").replaceChildren(...changeItems(true));
  if (focused) buttonOf(focused)?.focus({ preventScroll: true });

  const [topic] = topicsIn(part);
  const shown = openTopic();
  const row = rows.find((it) => it.topic === shown);
  const isEmptied = action === "correct" && row && !row.isChanged && Object.keys(formChanges()).some((name) => topicOfEntry(name) === shown);
  byId("empty-said").textContent = isEmptied && !problemsNow().some(({ field }) => topicOfField(field) === shown) ? t("An empty field changes nothing: what is published stays.") : "";
  byId("observed").parentElement.classList.toggle("is-empty", byId("observed").value === "");
  const needed = ["observed", "basis"].filter((id) => isRequired(id) && !byId(id).value.trim());
  const nothing = t("Nothing is sent yet.");
  const text = topic ? "" : part === "check" ? (needed.length > 0 ? t("Still needed: {names}", { names: needed.map(nameOfField).join(", ") }) : lacksContactNow() ? NO_CONTACT : nothing)
    : action === "add" ? nothing : count > 0 ? plural(count, "{count} change", "{count} changes") : t("Nothing is changed yet.");
  const said = byId(part === "check" ? "send-count" : "form-count");
  if (said.textContent !== text) said.textContent = text;
  byId("cancel").hidden = part !== "list" && current.depth > 0;
  // In the first way the landing place is the one question that is most often left out.
  const canSkip = isFirst && part === "place-landings" && landingIds.length === 0;
  byId("next").textContent = canSkip ? t("Skip") : isFirst && nextPart(current, kind) !== "check" ? (nextPart(current, kind) === "wind" ? t("Next: the wind") : t("Next")) : part === "list" || isFirst ? t("Check") : t("Done");
  byId("next").classList.toggle("primary", !canSkip);
  byId("undo").hidden = isFirst || !topic || !row?.isChanged || !canUndo(topic);
  byId("next").hidden = part === "list" && action === "correct" && count === 0;
}

const STEP_NAMES = { "sign-in": t("Sign in"), change: t("Change"), check: t("Check") };
function showSteps({ action, part, hasSignIn }) {
  byId("steps").hidden = false;
  byId("steps").replaceChildren(...stepsOf(action, part, { hasSignIn }).map(([name, state]) => {
    const item = make("li", { className: state }, make("span", {}, name === "change" && action === "add" ? t("Fill in") : STEP_NAMES[name]));
    if (state === "now") item.setAttribute("aria-current", "step");
    return item;
  }));
}

const formTitle = () => titleOf(current, current.site && nameOf(current.site));
/** What the person has to know wherever they are: that the browser has not kept the contact, until it is given again. */
const noticeNow = () => (lacksContactNow() ? NO_CONTACT : current.notice);
const NO_CONTACT = t("The contact was not kept. Give or remove it once more.");
const lacksContactNow = () => current.lacksContact && !hasContact();

/** A marker moves only while the form asks where it is: elsewhere a change would go unseen. */
function updateDragging() {
  const { part } = current;
  placeMarker?.dragging?.[isPlacedIn("position", part) ? "enable" : "disable"]();
  for (const { marker, input } of parkings) if (input) marker?.dragging[isPlacedIn("place-parking", part) ? "enable" : "disable"]();
}

/** Most places have one name: among the first questions a button opens the fields for another. */
function showOtherName() {
  const isFirst = current.part === BASICS;
  const isOpen = current.hasOtherName || control("other-name").value.trim() !== "";
  if (isFirst) for (const group of form.querySelectorAll('[data-topic="other-name"]')) group.hidden = !isOpen;
  byId("name-more").hidden = !isFirst || isOpen;
  byId("name-hint-more").hidden = isFirst;
}
byId("name-more").addEventListener("click", () => {
  current.hasOtherName = true;
  showOtherName();
  control("other-name").focus();
});

/** Shows the part of the form that is current. `from` is the topic from which the person comes back to it. */
function showPart(from) {
  byId("task-title").textContent = formTitle();
  // A form that comes back from the history may have no choice of a country any more, or not know it yet.
  if (current.part === "country" && !countryField()) current.part = "list";
  const { action, part, isFirst } = current;
  updateDragging();
  if (part === RING) {
    const { lat, lon, isLocked } = current.ring;
    showLandings();
    showRing({ isLanding: true, isLocked }, { lat, lon });
    return;
  }
  today();
  const topics = topicsIn(part);
  const isTopic = topics.length > 0;
  if (isTopic && part !== BASICS && !(part === TRANSLATION && isFirst)) byId("task-title").textContent = part === "place-landings" ? t("Where do you land?") : topicLabel(part);
  byId("task-back").hidden = false;
  showSteps(current);
  byId("steps").hidden = isTopic && !isFirst;
  for (const group of form.querySelectorAll("[data-topic]")) group.hidden = !group.dataset.topic.split(" ").some((topic) => topics.includes(topic));
  showOtherName();
  form.dataset.part = isTopic && part !== BASICS ? "topic" : part;
  byId("fields").hidden = !isTopic;
  byId("list").hidden = part !== "list";
  byId("check").hidden = part !== "check";
  // In the check the button is below the account. Enter in the date must not send.
  form.querySelector(".bar").hidden = byId("next").disabled = part === "check";
  for (const id of ["observed", "basis"]) byId(id).closest(".field").hidden = action === "translate";
  const intro = {
    [TRANSLATION]: t("The original stays as it is."),
    list: action === "add" ? t("Tap what you know more about.") : t("Tap what is wrong. Only your changes are sent."),
    check: action === "gone" ? t("Say when you saw it and what has changed, for example that the place is overgrown or built over.") : "",
  }[part] ?? "";
  byId("form-intro").textContent = intro;
  byId("form-place").hidden = part !== BASICS;
  if (part === BASICS) byId("form-place").querySelector("span").textContent = t("At {position}", { position: positionText(formPlace()) });
  // On a slow connection it comes only when the person has gone on: it is seen at the latest before sending.
  byId("near").hidden = action === "translate" || !(action === "gone" ? ["check"] : [BASICS, "check"]).includes(part);
  byId("change-title").textContent = action === "gone" ? "" : action === "add" ? t("What you add") : t("What you change");
  showRows();
  if (part === "check") openSending();
  show("form", byId("task-title"));
  showOtherTexts();
  if (placeMarker && MAP_PARTS.includes(part)) map.panTo(placeMarker.getLatLng(), { animate: false });
  if (part === "place-landings") {
    if (landingIds.length === 0) openChoice();
    else showLandings({ reach: CLOSE_METRES });
  }
  const row = !isTopic && from && form.querySelector(`[data-row="${from}"]`);
  if (row) {
    row.focus({ preventScroll: true });
    if (row.getBoundingClientRect().bottom > innerHeight * 0.8) row.scrollIntoView({ block: "center" });
  } else if (isTopic) {
    const field = topics[0] === "place-contact" ? "contact-note" : topics[0];
    if ([...TYPED_TOPICS, "contact-note"].includes(field) && !from) byId(field).focus({ preventScroll: true });
  }
}

/** Opens a part of the form: one entry more in the history, so Back closes it. */
function openPart(part, isFirst = false, ring) {
  byId("notice").replaceChildren();
  leavePart();
  current.question = undefined;
  saveStep();
  Object.assign(current, { part, isFirst, depth: current.depth + 1, ring });
  step += 1;
  history.pushState(...currentStep());
  showPart();
}

/** A part is left, perhaps by Back: what cannot be used or changes nothing is as it was published. */
function leavePart() {
  placing.end();
  pick?.stop?.();
  closeChoice();
  showProblems([]);
  const topic = openTopic();
  if (!topic || current.action !== "correct" || rowsNow().find((row) => row.topic === topic)?.isChanged) return;
  if (!Object.keys(formChanges()).some((name) => topicOfEntry(name) === topic)) return;
  const problem = problemsNow().find(({ field }) => topicOfField(field) === topic && field !== "place-rules");
  if (problem) notify(problem.text);
  undo(topic);
}

/** The topic in which a problem is solved; undefined for the date and the reason, which the check asks for. */
const topicOfProblem = ({ field }) => (field === "text-language" ? (Object.hasOwn(TEXT_TOPICS, current.part) && textIn(current.part) ? current.part : filledTexts()[0]) : topicOfField(field));

/** The main button: what is wrong in this part is said first. Returns true when it is the check and can be sent. */
function goOn() {
  const { part, kind, isFirst } = current;
  const topics = topicsIn(part);
  const isTopic = topics.length > 0;
  askAbout(isTopic ? topics : TEXT_FIELDS);
  // That a permission has no rules yet is said when the person goes on from the list.
  const isHere = (problem) => topics.includes(topicOfProblem(problem)) && !(problem.field === "place-rules" && textIn("place-rules") === "");
  const found = problemsNow();
  const problems = isTopic ? found.filter(isHere) : found.filter((problem) => part === "check" || topicOfProblem(problem));
  const others = isTopic ? [] : problems.map(topicOfProblem).filter(Boolean);
  const elsewhere = others.find((topic) => topic === current.question) ?? others[0];
  if (elsewhere) {
    if (part !== "list" || !QUESTIONS.includes(elsewhere)) openPart(elsewhere);
    else if (elsewhere !== current.question) setQuestion(elsewhere);
    askAbout(TEXT_FIELDS);
    showProblems(problems.filter((problem) => topicOfProblem(problem) === elsewhere));
    return false;
  }
  if (part !== "list") showProblems(problems);
  if (problems.length > 0) return false;
  if (part === "check") return true;
  if (part === "country" && countryField()?.isSuggested) {
    chooseCountry();
    refresh();
  }
  const next = nextPart(current, kind);
  if (next) openPart(next, isFirst && !["list", "check"].includes(next));
  else history.back();
  return false;
}

/** Something has changed. The promise ends when the landing places are shown anew. */
function changed() {
  updateProblems();
  refresh();
  updateCountry();
  updateNear();
  return showLandings();
}

form.addEventListener("input", ({ target }) => {
  if (target === control("country")) chooseCountry();
  if (CONTACT_FIELDS.includes(target.id)) {
    // The consent was for the contact that stood here before.
    byId("contact-consent").checked = false;
    showContactBox();
  }
  updateProblems();
  refresh();
});
/** Enter in a question of the list is done with it, not with the whole list. */
byId("fields").addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !current.question || !event.target.matches("input")) return;
  event.preventDefault();
  buttonOf(current.question).click();
});
control("position").addEventListener("change", () => {
  // Written in another way, or as the link of a map, it is shown as it is sent.
  control("position").value = plainPosition(control("position").value);
  const place = readPosition(control("position").value);
  if (!place) return;
  placeMarker?.setLatLng([place.lat, place.lon]);
  map.panTo([place.lat, place.lon]);
  updateCountry();
  updateNear();
  showLandings();
});
byId("cancel").addEventListener("click", leave);
byId("undo").addEventListener("click", () => {
  undo(current.part);
  byId("task-title").focus({ preventScroll: true });
});
/** As Back of the browser: what would be lost keeps the form open. */
byId("task-back").addEventListener("click", () => ({ part: () => history.back(), stay: sayStillOpen, leave })[wayBack(current?.depth, () => isLostByLeaving())]());
byId("form-place").querySelector("button").addEventListener("click", () => openPart("position"));
/** The day of now: the page can be open for days. */
const today = () => (control("observed").max = new Date().toLocaleDateString("sv"));
byId("today").addEventListener("click", () => {
  byId("observed").value = today();
  changed();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  goOn();
});

/** The account stands below the check, with the button that sends. */
function openSending() {
  const about = current;
  const { action, kind, site, draftId, start: { lat, lon }, text, into } = about;
  // “Send” is where the button was that has led here.
  changedAt = performance.now();
  keepDraft({ isPrepared: true });
  showNext(about, contributionNow().values);
  if (!account) {
    byId("send-state").textContent = t("Loading …");
    byId("send-bar").hidden = true;
  }
  const ask = { action, kind, id: site?.id, lat, lon, draftId, part: "check", text, into };
  tellAccount(() => {
    if (current === about && isInCheck()) account.prepare({ ask, hasContact, contributionToSend });
  }, "form");
}

/** For account.js after a press of “Send”: `{ values, title }`, or undefined when something is wrong with it, which is said then. */
function contributionToSend() {
  if (!goOn()) return undefined;
  // What is sent is what the person has seen.
  const seen = byId("change-list").textContent;
  showRows();
  if (byId("change-list").textContent !== seen) {
    notify(t("The list of changes is new. Look at it, then press “Send” again."));
    return undefined;
  }
  const { action, kind, site } = current;
  const { values } = contributionNow();
  keepDraft({ isPrepared: true });
  const changes = changeItems(false);
  byId("sent-list").replaceChildren(...changes);
  byId("sent-list").previousElementSibling.hidden = changes.length === 0;
  // A change can have been taken back here.
  if (action !== "gone") showNext(current, values);
  return { values, title: `${ACTIONS[action](kind)}: ${values["site-name"] ?? site?.name ?? site?.id ?? values.position}` };
}

/** account.js has sent it: the form is done, and the map is free for the next place. */
function onSent() {
  const { depth, site } = current;
  // The title says that it is done.
  byId("steps").hidden = true;
  byId("task-back").hidden = true;
  forgetDraft();
  showNear();
  reset();
  show("send", byId("task-title"));
  byId("send-next").hidden = false;
  endEntries(depth, () => {
    opened = site ? stepOf(site) : null;
    isFormStep = false;
    saveStep();
  });
}
byId("another").addEventListener("click", goToStart);
/** The list of account.js is at the end of the panel. */
function openContributions() {
  goToStart();
  byId("contributions").open = true;
  const title = byId("contributions").querySelector("summary");
  title.focus({ preventScroll: true });
  title.scrollIntoView({ block: "start" });
}
byId("sent-where").append(...parts("What becomes of it is under {own:Your contributions}, and after processing also {github:on GitHub}.", {
  own: (text) => actionButton(text, openContributions, "link"),
  github: (text) => make("a", { href: "https://github.com/open-paragliding/launch-sites/pulls", target: "_blank", rel: "noopener" }, text),
}));
/** One more contribution, of its own. */
byId("add-more").addEventListener("click", () => {
  goToStart();
  startPlacing();
});
byId("add-place").addEventListener("click", () => startPlacing());
byId("placing-cancel").addEventListener("click", () => {
  // The history goes back a little later: a second press would leave more than the ring.
  if (!placing.isOn()) return;
  placing.end();
  if (current) history.back();
  else leave();
});

async function copy(text, result) {
  try {
    await navigator.clipboard.writeText(text);
    result.textContent = t("Copied");
  } catch {
    // Without the right to the clipboard the person copies it by hand.
    const area = make("textarea", { value: text, readOnly: true, rows: 3 });
    area.setAttribute("aria-label", t("The text to copy"));
    result.replaceChildren(t("Copy this text:"), area);
    area.select();
  }
}

// --- Start ---

for (const id of Object.keys(COUNTED_RESTS)) {
  byId(id).after(make("p", { className: "hint count", id: `count-${id}` }));
  byId(id).setAttribute("aria-describedby", [...describedBy(byId(id)), `count-${id}`].join(" "));
}
// Above the field, where the keyboard of a phone does not cover it.
for (const id of Object.keys(TEXT_TOPICS)) {
  const way = parts("Phone numbers and names go into the {link:contact}.", { link: (text) => actionButton(text, openContact, "link") });
  byId(id).before(make("p", { className: "hint", id: `contact-way-${id}` }, ...way));
  byId(id).setAttribute("aria-describedby", [`contact-way-${id}`, ...describedBy(byId(id))].join(" "));
}
for (const id of LANGUAGE_FIELDS) {
  const english = languageName(RECOMMENDED_LANGUAGE);
  const names = LANGUAGES.map((code) => [code, code === RECOMMENDED_LANGUAGE && id === "text-language" ? t("{language} (recommended)", { language: english }) : languageName(code)]);
  // The language of the page, those of the browser and English are at hand, above all others.
  const near = [...new Set([PAGE_LANGUAGE, ...navigator.languages.map(codeOf).filter(Boolean), RECOMMENDED_LANGUAGE])];
  const others = names.filter(([code]) => !near.includes(code)).sort(([, a], [, b]) => a.localeCompare(b, LANGUAGE));
  const optionOf = ([value, text]) => make("option", { value }, text);
  control(id).append(
    make("option", { value: "", hidden: true }, t("Choose the language")),
    ...near.map((code) => optionOf(names.find(([value]) => value === code))),
    make("hr"),
    ...others.map(optionOf),
  );
}
const optionsOf = (names) => Object.entries(names).map(([value, text]) => make("option", { value }, text));
byId("place-status").append(...Object.entries(STATUS_NAMES).map(([value, text]) =>
  make("label", { className: "check" }, make("input", { type: "radio", name: "place-status", value }), text)));
control("contact-role").append(...optionsOf(ROLE_NAMES));
byId("radio-use").append(...optionsOf(USE_NAMES));
for (const [id, [name, texts]] of Object.entries(CHECKED_LISTS)) {
  byId(`${id}-list`).append(...Object.entries(texts).map(([value, text]) =>
    make("label", { className: "check" }, make("input", { type: "checkbox", name, value }), text)));
}
// For account.js, which asks for it once, and then only names it at the button.
for (const id of ["consent", "agreed"]) showStatement(id, CONSENT);
byId("terms").append(...withLinks(t("You send it under CC BY-SA 4.0 or ODbL 1.0.")));
// Each view says itself where the page begins.
history.scrollRestoration = "manual";
showDrafts();
// Without an address of its own the first entry remembers its view; a link to a place says itself where the map goes.
if (!Number.isInteger(history.state?.step)) history.replaceState({ step, view: readAddress(location.hash).id ? undefined : currentView() }, "");
/** What the link of an e-mail or of another language names, unless the history knows what was open. */
const link = askOfLink(new URLSearchParams(location.search), currentView());
const linked = isEmailLink() || !(history.state.ask || history.state.form) ? link : undefined;
if (link && !isEmailLink()) cleanAddress();
if (linked) openPressed({ ...linked, isFromLink: true });
else if (!isEmailLink() && (readAddress(location.hash).id || history.state.opened)) restoreStep();
updateMap();
// The page is there. What signing in needs comes beside it: no file of it can hold back or stop the map.
accountStart = loadAccount();
