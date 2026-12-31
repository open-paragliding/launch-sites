// The wind wherever the page asks for it or shows it: a mark for each of the eight directions the wind comes from, always as the
// same rose. Tests: test/wind.test.mjs.

import { DIRECTIONS } from "./form.js";
import { t } from "./i18n.js";

const NAMES = { N: t("North"), NE: t("North-east"), E: t("East"), SE: t("South-east"), S: t("South"), SW: t("South-west"), W: t("West"), NW: t("North-west") };
/** The letters of the page for the directions; the data and the issues have those of DIRECTIONS. */
const LETTERS = { N: t("N"), NE: t("NE"), E: t("E"), SE: t("SE"), S: t("S"), SW: t("SW"), W: t("W"), NW: t("NW") };
const lettersOf = (directions) => directions.map((direction) => LETTERS[direction]).join(", ");
export const WIND_STATES = ["good", "possible", "bad"];
/** A direction without a state is not known; that is not the same as bad. */
const MARKS = { good: t("Good"), possible: t("Possible"), bad: t("Bad"), none: t("Not known") };
const LINES = { good: t("Good from"), possible: t("Possible from"), bad: t("Bad from") };
/** The signs as strokes in a box of 16: fonts draw such characters differently, some as emoji. */
const SIGNS = {
  good: "M3 8.6l3.3 3.3L13 4.6",
  possible: "M2.5 9.6c1.8-3.6 3.7-3.6 5.5-1.6s3.7 2 5.5-1.6",
  bad: "M4 4l8 8M12 4l-8 8",
  none: "M5.3 6c0-3.6 5.5-3.5 5.5-.2 0 2-2.8 2.2-2.8 4.2M8 13v.1",
};
const SVG = "http://www.w3.org/2000/svg";

function svgElement(name, attributes, parent) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  parent?.append(element);
  return element;
}
function make(tag, properties = {}, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}
function signOf(mark) {
  const box = make("span", { className: `wind-sign ${mark}` });
  box.setAttribute("aria-hidden", "true");
  svgElement("path", { d: SIGNS[mark] }, svgElement("svg", { viewBox: "0 0 16 16" }, box));
  return box;
}

/** The lines "Good from: W, NW" with their signs; undefined for a wind without directions. */
function windLines(wind) {
  const lines = WIND_STATES.filter((state) => wind?.[state]?.length > 0).map((state) =>
    make("li", {}, signOf(state), make("span", {}, make("b", {}, `${LINES[state]}: `), lettersOf(wind[state]))),
  );
  return lines.length > 0 ? make("ul", { className: "wind-lines" }, ...lines) : undefined;
}
/** The same as one text, to compare two winds. */
export const windText = (wind) =>
  WIND_STATES.filter((state) => wind?.[state]?.length > 0).map((state) => `${LINES[state]}: ${lettersOf(wind[state])}`).join("; ");

function point(radius, degrees) {
  const angle = (degrees * Math.PI) / 180;
  return `${(radius * Math.sin(angle)).toFixed(2)} ${(-radius * Math.cos(angle)).toFixed(2)}`;
}
const wedge = (inner, outer, from, to) =>
  `M${point(inner, from)}L${point(outer, from)}A${outer} ${outer} 0 0 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 0 0 ${point(inner, from)}Z`;

const markOf = (wind, direction) => WIND_STATES.find((state) => wind?.[state]?.includes(direction)) ?? "none";

/** What is another mark now: "SW: Bad → Possible"; an empty text when nothing is. */
export function windChanges(before, after) {
  const changes = new Map();
  for (const direction of DIRECTIONS) {
    const marks = [before, after].map((wind) => MARKS[markOf(wind, direction)]);
    if (marks[0] !== marks[1]) changes.set(marks.join(" → "), [...(changes.get(marks.join(" → ")) ?? []), direction]);
  }
  return [...changes].map(([change, directions]) => `${lettersOf(directions)}: ${change}`).join("; ");
}

/** Draws the eight directions into an empty svg. Returns their groups, and `paint` to give one of them a mark. */
function drawRose(rose) {
  const groups = {};
  DIRECTIONS.forEach((direction, index) => {
    const degrees = index * 45;
    const group = svgElement("g", {}, rose);
    svgElement("path", { class: "sector", d: wedge(37, 115, degrees - 21, degrees + 21) }, group);
    // The wind blows from the rim to the launch in the middle.
    svgElement("path", { class: "arrow", d: "M0 -59V-43M-6 -50L0 -43L6 -50", transform: `rotate(${degrees})` }, group);
    const [x, y] = point(78, degrees).split(" ");
    svgElement("path", { class: "glyph", transform: `translate(${x} ${y}) scale(1.4) translate(-8 -8)` }, group);
    const [left, top] = point(102, degrees).split(" ");
    svgElement("text", { x: left, y: top }, group).textContent = LETTERS[direction];
    groups[direction] = group;
  });
  svgElement("circle", { class: "launch", r: 7 }, rose);
  const paint = (direction, mark) => {
    groups[direction].setAttribute("class", mark);
    groups[direction].querySelector(".glyph").setAttribute("d", mark === "none" ? "" : SIGNS[mark]);
  };
  return { groups, paint };
}

