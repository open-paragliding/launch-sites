// The page for contributions: choose a launch, a landing place or a new place on the map, fill in the form, open the filled
// issue form of GitHub. Everything that comes from the data files gets into the page as text, never as markup.

import { ACCESS_WAYS, ACTIONS, AMENITIES, asText, cleanValues, CONSENT, consentFor, CONTACT_ROLES, contactKey, COUNTRIES, DIRECTIONS, FAR_LANDING_PROBLEM, FIELDS, FORMAT, issueText, issueUrl, isLandingId, KINDS, labelOf, lacksRules, LAUNCH_METHODS, levelText, MAX_LANDING_METRES, LEVELS, NONE, OFFICIAL, POSITION_HINT, RADIO_USES, radioText, readPosition, readValues, RULES_PROBLEM, STATUSES, SURFACES } from "./form.js";

const L = globalThis.L;
const ROOT = new URL("../", import.meta.url);
/** The parts of the sets on the map: `kind` is the list in the manifest and in a tile. Those with one title share a switch. */
const LAYERS = [
  { id: "combined-by-sa", kind: "launches", title: "Launches", color: "--launch" },
  { id: "osm", kind: "launches", title: "Launches of OpenStreetMap", color: "--launch-osm" },
  { id: "combined-by-sa", kind: "landings", title: "Landing places", color: "--landing" },
  { id: "osm", kind: "landings", title: "Landing places", color: "--landing" },
];
/** From this zoom on the launches or landing places are loaded. */
const MIN_ZOOMS = { launches: 7, landings: 10 };
/** From this zoom on a tap is exact enough for a place. */
const PLACE_ZOOM = 13;
const LISTS = { launch: "launches", landing: "landings" };
const PLURALS = { launch: "launches", landing: "landing places" };
const NEAR_METRES = 300;
const COUNTRY_METRES = 25_000;
const CENTRE_COUNTS = { launch: 6, landing: 4 };
const MIN_ZOOM = 2;
const MAX_ZOOM = 19;
const START = { zoom: MIN_ZOOM, centre: [30, 10] };

