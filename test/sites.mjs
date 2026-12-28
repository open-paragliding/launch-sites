// Made-up sites for the tests.

const PROPERTIES = {
  name: "Test hill",
  place: "paragliding takeoff",
  countryCode: "at",
  takeoff_altitude: "1220",
  takeoff_description: "Meadow\nbelow the hut",
  landing_lat: "",
  landing_lng: "",
  takeoff_parking_lat: "",
  takeoff_parking_lng: "",
  landing_parking_lat: "",
  landing_parking_lng: "",
  N: "0",
  NE: "0",
  E: "1",
  SE: "2",
  S: "",
  SW: "0",
  W: "0",
  NW: "0",
  paragliding: "1",
  hanggliding: "0",
  thermals: "1",
  soaring: "0",
  winch: "0",
  xc: "",
  flatland: "0",
  pge_site_id: "",
  last_edit: "2024-05-01",
  pge_link: "",
  ffvl_site_id: "0",
  flight_rules: null,
  going_there: "",
  comments: "",
  weather: "",
};

export const LANDING = {
  site: "Test hill",
  landing_name: "",
  landing_lat: "47.1",
  landing_lng: "11.1",
  landing_altitude: "600",
  landing_description: "",
};

export const DATASET = {
  name: "Test source",
  url: "https://example.org/",
  license: "CC BY-SA 3.0",
  attribution: "Data by the test source.",
  generatedAt: "2026-01-02T03:04:05.678Z",
};

export function site(id, latitude, longitude, changes = {}) {
  const link = `http://example.org/?site=${id}`;
  return { id, latitude, longitude, ...PROPERTIES, pge_site_id: id, pge_link: link, ...changes };
}
