// A source and a combined set with one launch that has most fields, one that has few, and a landing place.

const LICENCE = { id: "CC-BY-4.0", name: "CC BY 4.0", url: "https://example.org/by" };
const TIME = "2026-01-02T03:04:05.678Z";
const text = (lang, words) => ({ source: "test", lang, text: words });

export function smallSets() {
  const set = {
    id: "test",
    kind: "source",
    title: "Test",
    licences: [LICENCE],
    sources: [
      { key: "test", name: "Test", url: "https://example.org/", licences: [LICENCE], attribution: "Data of Test.", attributionShort: "© Test", changes: "None.", dataDate: TIME },
    ],
    generatedAt: TIME,
    launches: [
      {
        id: "test:1", name: "Hill, \"north\"", lat: 46.7, lon: 7.75, elevation: 900, country: "CH", launchBy: ["hill"], sports: ["paragliding"],
        level: [{ system: "ippi", value: "4" }], wind: { good: ["N"], bad: ["S"] }, status: "restricted", official: false, surface: ["grass"],
        landings: [{ id: "test:landing-1", main: true }], walkMinutes: 5, radio: [{ source: "test", channel: "143.9875 MHz", use: "club" }],
        texts: { rules: [text("de", "Nur mit Erlaubnis."), text("en", "Ask first.")], warnings: [text("und", "<b>Lift</b>")] },
        links: [{ source: "test", url: "https://example.org/1" }], updated: "2026-01-01",
      },
      { id: "test:2", lat: 48, lon: 8 },
    ],
    landings: [{ id: "test:landing-1", name: "Meadow", lat: 46.69, lon: 7.76, kind: "top" }],
  };
  const joined = (places) => places.map((place) => ({ ...place, members: [place.id], from: { "*": ["test"] } }));
  return [set, { ...set, id: "all", kind: "combined", launches: joined(set.launches), landings: joined(set.landings) }];
}