/** The wind as a picture with its lines beside it; undefined for a wind without directions. `isSmall`: in a list, only with its colours. */
export function windRose(wind, { isSmall = false } = {}) {
  const lines = windLines(wind);
  if (!lines) return undefined;
  // The lines beside it say the same.
  const rose = svgElement("svg", { class: "rose", viewBox: "-120 -120 240 240", "aria-hidden": "true" });
  const { paint } = drawRose(rose);
  for (const direction of DIRECTIONS) paint(direction, markOf(wind, direction));
  return make("div", { className: isSmall ? "wind-view small" : "wind-view" }, rose, lines);
}

/**
 * The control of the form: first a mark, then the directions. A finger only taps, so the page still scrolls when it starts
 * on the rose; the mouse can also draw across several directions. `onChange` is called when a mark has changed.
 *
 * @returns `{ get, set, start }` for the wind as lists of directions by their states
 */
export function windControl({ marks: chooser, rose, lines, rest, clear, said }, onChange) {
  const marks = Object.fromEntries(DIRECTIONS.map((direction) => [direction, "none"]));
  const { groups, paint } = drawRose(rose);
  /** The one direction that the Tab key reaches; the arrows go to the others. */
  let current = DIRECTIONS[0];
  /** The published wind, to tell what is changed; undefined for a new place. */
  let published;

  for (const [mark, name] of Object.entries(MARKS)) {
    const input = make("input", { type: "radio", name: "wind-mark", value: mark, defaultChecked: mark === "good" });
    // The choice alone changes nothing in the form.
    input.addEventListener("input", (event) => event.stopPropagation());
    chooser.append(make("label", { className: `mark ${mark}` }, input, signOf(mark), make("span", {}, name)));
  }
  const chosenMark = () => chooser.querySelector("input:checked").value;

  DIRECTIONS.forEach((direction, index) => {
    const [group, degrees] = [groups[direction], index * 45];
    group.setAttribute("role", "button");
    group.setAttribute("data-direction", direction);
    svgElement("path", { class: "focus", d: wedge(34.5, 118, degrees - 22.3, degrees + 22.3) }, group);
  });

  const get = () => Object.fromEntries(WIND_STATES.map((state) => [state, DIRECTIONS.filter((direction) => marks[direction] === state)]));

  function show() {
    for (const direction of DIRECTIONS) {
      const [group, mark] = [groups[direction], marks[direction]];
      paint(direction, mark);
      group.setAttribute("aria-label", `${NAMES[direction]}: ${MARKS[mark]}`);
      group.setAttribute("tabindex", direction === current ? "0" : "-1");
    }
    const changes = published ? windChanges(published, get()) : "";
    lines.replaceChildren(
      ...(changes ? [make("p", { className: "changes" }, make("strong", {}, `${t("Changed")}:`), ` ${changes}`)] : []),
      windLines(get()) ?? t("No direction is marked yet."),
    );
  }

  /** Gives all these directions a mark. `text` is what a screen reader says. */
  function mark(directions, state, text) {
    said.textContent = text;
    const isChanged = directions.some((direction) => marks[direction] !== state);
    for (const direction of directions) marks[direction] = state;
    show();
    if (isChanged) onChange();
  }
  const markOne = (direction, state) => {
    current = direction;
    mark([direction], state, `${NAMES[direction]}: ${MARKS[state]}`);
  };

  const directionAt = ({ target }) => target.closest?.("[data-direction]")?.dataset.direction;
  let isDrawing = false;
  rose.addEventListener("pointerdown", (event) => {
    isDrawing = event.pointerType === "mouse" && event.button === 0;
    if (isDrawing && directionAt(event)) markOne(directionAt(event), chosenMark());
  });
  rose.addEventListener("pointerover", (event) => {
    // The button can have been released elsewhere.
    if (event.pointerType !== "mouse" || (event.buttons & 1) === 0) isDrawing = false;
    if (isDrawing && directionAt(event)) markOne(directionAt(event), chosenMark());
  });
  rose.addEventListener("click", (event) => {
    if (directionAt(event)) markOne(directionAt(event), chosenMark());
  });
  rose.addEventListener("keydown", (event) => {
    const direction = directionAt(event);
    if (!direction || event.ctrlKey || event.altKey || event.metaKey) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (step) {
      current = DIRECTIONS[(DIRECTIONS.indexOf(direction) + step + DIRECTIONS.length) % DIRECTIONS.length];
      show();
      groups[current].focus();
    } else if (event.key === "Enter" || event.key === " ") markOne(direction, chosenMark());
    else if (event.key === "Delete" || event.key === "Backspace") markOne(direction, "none");
    else return;
    event.preventDefault();
  });
  rest.addEventListener("click", () => {
    const others = DIRECTIONS.filter((direction) => marks[direction] === "none");
    if (others.length === DIRECTIONS.length) said.textContent = t("First mark the good or possible directions.");
    else if (others.length > 0) mark(others, "bad", `${LINES.bad}: ${lettersOf(others)}`);
  });
  clear.addEventListener("click", () => mark(DIRECTIONS, "none", t("No direction is marked.")));

  return {
    get,
    /** `before` is the published wind of a place that is corrected. */
    start(before) {
      published = before;
      this.set(before);
    },
    set(wind) {
      for (const direction of DIRECTIONS) marks[direction] = markOf(wind, direction);
      current = DIRECTIONS[0];
      said.textContent = "";
      show();
    },
  };
}
