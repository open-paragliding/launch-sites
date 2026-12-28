// The page for contributions: choose a launch or a place on the map, fill in the form, open the filled issue form of GitHub.
// Everything that comes from the data files gets into the page as text, never as markup.

import { ACTIONS, asText, CONSENT, COUNTRIES, DIRECTIONS, FIELDS, issueUrl, labelOf, NONE, POSITION_HINT, readPosition, readValues } from "./form.js";

const L = globalThis.L;
const ROOT = new URL("../", import.meta.url);
/** The combined set, and the sources that are in no combined set. */
const LAYERS = [
  { id: "combined-by-sa", title: "Launches", color: "--launch" },
  { id: "osm", title: "Launches of OpenStreetMap", color: "--launch-osm" },
];
/** From this zoom on the launches are loaded; from the other one a tap is exact enough for a place. */
const LAUNCH_ZOOM = 7;
const PLACE_ZOOM = 13;
const NEAR_METRES = 300;
const COUNTRY_METRES = 25_000;
const CENTRE_COUNT = 6;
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
const nameOf = (site) => site.name ?? "Launch without a name";
const isOfOsm = (site) => site.id.startsWith("osm:");
/** In a list a launch of OpenStreetMap is named as such: it is in a set of its own. */
const listedName = (site) => (isOfOsm(site) ? `${nameOf(site)} (OpenStreetMap)` : nameOf(site));
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });

// --- The map and the launches ---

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

/** The sets on the map: `{ id, color, folder, tiles, group, sites, markers }`. */
const layers = [];
/** Whether launches are missing on the map because a file could not be loaded. */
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
  for (const { id, title, color } of LAYERS) {
    const entry = sets.find((set) => set.id === id);
    if (!entry) continue;
    const manifestUrl = new URL(entry.formats.v2, ROOT);
    const manifest = await readJson(manifestUrl).catch(() => null);
    if (!manifest) {
      isComplete = false;
      continue;
    }
    const { tiles } = manifest;
    const layer = { id, title, color, manifestUrl, tiles, loads: new Map(), group: L.layerGroup().addTo(map), sites: new Map(), markers: [] };
    layers.push(layer);
    credits.push(entry.attributionShort);
  }
  byId("credits").textContent = `Launches: ${credits.join("; ")}`;
  if (layers.length > 1) for (const { title, group } of layers) layerControl.addOverlay(group, title);
  return isComplete;
}
const catalog = loadCatalog().catch(() => false);

const launchStyle = ({ color }) => ({ radius: 7, weight: 2, color: cssColor("--launch-line"), fillColor: cssColor(color), fillOpacity: 1 });

async function loadTile(layer, tile) {
  const { sites } = await readJson(new URL(tile.path, layer.manifestUrl));
  for (const site of sites) {
    layer.sites.set(site.id, site);
    const marker = L.circleMarker([site.lat, site.lon], { ...launchStyle(layer), bubblingMouseEvents: false });
    marker.on("click", (event) => {
      if (picksLanding) setLanding(event.latlng);
      else if (!current) showLaunch(site);
    });
    marker.addTo(layer.group);
    layer.markers.push(marker);
  }
}

