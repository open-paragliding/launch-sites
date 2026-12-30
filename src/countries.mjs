// A few places are in more than one country in OpenStreetMap. In the combined sets such a place has `countries` too, all
// of them by the alphabet, so it is found under each. `country` stays what the source says.

/** `outline` is drawn by hand, only as exact as launches and landing places need it: longitude, latitude. */
const SHARED_AREAS = [
  {
    countries: ["RU", "UA"],
    outline: [
      [32.3, 45.3], [33.5, 46.08], [33.7, 46.2], [34.3, 46.05], [34.75, 45.95], [35.0, 45.75], [35.6, 45.5], [36.62, 45.48],
      [36.62, 45.0], [35.5, 44.7], [34.2, 44.2], [33.3, 44.3], [32.3, 45.0],
    ],
  },
  // The summit of Mont Blanc.
  {
    countries: ["FR", "IT"],
    outline: [[6.861, 45.8318], [6.865, 45.833], [6.867, 45.8372], [6.8725, 45.8372], [6.87, 45.832], [6.8685, 45.825], [6.864, 45.8285]],
  },
];

const isInside = ({ lat, lon }, outline) =>
  outline.reduce((inside, [x, y], index) => {
    const [previousX, previousY] = outline.at(index - 1);
    const isCrossed = y > lat !== previousY > lat && lon < ((previousX - x) * (lat - y)) / (previousY - y) + x;
    return isCrossed ? !inside : inside;
  }, false);

/** The launch or landing place, with `countries` where it is in more than one. */
export function withCountries(site) {
  const area = SHARED_AREAS.find(({ outline }) => isInside(site, outline));
  return area ? { ...site, countries: [...area.countries] } : site;
}
