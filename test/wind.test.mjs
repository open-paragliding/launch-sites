// The one rose of the page, drawn into a small document of its own.

import assert from "node:assert/strict";
import { before, test } from "node:test";

import { DIRECTIONS } from "../site/contribute/form.js";

class Element {
  constructor(tag) { Object.assign(this, { tag, attributes: {}, children: [], className: "", textContent: "" }); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  addEventListener() {}
  get classes() { return this.attributes.class ?? this.className; }
  querySelectorAll(name) { return this.children.flatMap((child) => (child instanceof Element ? [...(child.classes === name ? [child] : []), ...child.querySelectorAll(name)] : [])); }
  querySelector(selector) { return this.querySelectorAll(selector.slice(1))[0]; }
  get text() { return this.textContent + this.children.map((child) => child.text ?? child).join(""); }
}

let windChanges, windControl, windRose;
before(async () => {
  globalThis.document = { documentElement: { lang: "en" }, createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
  ({ windChanges, windControl, windRose } = await import("../site/contribute/wind.js"));
});

const WIND = { good: ["N", "NE"], possible: [], bad: ["SW"] };
/** The marks of the eight directions of a drawn rose. */
const marksOf = (rose) => rose.children.slice(0, DIRECTIONS.length).map(({ classes }) => classes);

test("the rose shows each direction with its mark and the lines beside it", () => {
  for (const options of [{}, { isSmall: true }]) {
    const view = windRose(WIND, options);
    assert.deepEqual(marksOf(view.querySelector(".rose")), ["good", "good", "none", "none", "none", "bad", "none", "none"]);
    assert.match(view.text, /Good from: N, NE.*Bad from: SW/u);
  }
  assert.equal(windRose({ good: [], possible: [], bad: [] }), undefined);
  assert.equal(windRose(undefined), undefined);
});

test("what is another mark now is said by its directions", () => {
  assert.equal(windChanges(WIND, WIND), "");
  assert.equal(windChanges(WIND, { ...WIND, possible: ["SW"], bad: [] }), "SW: Bad → Possible");
  assert.equal(windChanges(WIND, { good: [], possible: [], bad: ["SW", "E"] }), "N, NE: Good → Not known; E: Not known → Bad");
  assert.equal(windChanges(undefined, { good: ["S"] }), "S: Not known → Good");
});

test("the control of the form is the same rose, and tells what differs from the published wind", () => {
  const parts = Object.fromEntries(["marks", "rose", "lines", "rest", "clear", "said"].map((name) => [name, new Element(name)]));
  const control = windControl(parts, () => {});
  control.start(WIND);
  assert.deepEqual(control.get(), WIND);
  assert.deepEqual(marksOf(parts.rose), marksOf(windRose(WIND).querySelector(".rose")));
  assert.doesNotMatch(parts.lines.text, /Changed/u);
  control.set({ ...WIND, bad: [] });
  assert.match(parts.lines.text, /Changed: SW: Bad → Not known/u);
  control.start(undefined);
  assert.equal(parts.lines.text, "No direction is marked yet.");
});