/** Loads the launches of an area. Returns whether all of them are there; a file that fails is tried again the next time. */
async function loadArea({ south, west, north, east }) {
  const hasCatalog = await catalog;
  const loads = layers.flatMap((layer) =>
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

/** The loaded launches with their distance from a place, the nearest first; also those of a hidden layer. */
function launchesNear({ lat, lon }, limit = Infinity) {
  return layers
    .flatMap(({ sites }) => [...sites.values()])
    .map((site) => ({ site, distance: map.distance([lat, lon], [site.lat, site.lon]) }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance);
}

function launchList(entries) {
  return entries.map(({ site, distance }) => {
    const button = make("button", { type: "button" }, make("span", {}, listedName(site)), make("span", { className: "distance" }, distanceText(distance)));
    button.addEventListener("click", () => {
      map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
      showLaunch(site);
    });
    return make("li", {}, button);
  });
}

function showHint() {
  const lines = [];
  if (picksLanding) lines.push("Tap the landing place");
  else if (current && current.action !== "gone") lines.push("Drag the marker to move the launch");
  // Whenever launches of this view are missing on the map, the map says so.
  if (map.getZoom() < LAUNCH_ZOOM) lines.push("Zoom in to see the launches");
  else if (isLoading) lines.push("Loading the launches …");
  else if (isIncomplete) lines.push("Some launches could not be loaded. Move the map or reload the page to try again.");
  byId("map-hint").textContent = lines.join("\n");
}

async function updateMap() {
  const update = ++lastUpdate;
  isLoading = true;
  showHint();
  if (!(await catalog)) isIncomplete = true;
  const isNear = map.getZoom() >= LAUNCH_ZOOM;
  if (isNear) {
    const bounds = map.getBounds();
    const area = { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
    isIncomplete = !(await loadArea(area));
  }
  // The map has moved on: the newer update shows its own state.
  if (update !== lastUpdate) return;
  isLoading = false;
  showHint();
  const { lat, lng } = map.getCenter().wrap();
  const nearest = isNear ? launchesNear({ lat, lon: lng }).slice(0, CENTRE_COUNT) : [];
  byId("centre-list").replaceChildren(...launchList(nearest));
  byId("centre").hidden = nearest.length === 0;
}

// --- The chosen launch or place ---

/** What the form is about: `{ action, site, initial }`. */
let current = null;
let picksLanding = false;
let placeMarker = null;
let landingMarker = null;

function show(id, title) {
  for (const section of ["start", "place", "form", "send"]) {
    byId(section).hidden = section !== id && !(id === "send" && section === "form");
  }
  title.focus({ preventScroll: true });
  // On a wide screen the panel is beside the map, on a phone below it.
  title.scrollIntoView({ block: "nearest", behavior: "auto" });
}

function showStart() {
  reset();
  map.closePopup();
  show("start", byId("start-title"));
}

function removeMarkers() {
  placeMarker?.remove();
  landingMarker?.remove();
  placeMarker = null;
  landingMarker = null;
}

function setPicksLanding(value) {
  picksLanding = value;
  byId("pick-landing").setAttribute("aria-pressed", String(value));
  showHint();
}

function reset() {
  current = null;
  setPicksLanding(false);
  removeMarkers();
}

function dragMarker(latlng, className, title, onMove) {
  const icon = L.divIcon({ className: `pin ${className}`, iconSize: [28, 28] });
  const marker = L.marker(latlng, { draggable: true, icon, title, alt: title, zIndexOffset: 1000 }).addTo(map);
  marker.on("drag", () => {
    const { lat, lng } = marker.getLatLng().wrap();
    onMove({ lat, lon: lng });
  });
  marker.on("dragend", changed);
  return marker;
}

const windText = (wind) =>
  ["good", "possible"].filter((name) => wind?.[name]?.length > 0).map((name) => `${name}: ${wind[name].join(", ")}`).join("; ");

function showLaunch(site) {
  reset();
  const rows = [
    ["Id", site.id],
    ["Position", positionText(site)],
    ["Altitude", site.elevation === undefined ? undefined : `${site.elevation} m`],
    ["Country", site.country && countryNames.of(site.country)],
    ["Wind", windText(site.wind)],
  ].filter(([, value]) => value);
  const links = (site.links ?? []).filter(({ url }) => /^https?:\/\//u.test(url));
  byId("place-title").textContent = nameOf(site);
  byId("place-details").replaceChildren(
    make("dl", {}, ...rows.flatMap(([name, value]) => [make("dt", {}, name), make("dd", {}, value)])),
    links.length > 0
      ? make("p", {}, "Source: ", ...links.flatMap(({ source, url }, index) => [index > 0 ? ", " : "", make("a", { href: url, target: "_blank", rel: "noopener" }, source)]))
      : "",
  );
  byId("place-actions").replaceChildren(
    actionButton("Correct it", () => openForm("correct", { site })),
    actionButton("It is gone", () => openForm("gone", { site })),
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

/** Shows a place without a launch, with the launches close to it. */
async function showPlace(place) {
  reset();
  map.closePopup();
  map.setView([place.lat, place.lon], Math.max(map.getZoom(), PLACE_ZOOM));
  placeMarker = dragMarker([place.lat, place.lon], "", "Place of the new launch", (moved) => {
    Object.assign(place, moved);
    byId("place-title").textContent = positionText(place);
  });
  const marker = placeMarker;
  const update = async () => {
    const isChecked = await loadAround(place);
    if (placeMarker !== marker || current) return;
    const near = launchesNear(place, NEAR_METRES);
    byId("place-details").replaceChildren(...nearNotice(near, isChecked));
    byId("place-actions").replaceChildren(actionButton("Add a launch here", () => openForm("add", { place }), "primary"), actionButton("Back", showStart));
  };
  marker.on("dragend", update);
  byId("place-title").textContent = positionText(place);
  byId("place-details").replaceChildren("Looking for launches close to it …");
  byId("place-actions").replaceChildren();
  show("place", byId("place-title"));
  await update();
}

/** Not all launches could be loaded, so nothing is said about how many are close. */
const uncheckedNotice = () => make("p", { className: "problem" }, "The launches close to it could not be checked. Reload the page to try again.");

function nearNotice(near, isChecked) {
  const notice = isChecked ? [] : [uncheckedNotice()];
  if (near.length > 0) {
    notice.push(make("p", {}, "These launches are close to it. Is it one of them?"), make("ul", { className: "launches" }, ...launchList(near)));
  } else if (isChecked) {
    notice.push(make("p", {}, `No launch is known within ${NEAR_METRES} m.`));
  }
  return notice;
}

/** Loads the launches around a place, wide enough for the country as well. */
function loadAround({ lat, lon }) {
  return loadArea({ south: lat - 0.25, north: lat + 0.25, west: lon - 0.4, east: lon + 0.4 });
}

map.on("click", ({ latlng }) => {
  const { lat, lng: lon } = latlng.wrap();
  if (picksLanding) setLanding(latlng);
  // An open form has data in it: a tap beside the marker does not throw it away.
  else if (current) return;
  else if (map.getZoom() < LAUNCH_ZOOM) map.setView(latlng, map.getZoom() + 3);
  else showPlace({ lat, lon });
});
map.on("moveend", updateMap);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  for (const layer of layers) for (const marker of layer.markers) marker.setStyle(launchStyle(layer));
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

// --- The form ---

const form = byId("form");
const control = (id) => form.elements.namedItem(id);
const TEXTS = { "launch-description": "description", "launch-access": "access" };

/** The values in the form as texts by the ids of the fields; empty ones are missing. */
function formValues() {
  const values = {};
  for (const { id } of FIELDS) {
    const element = byId(id);
    if (element?.name) values[id] = element.value.trim();
  }
  values.sports = [...form.querySelectorAll('input[name="sports"]:checked')].map(({ value }) => value).join(", ");
  values["wind-good"] = directionsOf("good").join(", ");
  values["wind-possible"] = directionsOf("possible").join(", ");
  return values;
}

function fillForm(site) {
  form.reset();
  for (const direction of DIRECTIONS) {
    wind[direction] = ["good", "possible"].find((state) => site.wind?.[state]?.includes(direction)) ?? "none";
  }
  showWind();
  const landing = site.landings?.[0];
  control("site-name").value = site.name ?? "";
  control("position").value = positionText(site);
  control("altitude").value = site.elevation ?? "";
  control("country").value = site.country ?? "";
  control("landing-position").value = landing ? positionText(landing) : "";
  control("landing-description").value = landing?.description ?? "";
  for (const box of form.querySelectorAll('input[name="sports"]')) box.checked = Boolean(site.sports?.includes(box.value));
  for (const details of form.querySelectorAll(".published-texts")) details.remove();
  for (const [id, name] of Object.entries(TEXTS)) {
    const texts = site.texts?.[name] ?? [];
    if (texts.length === 0) continue;
    const parts = texts.map(({ source, text }) => make("p", { className: "published" }, `${source}: ${text}`));
    const intro = make("p", { className: "hint" }, "Write a text only to replace this one.");
    byId(id).before(make("details", { className: "published-texts" }, make("summary", {}, "Published text"), ...parts, intro));
  }
}

function openForm(action, { site, place }) {
  const target = site ?? { ...place, sports: ["paragliding"] };
  if (site) removeMarkers();
  map.closePopup();
  fillForm(target);
  current = { action, site, initial: {} };
  if (action === "add") {
    // The nearest launch tells the country, close to a border perhaps the wrong one: the person sees it in the form.
    const [neighbour] = launchesNear(place, COUNTRY_METRES).filter((entry) => entry.site.country && !isOfOsm(entry.site));
    control("country").value = neighbour?.site.country ?? "";
  } else {
    current.initial = formValues();
  }
  byId("form-title").textContent = site ? `${ACTIONS[action]}: ${nameOf(site)}` : ACTIONS[action];
  byId("form-intro").textContent = {
    add: "",
    correct: "Change what is wrong. Only your changes are sent; a field that you empty changes nothing.",
    gone: "Say when you saw it and what has changed, for example that the launch is overgrown or built over.",
  }[action];
  form.dataset.action = action;
  byId("data-fields").hidden = action === "gone";
  byId("near").hidden = action === "correct";
  byId("near").replaceChildren();
  showProblems([]);
  if (action !== "gone") {
    if (site) map.setView([site.lat, site.lon], Math.max(map.getZoom(), PLACE_ZOOM));
    placeMarker?.remove();
    placeMarker = dragMarker([target.lat, target.lon], "", "Position of the launch", (moved) => {
      control("position").value = positionText(moved);
    });
    updateLandingMarker();
  }
  showHint();
  updateNear();
  show("form", byId("form-title"));
}

/** The launches close to the one of the form, without itself: `{ near, isChecked }`. */
async function launchesNearForm(place, id) {
  const isChecked = await loadAround(place);
  return { near: launchesNear(place, NEAR_METRES).filter(({ site }) => site.id !== id), isChecked };
}

/** Shows which launches are close to a new one, again when it has moved, or to one that is gone. */
async function updateNear() {
  const about = current;
  const place = about?.action === "gone" ? about.site : readPosition(control("position").value);
  if (!about || about.action === "correct" || !place) return;
  const { near, isChecked } = await launchesNearForm(place, about.site?.id);
  if (current !== about) return;
  const intro = {
    add: "Close to it are these launches. Add only a different one.",
    gone: "Close to it are these launches. They stay; report each one that is gone as well.",
  }[about.action];
  const texts = near.map(({ site, distance }) => make("li", {}, `${listedName(site)}, ${distanceText(distance)}`));
  byId("near").replaceChildren(
    ...(isChecked ? [] : [uncheckedNotice()]),
    ...(near.length > 0 ? [make("p", {}, intro), make("ul", {}, ...texts)] : []),
  );
}

/** After a report about a launch that is gone: the others close to it, to report them next. */
async function showNext(about) {
  byId("send-near").replaceChildren();
  if (about.action !== "gone") return;
  const { near } = await launchesNearForm(about.site, about.site.id);
  if (current !== about || near.length === 0) return;
  byId("send-near").replaceChildren(
    make("p", {}, "Is one of these gone as well? Send this report first, then choose it:"),
    make("ul", { className: "launches" }, ...launchList(near)),
  );
}

function updateLandingMarker() {
  const place = readPosition(control("landing-position").value);
  landingMarker?.remove();
  landingMarker = place
    ? dragMarker([place.lat, place.lon], "landing", "Landing place", (moved) => {
        control("landing-position").value = positionText(moved);
      })
    : null;
}

function setLanding(latlng) {
  const { lat, lng: lon } = latlng.wrap();
  control("landing-position").value = positionText({ lat, lon });
  setPicksLanding(false);
  updateLandingMarker();
  changed();
  control("landing-position").focus({ preventScroll: true });
  control("landing-position").scrollIntoView({ block: "center" });
}

byId("pick-landing").addEventListener("click", () => {
  setPicksLanding(!picksLanding);
  if (picksLanding) byId("map").scrollIntoView({ block: "nearest" });
});

/** The values to send: for a correction only the changed ones. */
function valuesToSend() {
  const { action, site, initial } = current;
  const all = formValues();
  const values = { "change-type": action, launch: site?.id, observed: all.observed, basis: all.basis };
  if (action === "gone") return values;
  for (const { id } of FIELDS) if (!(id in values) && all[id] && all[id] !== initial[id]) values[id] = all[id];
  const isWindChanged = ["wind-good", "wind-possible"].some((id) => all[id] !== (initial[id] ?? ""));
  if (isWindChanged) for (const id of ["wind-good", "wind-possible"]) values[id] = all[id] || NONE;
  return values;
}

function showProblems(problems) {
  for (const element of form.querySelectorAll("[aria-invalid]")) element.removeAttribute("aria-invalid");
  for (const { field } of problems) byId(field)?.setAttribute("aria-invalid", "true");
  byId("problems").replaceChildren(...(problems.length > 0 ? [make("ul", {}, ...problems.map(({ text }) => make("li", {}, text)))] : []));
}

/** What was prepared for sending is old once something changes. */
function changed() {
  byId("send").hidden = true;
  updateNear();
}

form.addEventListener("input", ({ target }) => {
  target.closest("[aria-invalid]")?.removeAttribute("aria-invalid");
  if (!form.querySelector("[aria-invalid]")) showProblems([]);
  byId("send").hidden = true;
});
control("position").addEventListener("change", () => {
  const place = readPosition(control("position").value);
  if (!place) return;
  placeMarker?.setLatLng([place.lat, place.lon]);
  map.panTo([place.lat, place.lon]);
  updateNear();
});
control("landing-position").addEventListener("change", updateLandingMarker);
byId("cancel").addEventListener("click", showStart);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = valuesToSend();
  const { problems } = readValues(values);
  showProblems(problems);
  if (problems.length > 0) {
    byId("send").hidden = true;
    byId(problems[0].field)?.focus();
    return;
  }
  const { action, site } = current;
  const { url, omitted } = issueUrl(values, `${ACTIONS[action]}: ${values["site-name"] ?? site?.name ?? site?.id}`);
  byId("open-issue").href = url;
  byId("consent").textContent = CONSENT;
  byId("copy-result").textContent = "";
  byId("copy").onclick = () => copy(asText(values));
  byId("omitted").replaceChildren(
    ...omitted.map((id) =>
      make("p", {}, `“${labelOf(id)}” is too long for the address. Copy it and paste it into this field on GitHub. `, actionButton(`Copy “${labelOf(id)}”`, () => copy(values[id]))),
    ),
  );
  showNext(current);
  show("send", byId("send-title"));
});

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
control("observed").max = new Date().toLocaleDateString("sv");
updateMap();
