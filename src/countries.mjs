// A few places are in more than one country in OpenStreetMap. We follow it there: such a place has `countries`, all of
// them by the alphabet, instead of the one `country` that its source names.

/** `outline` is drawn by hand, only as exact as launches and landing places need it: longitude, latitude. */
const SHARED_AREAS = [
  {
    countries: ["RU", "UA"],
    outline: [
      [32.3, 45.3], [33.5, 46.08], [33.7, 46.2], [34.3, 46.05], [34.75, 45.95], [35.0, 45.75], [35.6, 45.5], [36.62, 45.48],
      [36.62, 45.0], [35.5, 44.7], [34.2, 44.2], [33.3, 44.3], [32.3, 45.0],
    ],
  },
];

const isInside = ({ lat, lon }, outline) =>
  outline.reduce((inside, [x, y], index) => {
    const [previousX, previousY] = outline.at(index - 1);
    const isCrossed = y > lat !== previousY > lat && lon < ((previousX - x) * (lat - y)) / (previousY - y) + x;
    return isCrossed ? !inside : inside;
  }, false);

/** The launch or landing place with `countries` instead of `country` where it is in more than one; else as it is. */
export function withCountries(site) {
  const area = SHARED_AREAS.find(({ outline }) => isInside(site, outline));
  if (!area) return site;
  const { country, ...rest } = site;
  return { ...rest, countries: [...area.countries] };
}