const byId = (id) => document.getElementById(id);
/** An element with the given properties and children; texts become text nodes. */
function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children.filter((child) => child !== undefined && child !== null));
  return element;
}
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const positionText = ({ lat, lon }) => `${Number(lat.toFixed(6))}, ${Number(lon.toFixed(6))}`;
const distanceText = (metres) => (metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`);
const kindOf = ({ id }) => (isLandingId(id) ? "landing" : "launch");
/** The names of the loaded launches that lead to a landing place, by its id: most landing places have no name. */
const launchNames = new Map();
function nameOf(site) {
  if (site.name) return site.name;
  if (kindOf(site) === "launch") return "Launch without a name";
  const [launch] = launchNames.get(site.id) ?? [];
  return launch ? `Landing place of ${launch}` : "Landing place without a name";
}
const isOfOsm = (site) => site.id.startsWith("osm:");
/** In a list a place of OpenStreetMap is named as such: it is in a set of its own. */
const listedName = (site) => (isOfOsm(site) ? `${nameOf(site)} (OpenStreetMap)` : nameOf(site));
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

// --- The map, the launches and the landing places ---

/** The part of the map in an address that ends with #map=<zoom>/<lat>/<lon>; null when it is missing or wrong. */
function viewOf(hash) {
  const [, ...numbers] = /^#map=(\d{1,2}(?:\.\d{1,9})?)\/(-?\d{1,2}(?:\.\d{1,15})?)\/(-?\d{1,3}(?:\.\d{1,15})?)$/u.exec(hash) ?? [];
  const [zoom, lat, lon] = numbers.map(Number);
  if (!(zoom >= MIN_ZOOM && zoom <= MAX_ZOOM && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return { zoom: Math.round(zoom), centre: [lat, lon] };
}

const { zoom, centre } = viewOf(location.hash) ?? START;
const map = L.map("map", { worldCopyJump: true, minZoom: MIN_ZOOM, renderer: L.canvas({ tolerance: 8 }) }).setView(centre, zoom);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
/** The maps to choose from; the first one is shown at the start. */
const baseMaps = {
  Relief: L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
    maxZoom: MAX_ZOOM,
    maxNativeZoom: 17,
    attribution:
      `Map data: ${OSM_CREDIT}, SRTM | Map style: © <a href="https://opentopomap.org">OpenTopoMap</a> ` +
      '(<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC-BY-SA</a>)',
  }),
  Streets: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: MAX_ZOOM, attribution: OSM_CREDIT }),
};
baseMaps.Relief.addTo(map);
L.control.scale({ imperial: false }).addTo(map);

/** On a small screen the list of the layers would cover the map. */
const isSmall = matchMedia("(max-width: 59.99rem)").matches;
const layerControl = L.control.layers(baseMaps, null, { collapsed: isSmall, position: "bottomleft" }).addTo(map);

/** The entries of LAYERS that are published, with `manifestUrl, tiles, loads, group, sites, markers`. */
const layers = [];
/** Whether places are missing on the map because a file could not be loaded. */
let isIncomplete = false;
let isLoading = false;
let lastUpdate = 0;

async function readJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Loads the lists of the tiles. Returns whether all of them are there. */
async function loadCatalog() {
  let isComplete = true;
  const { sets } = await readJson(new URL("index.json", ROOT));
  const credits = [];
  const groups = new Map();
  for (const id of new Set(LAYERS.map((layer) => layer.id))) {
    const entry = sets.find((set) => set.id === id);
    if (!entry) continue;
    const manifestUrl = new URL(entry.formats[FORMAT], ROOT);
    const manifest = await readJson(manifestUrl).catch(() => null);
    if (!manifest) {
      isComplete = false;
      continue;
    }
    credits.push(entry.attributionShort);
    for (const layer of LAYERS.filter((it) => it.id === id)) {
      if (!groups.has(layer.title)) groups.set(layer.title, L.layerGroup().addTo(map));
      const { tiles } = manifest[layer.kind];
      layers.push({ ...layer, manifestUrl, tiles, loads: new Map(), group: groups.get(layer.title), sites: new Map(), markers: [] });
    }
  }
  byId("credits").textContent = `Launches and landing places: ${credits.join("; ")}`;
  // The launches first. The titles are our own; Leaflet takes them as markup.
  for (const { title, kind, color } of new Map(LAYERS.map((layer) => [layer.title, layer])).values()) {
    if (groups.has(title)) layerControl.addOverlay(groups.get(title), `<span class="key ${kind} ${color.slice(2)}"></span> ${title}`);
  }
  return isComplete;
}
const catalog = loadCatalog().catch(() => false);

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

async function loadTile(layer, tile) {
  const content = await readJson(new URL(tile.path, layer.manifestUrl));
  const Marker = layer.kind === "landings" ? SquareMarker : L.CircleMarker;
  for (const site of content[layer.kind]) {
    layer.sites.set(site.id, site);
    if (site.name) for (const { id } of site.landings ?? []) launchNames.set(id, [...new Set(launchNames.get(id)).add(site.name)]);
    const marker = new Marker([site.lat, site.lon], { ...markerStyle(layer), bubblingMouseEvents: false });
    marker.on("click", ({ latlng }) => {
      if (current) tapMap(latlng, site);
      else showSite(site);
    });
    marker.addTo(layer.group);
    layer.markers.push(marker);
  }
  raiseLaunches();
}

/** Some landing places are where their launch is: the launch stays on top, and the lists have both. */
function raiseLaunches() {
  for (const { kind, group, markers } of layers) {
    if (kind === "landings" && map.hasLayer(group)) for (const marker of markers) marker.bringToBack();
  }
}
map.on("overlayadd", raiseLaunches);
map.on("overlayadd overlayremove", () => showHint());

/**
 * Loads the launches and landing places of an area, or only those of some kinds. Returns whether all of them are there; a
 * file that fails is tried again the next time.
 */
async function loadArea({ south, west, north, east }, kinds = ["launches", "landings"]) {
  const hasCatalog = await catalog;
  const loads = layers.filter(({ kind }) => kinds.includes(kind)).flatMap((layer) =>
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
  return (await Promise.all(loads)).every(Boolean) && hasCatalog;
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

function siteList(entries) {
  return entries.map(({ site, distance }) => {
    const button = make("button", { type: "button" }, make("span", {}, listedName(site)), make("span", { className: "distance" }, distanceText(distance)));
    button.addEventListener("click", () => {
      map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
      showSite(site);
    });
    return make("li", {}, button);
  });
}

/** The kinds that the map has at its zoom. */
const shownKinds = () => Object.keys(MIN_ZOOMS).filter((kind) => map.getZoom() >= MIN_ZOOMS[kind]);

function showHint() {
  const lines = [];
  if (pick) lines.push(pick.hint);
  else if (picksLanding) lines.push("Tap the landing place");
  else if (current && current.action !== "gone") lines.push(`Drag the marker to move the ${KINDS[current.kind]}`);
  // Whenever launches or landing places of this view are missing on the map, the map says so.
  const textFor = (kinds) => Object.keys(LISTS).filter((kind) => kinds.includes(LISTS[kind])).map((kind) => PLURALS[kind]).join(" and ");
  const shown = shownKinds();
  const isFar = (kind) => map.getZoom() < MIN_ZOOMS[kind];
  // What the person has switched off is not missing.
  const isOn = (kind) => layers.length === 0 || layers.some((layer) => layer.kind === kind && map.hasLayer(layer.group));
  const missing = Object.keys(MIN_ZOOMS).filter((kind) => isFar(kind) && isOn(kind));
  if (missing.length > 0) lines.push(`Zoom in to see the ${textFor(missing)}`);
  if (shown.length > 0) {
    const loaded = textFor(shown);
    if (isLoading) lines.push(`Loading the ${loaded} …`);
    else if (isIncomplete) lines.push(`Some ${loaded} could not be loaded. Move the map or reload the page to try again.`);
  }
  byId("map-hint").textContent = lines.join("\n");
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
    isIncomplete = !(await loadArea(area, kinds));
  }
  // The map has moved on: the newer update shows its own state.
  if (update !== lastUpdate) return;
  isLoading = false;
  showHint();
  const { lat, lng } = map.getCenter().wrap();
  let isEmpty = true;
  for (const [kind, limit] of Object.entries(CENTRE_COUNTS)) {
    const nearest = kinds.includes(LISTS[kind]) ? sitesNear(kind, { lat, lon: lng }).slice(0, limit) : [];
    byId(`centre-${LISTS[kind]}`).replaceChildren(...siteList(nearest));
    byId(`centre-${LISTS[kind]}`).previousElementSibling.hidden = nearest.length === 0;
    if (nearest.length > 0) isEmpty = false;
  }
  byId("centre").hidden = isEmpty;
}

// --- The chosen launch, landing place or new place ---

/** What the form is about: `{ action, kind, site, initial }`. */
let current = null;
/** Whether the person looks for the landing place of a launch that was just added. */
let picksLanding = false;
/** What a tap on the map means while the form is open: `{ hint, onTap(place, site) }`; `site` is what was tapped, if any. */
let pick = null;
let placeMarker = null;

function show(id, title) {
  for (const section of ["start", "place", "form", "send"]) {
    byId(section).hidden = section !== id && !(id === "send" && section === "form");
  }
  title.focus({ preventScroll: true });
  // On a wide screen the panel is beside the map, on a phone below it. The last step comes below the form: with its title
  // alone at the lower edge it would look as if nothing were left to do.
  title.scrollIntoView({ block: id === "send" ? "start" : "nearest", behavior: "auto" });
}

function showStart() {
  reset();
  map.closePopup();
  byId("start-title").textContent = "Choose a launch, a landing place or a new place";
  byId("start-intro").textContent = START_INTRO;
  show("start", byId("start-title"));
}

const START_INTRO = byId("start-intro").textContent;

/** After a launch the person can add its landing place, as a contribution of its own. */
function showLandingChoice() {
  showStart();
  picksLanding = true;
  byId("start-title").textContent = "Where is the landing place?";
  byId("start-intro").textContent = "Tap it on the map, or tap a square if it is there already.";
  showHint();
}

function removeMarker() {
  placeMarker?.remove();
  placeMarker = null;
}

function reset() {
  current = null;
  picksLanding = false;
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

const publishedText = ({ source, text }) => make("p", { className: "published" }, `${source}: ${text}`);

const windText = (wind) =>
  ["good", "possible"].filter((name) => wind?.[name]?.length > 0).map((name) => `${name}: ${wind[name].join(", ")}`).join("; ");

/** What is special about a landing place; the data can have kinds that this page does not know. */
const LANDING_KINDS = { emergency: "For emergencies", top: "Top landing, at or above a launch" };
/** What is known about a landing place beside its name, in a few words. */
const LANDING_LIMITS = { top: "top landing", emergency: "for emergencies", closed: "closed", restricted: "restricted" };
function landingName(site) {
  const limits = [site.kind, site.status].filter((value) => value && value !== "open").map((value) => LANDING_LIMITS[value] ?? value);
  return limits.length > 0 ? `${nameOf(site)} (${limits.join(", ")})` : nameOf(site);
}
const SPORT_NAMES = { paragliding: "Paragliding", hanggliding: "Hang gliding", rigid: "Rigid wings" };
const namesFrom = (names, values = []) => values.map((value) => names[value] ?? value).join(", ");
/** A level as its scale writes it, such as "IPPI 4". */
const levelName = ({ system, value, sport }) => `${system.toUpperCase()} ${value}${sport ? ` (${namesFrom(SPORT_NAMES, [sport])})` : ""}`;

/** The word of the form for `official`; undefined when it is unknown. */
const officialOf = ({ official }) => Object.keys(OFFICIAL).find((word) => OFFICIAL[word] === official);
const STATUS_QUESTIONS = { launch: "May anyone fly here?", landing: "May anyone land here?" };
const contactText = ({ role, name, phone, email, url, note }) => [CONTACT_ROLES[role] ?? role, name, phone, email, url, note].filter(Boolean).join(", ");
/** A channel for people: "143.9875 MHz, club". */
const channelText = ({ channel, use }) => [channel, (RADIO_USES[use] ?? use)?.toLowerCase()].filter(Boolean).join(", ");

function showSite(site) {
  reset();
  const kind = kindOf(site);
  const rows = [
    ["Kind", { launch: "Launch", landing: "Landing place" }[kind]],
    ["How to launch", namesFrom(LAUNCH_METHODS, site.launchBy)],
    ["Special", namesFrom(LANDING_KINDS, site.kind && [site.kind])],
    ["Other names", site.otherNames?.map(({ name }) => name).join("; ")],
    ["Id", site.id],
    ["Position", positionText(site)],
    ["Altitude", site.elevation === undefined ? undefined : `${site.elevation} m`],
    ["Height difference", site.heightDifference && `${site.heightDifference} m`],
    ["Country", site.country && countryNames.of(site.country)],
    ["Sports", namesFrom(SPORT_NAMES, site.sports)],
    ["Not for", namesFrom(SPORT_NAMES, site.notFor)],
    ["Level", site.level?.map(levelName).join("; ")],
    ["Wind", windText(site.wind)],
    ["Main landing place", site.landings?.filter(({ main }) => main).map(({ id }) => landingName(loadedLanding(id) ?? { id, name: id })).join("; ")],
    ["How to get there", namesFrom(ACCESS_WAYS, site.accessBy)],
    ["Walk from parking", site.walkMinutes && `${site.walkMinutes} min`],
    ["Surface", namesFrom(SURFACES, site.surface)],
    ["What is there", namesFrom(AMENITIES, site.amenities)],
    ["Radio", site.radio?.map(channelText).join("; ")],
    [STATUS_QUESTIONS[kind], STATUSES[site.status]],
    ["Official place", { yes: "Yes", no: "No" }[officialOf(site)]],
    ["Whom to ask", site.contacts?.map(contactText).join("; ")],
    ["Launches", kind === "landing" && launchNames.get(site.id)?.join(", ")],
  ].filter(([, value]) => value);
  const rules = site.texts?.rules ?? [];
  const links = (site.links ?? []).filter(({ url }) => /^https?:\/\//u.test(url));
  byId("place-title").textContent = nameOf(site);
  byId("place-details").replaceChildren(
    make("dl", {}, ...rows.flatMap(([name, value]) => [make("dt", {}, name), make("dd", {}, value)])),
    rules.length > 0
      ? make("div", { className: "rules", tabIndex: 0 }, make("h3", {}, "Rules and permission"), ...rules.map(publishedText))
      : "",
    links.length > 0
      ? make("p", {}, "Source: ", ...links.flatMap(({ source, url }, index) => [index > 0 ? ", " : "", make("a", { href: url, target: "_blank", rel: "noopener" }, source)]))
      : "",
  );
  byId("place-actions").replaceChildren(
    actionButton("Correct it", () => openForm("correct", kind, { site })),
    actionButton("It is gone", () => openForm("gone", kind, { site })),
    actionButton("Back", showStart),
  );
  L.popup({ closeButton: false, autoPan: false }).setLatLng([site.lat, site.lon]).setContent(make("span", {}, nameOf(site))).openOn(map);
  show("place", byId("place-title"));
}

function actionButton(text, onClick, className = "") {
  const button = make("button", { type: "button", className }, text);
  button.addEventListener("click", onClick);
  return button;
}

/** Shows a new place with what is close to it, the choice first that the person came for. */
async function showPlace(place) {
  const kinds = picksLanding ? ["landing"] : ["launch", "landing"];
  reset();
  map.closePopup();
  map.setView([place.lat, place.lon], Math.max(map.getZoom(), PLACE_ZOOM));
  placeMarker = dragMarker([place.lat, place.lon], kinds.length === 1 ? "pin landing" : "pin", "The new place", (moved) => {
    Object.assign(place, moved);
    byId("place-title").textContent = positionText(place);
  });
  const marker = placeMarker;
  const update = async () => {
    const isChecked = await loadAround(place);
    if (placeMarker !== marker || current) return;
    byId("place-details").replaceChildren(
      ...(isChecked ? [] : [uncheckedNotice()]),
      ...kinds.flatMap((kind) => nearNotice(kind, sitesNear(kind, place, NEAR_METRES), isChecked)),
    );
    byId("place-actions").replaceChildren(
      ...kinds.map((kind) => actionButton(`Add a ${KINDS[kind]} here`, () => openForm("add", kind, { place }), "primary")),
      actionButton("Back", showStart),
    );
  };
  marker.on("dragend", update);
  byId("place-title").textContent = positionText(place);
  byId("place-details").replaceChildren("Looking for launches and landing places close to it …");
  byId("place-actions").replaceChildren();
  show("place", byId("place-title"));
  await update();
}

/** Not all files could be loaded, so nothing is said about how many are close. */
const uncheckedNotice = () => make("p", { className: "problem" }, "What is close to it could not be checked. Reload the page to try again.");

function nearNotice(kind, near, isChecked) {
  if (near.length > 0) {
    return [make("p", {}, `These ${PLURALS[kind]} are close to it. Is it one of them?`), make("ul", { className: "sites" }, ...siteList(near))];
  }
  return isChecked ? [make("p", {}, `No ${KINDS[kind]} is known within ${NEAR_METRES} m.`)] : [];
}

/** Loads what is around a place, wide enough for the country and the landing places: at least 27 km to each side. */
function loadAround({ lat, lon }) {
  const width = Math.min(180, 0.25 / Math.cos((lat * Math.PI) / 180));
  return loadArea({ south: lat - 0.25, north: lat + 0.25, west: lon - width, east: lon + width });
}

map.on("click", ({ latlng }) => {
  const { lat, lng: lon } = latlng.wrap();
  // An open form has data in it: a tap beside the marker does not throw it away.
  if (current) {
    tapMap(latlng);
    return;
  }
  if (map.getZoom() < MIN_ZOOMS.launches) map.setView(latlng, map.getZoom() + 3);
  else showPlace({ lat, lon });
});
map.on("moveend", updateMap);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  for (const layer of layers) for (const marker of layer.markers) marker.setStyle(markerStyle(layer));
});

byId("go").addEventListener("submit", (event) => {
  event.preventDefault();
  const place = readPosition(byId("go-position").value);
  byId("go-problem").textContent = place ? "" : POSITION_HINT;
  byId("go-position").setAttribute("aria-invalid", String(!place));
  if (place) showPlace(place);
});

// --- The compass rose ---

const NEXT_STATE = { none: "good", good: "possible", possible: "none" };
const wind = Object.fromEntries(DIRECTIONS.map((direction) => [direction, "none"]));
const sectors = {};

function drawRose() {
  const SVG = "http://www.w3.org/2000/svg";
  const point = (radius, degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return `${(radius * Math.sin(angle)).toFixed(2)} ${(-radius * Math.cos(angle)).toFixed(2)}`;
  };
  DIRECTIONS.forEach((direction, index) => {
    const [from, to] = [index * 45 - 21, index * 45 + 21];
    const group = document.createElementNS(SVG, "g");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", `M${point(32, from)}L${point(94, from)}A94 94 0 0 1 ${point(94, to)}L${point(32, to)}A32 32 0 0 0 ${point(32, from)}Z`);
    const label = document.createElementNS(SVG, "text");
    const [x, y] = point(68, index * 45).split(" ");
    label.setAttribute("x", x);
    label.setAttribute("y", y);
    label.textContent = direction;
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.append(path, label);
    const turn = () => {
      wind[direction] = NEXT_STATE[wind[direction]];
      showWind();
      changed();
    };
    group.addEventListener("click", turn);
    group.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      turn();
    });
    byId("rose").append(group);
    sectors[direction] = group;
  });
}

const directionsOf = (state) => DIRECTIONS.filter((direction) => wind[direction] === state);

function showWind() {
  for (const direction of DIRECTIONS) {
    sectors[direction].setAttribute("class", wind[direction]);
    sectors[direction].setAttribute("aria-label", `${direction}: ${wind[direction] === "none" ? "not chosen" : wind[direction]}`);
  }
  byId("rose-text").textContent = windText({ good: directionsOf("good"), possible: directionsOf("possible") }) || "No direction chosen";
}

// --- The parking and landing places in the form ---

/** Where the launch or landing place of the form is now; while the position cannot be read, where its marker is. */
const formPlace = () => {
  const { lat, lng: lon } = placeMarker.getLatLng();
  return readPosition(control("position").value) ?? { lat, lon };
};

function setPick(next) {
  pick = next;
  showHint();
}

function tapMap(latlng, site) {
  const { lat, lng: lon } = latlng.wrap();
  pick?.onTap({ lat, lon }, site);
}

/** On a phone the map is above the form: goes there, and back to what the tap has changed. */
const goToMap = () => byId("map-box").scrollIntoView({ block: "start" });
function goBackTo(element) {
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: isSmall ? "center" : "nearest" });
}

/** The rows of the parking places: `{ item, marker }`, a published one also with `place`, a new one with `input`. */
let parkings = [];
/** The ids of the landing places of the launch. An id stays also when its landing place could not be loaded. */
let landingIds = [];
const landingMarks = L.layerGroup().addTo(map);
const NEAR_STEP = 5;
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
    row.marker = dragMarker([place.lat, place.lon], "sign", "Parking place", (moved) => {
      row.input.value = positionText(moved);
    }, "P");
  }
}

/** Adds a row with `content` and a button that takes it away. */
function addParkingRow(row, content, name) {
  const removal = actionButton("Remove", () => {
    row.marker?.remove();
    row.item.remove();
    parkings = parkings.filter((it) => it !== row);
    if (pick?.row === row) setPick(null);
    changed();
    byId("parking-add").focus();
  });
  removal.setAttribute("aria-label", `Remove ${name}`);
  row.item = make("li", {}, make("div", { className: "row" }, content, removal));
  parkings.push(row);
  byId("parking-list").append(row.item);
  return removal;
}

/** A published parking place can only be removed; another position is a new one. */
function showPublishedParking(place) {
  const icon = L.divIcon({ className: "sign", iconSize: [28, 28], html: "P" });
  const marker = L.marker([place.lat, place.lon], { icon, interactive: false, keyboard: false, alt: "Parking place" }).addTo(map);
  const text = positionText(place);
  addParkingRow({ place, marker }, make("span", {}, text), `the parking place ${text}`);
}

function addParking() {
  const input = make("input", { autocomplete: "off", maxLength: 40, placeholder: "47.12345, 11.12345" });
  input.setAttribute("aria-label", "Position of the parking place");
  const row = { input, marker: null };
  const removal = addParkingRow(row, input, "this parking place");
  input.addEventListener("change", () => {
    showParking(row);
    if (row.marker && pick?.row === row) endPick();
  });
  const toMap = actionButton("Show the map", goToMap, "for-phone");
  const hint = make("p", { className: "hint" }, "Tap it on the map, or type its position.");
  input.after(toMap);
  row.item.append(hint);
  const endPick = () => {
    toMap.remove();
    hint.remove();
    setPick(null);
  };
  pick?.stop?.();
  closeChoice();
  setPick({
    row,
    hint: "Tap the parking place",
    stop: endPick,
    onTap(tapped) {
      input.value = positionText(tapped);
      endPick();
      showParking(row);
      changed();
      goBackTo(removal);
    },
  });
  (isSmall ? toMap : input).focus();
}
byId("parking-add").addEventListener("click", addParking);

/** A launch of OpenStreetMap can name only landing places from there, and the others only the others: the sets are apart. */
const isInSetOfLaunch = (site) => isOfOsm(site) === Boolean(current.site && isOfOsm(current.site));
const loadedLanding = (id) => layers.map(({ sites }) => sites.get(id)).find(Boolean);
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
    hint: "Tap the landing place",
    onTap(place, site) {
      if (!site || kindOf(site) !== "landing" || landingIds.includes(site.id)) return;
      if (!isInSetOfLaunch(site)) byId("map-hint").textContent = "This one cannot be chosen here: the data of OpenStreetMap is kept apart";
      else if (distanceToForm(site) > MAX_LANDING_METRES) byId("map-hint").textContent = FAR_LANDING_PROBLEM.text;
      else chooseLanding(site);
    },
  });
  showLandings({ isFitted: true });
}
byId("landing-choose").addEventListener("click", () => (nearCount > 0 ? closeChoice() : openChoice()));
byId("landing-map").addEventListener("click", goToMap);
byId("landing-more").addEventListener("click", async () => {
  const before = nearCount;
  nearCount += NEAR_STEP;
  await showLandings({ isFitted: true });
  byId("landing-near").children[before]?.querySelector("button").focus();
});

/** Shows the chosen landing places, and while the choice is open the nearest others, in the list and on the map. */
async function showLandings({ isFitted = false } = {}) {
  const about = current;
  if (about?.kind !== "launch" || about.action === "gone") return;
  const isOpen = nearCount > 0;
  byId("landing-choice").hidden = !isOpen;
  byId("landing-choose").setAttribute("aria-expanded", String(isOpen));
  if (isOpen && byId("landing-near").children.length === 0) byId("landing-state").textContent = "Looking for landing places …";
  const isChecked = !isOpen && landingIds.every(loadedLanding) ? true : await loadAround(formPlace());
  if (current !== about) return;

  const place = formPlace();
  byId("landing-choose").textContent = nearCount > 0 ? "Close the list" : landingIds.length > 0 ? "Add another landing place" : "Choose a landing place";
  landingMarks.clearLayers();
  const lineColor = cssColor("--landing");
  byId("landing-list").replaceChildren(...landingIds.map((id) => {
    const site = loadedLanding(id);
    const name = site ? landingName(site) : id;
    if (site) {
      L.polyline([[place.lat, place.lon], [site.lat, site.lon]], { color: lineColor, weight: 3, interactive: false }).addTo(landingMarks);
      const icon = L.divIcon({ className: "pin landing", iconSize: [28, 28] });
      L.marker([site.lat, site.lon], { icon, interactive: false, keyboard: false, alt: name }).addTo(landingMarks);
    }
    const removal = actionButton("Remove", () => {
      landingIds = landingIds.filter((it) => it !== id);
      changed();
      byId("landing-choose").focus();
    });
    removal.setAttribute("aria-label", `Remove ${name}`);
    const distance = site && make("span", { className: "distance" }, `, ${distanceText(distanceToForm(site))}`);
    const isMain = about.site?.landings?.some((entry) => entry.id === id && entry.main);
    return make("li", {}, make("div", { className: "row" }, make("span", {}, name, isMain ? " (main)" : "", distance ?? ""), removal));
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
    near.length > 0 ? "Tap the landing place here or on the map." : `No ${landingIds.length > 0 ? "other " : ""}published landing place is within ${MAX_LANDING_METRES / 1000} km.`,
    isChecked ? "" : "Some landing places could not be loaded. Close the list and open it to try again.",
  ].filter(Boolean).join(" ");
  if (isFitted && shown.length > 0) {
    // On a wide screen the list of the layers is open at the left.
    const paddingTopLeft = [isSmall ? 30 : 280, 30];
    map.fitBounds([[place.lat, place.lon], ...shown.map(({ site }) => [site.lat, site.lon])], { paddingTopLeft, paddingBottomRight: [30, 30], maxZoom: map.getZoom() });
  }
}

// --- The form ---

const form = byId("form");
const control = (id) => form.elements.namedItem(id);
const TEXTS = { "place-description": "description", "place-warnings": "warnings", "place-access": "access", "place-rules": "rules" };

/** The fields that are a list of boxes, with their values; an emptied list removes the published one. */
const CHECKED_LISTS = {
  "place-access-by": ["accessBy", ACCESS_WAYS],
  "place-surface": ["surface", SURFACES],
  "place-amenities": ["amenities", AMENITIES],
};
/** The published contacts, radio channels and levels of the place that the person has not removed. */
let kept = { contacts: [], radio: [], level: [] };
const KEPT_LISTS = {
  contacts: { list: "contact-list", field: "place-contact", textOf: contactText },
  radio: { list: "radio-list", field: "place-radio", textOf: channelText },
  level: { list: "level-list", field: "pilot-level", textOf: levelName },
};

/** Shows the published entries that are kept; each can only be removed. */
function showKept(name) {
  const { list, field, textOf } = KEPT_LISTS[name];
  byId(list).replaceChildren(...kept[name].map((entry) => {
    const removal = actionButton("Remove", () => {
      kept[name] = kept[name].filter((it) => it !== entry);
      showKept(name);
      changed();
      byId(field).focus();
    });
    removal.setAttribute("aria-label", `Remove ${textOf(entry)}`);
    return make("li", {}, make("div", { className: "row" }, make("span", {}, textOf(entry)), removal));
  }));
}

/** The published entries that the person has removed. */
const removedOf = (name) => (current.site?.[name] ?? []).filter((entry) => !kept[name].includes(entry));

const CONTACT_FIELDS = ["contact-role", "contact-name", "contact-phone", "contact-email", "contact-url"];
/** A contact that is typed in needs a consent; a role alone is refused by the check. */
const isContactNew = () => CONTACT_FIELDS.some((id) => byId(id).value.trim() !== "");
const consentText = () => consentFor(byId("contact-role").value);

function showContactBox() {
  byId("contact-box").hidden = !isContactNew();
  byId("contact-consent-text").textContent = consentText();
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

/** The values in the form as texts by the ids of the fields; empty ones are missing. */
function formValues() {
  const values = {};
  for (const { id } of FIELDS) {
    const element = byId(id);
    if (element?.name) values[id] = element.value.trim();
  }
  values.sports = checkedValues("sports");
  values["wind-good"] = directionsOf("good").join(", ");
  values["wind-possible"] = directionsOf("possible").join(", ");
  values["launch-type"] = [...form.querySelectorAll('input[name="launch-by"]:checked')].map(({ value }) => value).join(", ");
  // Of the lists only what changes: other entries can have come since the page was loaded.
  const { parking = [] } = current.site ?? {};
  const landings = landingIdsOf(current.site);
  const changesOf = (removed, added) => [...removed.map((text) => `remove ${text}`), ...added].filter(Boolean).join("; ");
  values["place-parking"] = changesOf(
    parking.filter((place) => !parkings.some((row) => row.place === place)).map(positionText),
    parkings.filter(({ input }) => input).map((row) => readPosition(parkingText(row))).filter(Boolean).map(positionText),
  );
  values["place-landings"] = changesOf(landings.filter((id) => !landingIds.includes(id)), landingIds.filter((id) => !landings.includes(id)));
  for (const [id, [name]] of Object.entries(CHECKED_LISTS)) values[id] = checkedValues(name);
  const [channel, use] = [byId("radio-channel").value.trim(), byId("radio-use").value];
  values["place-radio"] = changesOf(removedOf("radio").map(radioText), [channel && radioText({ channel, use })]);
  values["pilot-level"] = changesOf(removedOf("level").map(levelText), [levelValue()]);
  values["place-contact"] = changesOf(removedOf("contacts").map(contactKey), []);
  values["contact-consent"] = byId("contact-consent").checked ? consentText() : "";
  return values;
}

function fillForm(site) {
  form.reset();
  clearLists();
  for (const direction of DIRECTIONS) {
    wind[direction] = ["good", "possible"].find((state) => site.wind?.[state]?.includes(direction)) ?? "none";
  }
  showWind();
  control("site-name").value = site.name ?? "";
  control("position").value = positionText(site);
  control("altitude").value = site.elevation ?? "";
  control("country").value = site.country ?? "";
  control("place-status").value = site.status ?? "";
  control("place-official").value = officialOf(site) ?? "";
  for (const [name] of Object.values(CHECKED_LISTS)) {
    for (const box of form.querySelectorAll(`input[name="${name}"]`)) box.checked = Boolean(site[name]?.includes(box.value));
  }
  showLevelFields();
  byId("more").open = false;
  for (const box of form.querySelectorAll('input[name="launch-by"]')) box.checked = Boolean(site.launchBy?.includes(box.value));
  for (const box of form.querySelectorAll('input[name="sports"]')) box.checked = Boolean(site.sports?.includes(box.value));
  const further = furtherValues("sports", site);
  byId("sports-further").textContent = further.length > 0 ? `Also published: ${namesFrom(SPORT_NAMES, further)}` : "";
  for (const details of form.querySelectorAll(".published-texts")) details.remove();
  for (const [id, name] of Object.entries(TEXTS)) {
    const texts = site.texts?.[name] ?? [];
    if (texts.length === 0) continue;
    const intro = make("p", { className: "hint" }, "Write a text only to replace this one.");
    byId(id).before(make("details", { className: "published-texts" }, make("summary", {}, "Published text"), ...texts.map(publishedText), intro));
  }
}

function openForm(action, kind, { site, place }) {
  const target = site ?? { ...place, sports: ["paragliding"] };
  if (site) removeMarker();
  map.closePopup();
  fillForm(target);
  current = { action, kind, site, initial: {} };
  for (const name of Object.keys(KEPT_LISTS)) {
    kept[name] = [...(target[name] ?? [])];
    showKept(name);
  }
  if (action !== "gone") for (const parking of target.parking ?? []) showPublishedParking(parking);
  landingIds = landingIdsOf(target);
  if (action === "add") {
    // The nearest launch tells the country, close to a border perhaps the wrong one: the person sees it in the form.
    const [neighbour] = sitesNear("launch", place, COUNTRY_METRES).filter((entry) => entry.site.country && !isOfOsm(entry.site));
    control("country").value = neighbour?.site.country ?? "";
  } else {
    current.initial = formValues();
  }
  byId("form-title").textContent = site ? `${ACTIONS[action](kind)}: ${nameOf(site)}` : ACTIONS[action](kind);
  byId("form-intro").textContent = {
    add: "",
    correct: "Change what is wrong. Only your changes are sent; a field that you empty changes nothing.",
    gone: "Say when you saw it and what has changed, for example that the place is overgrown or built over.",
  }[action];
  form.dataset.action = action;
  form.dataset.kind = kind;
  byId("status-label").textContent = STATUS_QUESTIONS[kind];
  showContactBox();
  byId("data-fields").hidden = action === "gone";
  byId("near").hidden = action === "correct";
  byId("near").replaceChildren();
  showProblems([]);
  if (action !== "gone") {
    if (site) map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
    placeMarker?.remove();
    placeMarker = dragMarker([target.lat, target.lon], kind === "landing" ? "pin landing" : "pin", `Position of the ${KINDS[kind]}`, (moved) => {
      control("position").value = positionText(moved);
    });
  }
  showHint();
  updateNear();
  byId("landing-near").replaceChildren();
  showLandings();
  show("form", byId("form-title"));
}

/** What of the same kind is close to the place of the form, without itself: `{ near, isChecked }`. */
async function sitesNearForm(kind, place, id) {
  const isChecked = await loadAround(place);
  return { near: sitesNear(kind, place, NEAR_METRES).filter(({ site }) => site.id !== id), isChecked };
}

/** Shows which places of the same kind are close to a new one, again when it has moved, or to one that is gone. */
async function updateNear() {
  const about = current;
  const place = about?.action === "gone" ? about.site : readPosition(control("position").value);
  if (!about || about.action === "correct" || !place) return;
  const { near, isChecked } = await sitesNearForm(about.kind, place, about.site?.id);
  if (current !== about) return;
  const intro = {
    add: `Close to it are these ${PLURALS[about.kind]}. Add only a different one.`,
    gone: `Close to it are these ${PLURALS[about.kind]}. They stay; report each one that is gone as well.`,
  }[about.action];
  const texts = near.map(({ site, distance }) => make("li", {}, `${listedName(site)}, ${distanceText(distance)}`));
  byId("near").replaceChildren(
    ...(isChecked ? [] : [uncheckedNotice()]),
    ...(near.length > 0 ? [make("p", {}, intro), make("ul", {}, ...texts)] : []),
  );
}

/** What can follow: after a new launch its landing place, after a report that one is gone the others close to it. */
async function showNext(about, values) {
  byId("send-next").hidden = true;
  byId("send-near").replaceChildren();
  if (about.action === "add" && about.kind === "launch" && !values["place-landings"]) {
    byId("send-near").replaceChildren(
      make("p", {}, "Do you know its landing place? It is a contribution of its own:"),
      actionButton("Add its landing place", showLandingChoice),
    );
  }
  if (about.action !== "gone") return;
  const { near } = await sitesNearForm(about.kind, about.site, about.site.id);
  if (current !== about || near.length === 0) return;
  byId("send-near").replaceChildren(
    make("p", {}, "Is one of these gone as well?"),
    make("ul", { className: "sites" }, ...siteList(near)),
  );
}

/** The values to send: for a correction only the changed ones. */
function valuesToSend() {
  const { action, kind, site, initial } = current;
  const all = formValues();
  const values = { "change-type": action, "place-kind": kind, "place-id": site?.id, observed: all.observed, basis: all.basis };
  if (action === "gone") return cleanValues(values);
  for (const { id } of FIELDS) if (!(id in values) && all[id] && all[id] !== initial[id]) values[id] = all[id];
  const isWindChanged = ["wind-good", "wind-possible"].some((id) => all[id] !== (initial[id] ?? ""));
  if (isWindChanged) for (const id of ["wind-good", "wind-possible"]) values[id] = all[id] || NONE;
  if (!isContactNew()) delete values["contact-consent"];
  for (const id of Object.keys(CHECKED_LISTS)) if (initial[id] && !all[id]) values[id] = NONE;
  return cleanValues(values);
}

/** What stands in the way of sending the form as it is now. */
function problemsNow() {
  const { contribution, problems } = readValues(valuesToSend(), new Date(), current.site);
  if (current.action === "correct" && lacksRules(contribution.fields, current.site)) problems.push(RULES_PROBLEM);
  const isFarLanding = (id) => {
    const site = landingIdsOf(current.site).includes(id) ? undefined : loadedLanding(id);
    return site && distanceToForm(site) > MAX_LANDING_METRES;
  };
  if (parkings.some((row) => row.input && parkingText(row) && !readPosition(parkingText(row)))) {
    problems.unshift({ field: "place-parking", text: `“${labelOf("place-parking")}” cannot be read. ${POSITION_HINT}` });
  }
  if (current.action !== "gone" && landingIds.some(isFarLanding)) problems.push(FAR_LANDING_PROBLEM);
  return problems;
}

const describedBy = (element) => (element.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);

/** Takes the message away from a field, and out of the list above the button. */
function removeProblem(id) {
  const list = byId("problems");
  list.querySelector(`[data-field="${id}"]`)?.remove();
  if (!list.querySelector("li")) list.replaceChildren();
  byId(`problem-${id}`)?.remove();
  const element = byId(id);
  if (!element) return;
  element.removeAttribute("aria-invalid");
  const others = describedBy(element).filter((it) => it !== `problem-${id}`);
  if (others.length > 0) element.setAttribute("aria-describedby", others.join(" "));
  else element.removeAttribute("aria-describedby");
}

/** The problems that are shown, as `[id of the field, text]`. */
let shownProblems = [];

/** After a change: what is solved goes away. What is new is said when the person goes on. */
function updateProblems() {
  if (!current || shownProblems.length === 0) return;
  const now = new Map(problemsNow().map(({ field, text }) => [field, text]));
  for (const [id] of shownProblems) {
    if (!now.has(id)) removeProblem(id);
    else for (const element of [byId(`problem-${id}`), byId("problems").querySelector(`[data-field="${id}"]`)]) {
      if (element && element.textContent !== now.get(id)) element.textContent = now.get(id);
    }
  }
  shownProblems = shownProblems.filter(([id]) => now.has(id));
}

/** Each problem stands at its field, and all of them above the button. */
function showProblems(problems) {
  for (const [id] of shownProblems) removeProblem(id);
  shownProblems = [...new Map(problems.map(({ field, text }) => [field, text]))];
  if (shownProblems.length === 0) return;
  for (const [id, text] of shownProblems) {
    const element = byId(id);
    if (!element) continue;
    const details = element.closest("details");
    if (details) details.open = true;
    element.setAttribute("aria-invalid", "true");
    element.closest(".field")?.append(make("p", { className: "problem", id: `problem-${id}` }, text));
    element.setAttribute("aria-describedby", [...describedBy(element), `problem-${id}`].join(" "));
  }
  const items = shownProblems.map(([id, text]) => {
    const item = make("li", {}, text);
    item.dataset.field = id;
    return item;
  });
  byId("problems").replaceChildren(make("p", {}, "It cannot be sent like this:"), make("ul", {}, ...items));
}

/** What was prepared for sending is old once something changes. The promise ends when the landing places are shown anew. */
function changed() {
  byId("send").hidden = true;
  updateProblems();
  updateNear();
  return showLandings();
}

form.addEventListener("input", ({ target }) => {
  if (CONTACT_FIELDS.includes(target.id)) {
    // The consent was for the contact that stood here before.
    byId("contact-consent").checked = false;
    showContactBox();
  }
  updateProblems();
  byId("send").hidden = true;
});
control("position").addEventListener("change", () => {
  const place = readPosition(control("position").value);
  if (!place) return;
  placeMarker?.setLatLng([place.lat, place.lon]);
  map.panTo([place.lat, place.lon]);
  updateNear();
  showLandings();
});
byId("cancel").addEventListener("click", showStart);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = valuesToSend();
  const problems = problemsNow();
  showProblems(problems);
  if (problems.length > 0) {
    byId("send").hidden = true;
    byId(problems[0].field)?.focus();
    return;
  }
  const { action, kind, site } = current;
  const title = `${ACTIONS[action](kind)}: ${values["site-name"] ?? site?.name ?? site?.id ?? values.position}`;
  const { url, omitted } = issueUrl(values, title);
  byId("open-issue").href = url;
  byId("consent").textContent = CONSENT;
  byId("copy-result").textContent = "";
  byId("copy").onclick = () => copy(asText(values));
  byId("omitted").replaceChildren(
    ...omitted.map((id) =>
      make("p", {}, `“${labelOf(id)}” is too long for the address. Copy it and paste it into this field on GitHub. `, actionButton(`Copy “${labelOf(id)}”`, () => copy(issueText(values[id])))),
    ),
  );
  showNext(current, values);
  show("send", byId("send-title"));
  // account.js offers to send them without GitHub.
  byId("send").dispatchEvent(new CustomEvent("prepared", { detail: { values, title } }));
});

/** account.js has sent it: the form is done, and the map is free for the next place. */
byId("send").addEventListener("sent", () => {
  form.hidden = true;
  byId("send-next").hidden = false;
  reset();
  byId("send-title").focus({ preventScroll: true });
  byId("send-title").scrollIntoView({ block: "start" });
});
/** Whether it was sent there only the person knows. */
byId("open-issue").addEventListener("click", () => (byId("send-next").hidden = false));
byId("another").addEventListener("click", showStart);

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    byId("copy-result").textContent = "Copied";
  } catch {
    // Without the right to the clipboard the person copies it by hand.
    const area = make("textarea", { value: text, readOnly: true, rows: 8 });
    area.setAttribute("aria-label", "The text to copy");
    byId("copy-result").replaceChildren("Copy this text:", area);
    area.select();
  }
}

// --- Start ---

drawRose();
showWind();
control("country").append(
  ...COUNTRIES.map((code) => ({ code, name: countryNames.of(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map(({ code, name }) => make("option", { value: code }, name)),
);
control("place-status").append(...Object.entries(STATUSES).map(([value, text]) => make("option", { value }, text)));
const optionsOf = (names) => Object.entries(names).map(([value, text]) => make("option", { value }, text));
control("contact-role").append(...optionsOf(CONTACT_ROLES));
byId("radio-use").append(...optionsOf(RADIO_USES));
for (const [id, [name, texts]] of Object.entries(CHECKED_LISTS)) {
  byId(`${id}-list`).append(...Object.entries(texts).map(([value, text]) =>
    make("label", { className: "check" }, make("input", { type: "checkbox", name, value }), text)));
}
control("observed").max = new Date().toLocaleDateString("sv");
updateMap();
