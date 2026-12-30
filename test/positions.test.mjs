import assert from "node:assert/strict";
import { test } from "node:test";

import { readValues } from "../site/contribute/form.js";
import { isLikePosition, isNumberPair, positionProblem, readMapLink, readPosition, readTypedPosition } from "../site/contribute/positions.js";

const positionProblemText = (text) => positionProblem(text).join(" ");
const PLACE = { lat: 47.66, lon: 11.52 };
const all = (texts, expected, read = readPosition) => {
  for (const text of texts) assert.deepEqual(read(text), expected, text);
};

test("decimal degrees are read with signs, letters and clear decimal commas", () => {
  all(["47.66, 11.52", "47.66,11.52", "47.66 11.52", "47.66; 11.52", "47.66N 11.52E", "N47.66 E11.52", "n 47.66, e 11.52", "11.52E 47.66N", "47.66° N, 11.52° E",
    "47.66° 11.52°", "47,66 11,52", "47,66, 11,52", "47,66; 11,52", "47,66N 11,52E", "N 47,66, E 11,52"], PLACE);
  all(["47, 12", "47 12", "47.0,12", "47N 12E", "47N,12E"], { lat: 47, lon: 12 });
  all(["-22.3, -166.4", "22.3S 166.4W", "S22.3 W166.4", "−22.3, −166.4"], { lat: -22.3, lon: -166.4 });
});

test("degrees with minutes and seconds are read with all usual signs", () => {
  const place = { lat: 47.663333, lon: 11.523333 };
  all(["47°39'48\"N 11°31'24\"E", "47° 39′ 48″ N, 11° 31′ 24″ E", "N 47º39’48” E 11º31’24”", "47°39'48'' N 11°31'24'' E", "47°39'48\" 11°31'24\"",
    "47°39.8'N 11°31.4'E", "N 47° 39.800 E 011° 31.400", "N47 39.8 E11 31.4", "47 39 48 N 11 31 24 E", "47°39,8'N 11°31,4'E", "47°39,8'11°31,4'"], place);
  assert.deepEqual(readPosition("0°30'S 0°30'W"), { lat: -0.5, lon: -0.5 });
  assert.deepEqual(readPosition("-0°30', 11°"), { lat: -0.5, lon: 11 });
});

test("what is no position or has two meanings is refused", () => {
  all(["", "47", "47,123", "-47,12", "47,12 11", "47,6634,11,5233", "47 39 11 31", "47.66O 11.52N", "47.66N 11.52N", "-47.66N 11.52E", "N47.66 11.52E", "47°60'N 11°E",
    "47.5°30'N 11°E", "91, 11", "47, 181", "0, 0", "0660 1234567", "066 123", "+43 66", "47-11", "01 23 45 67 89", "12.34.56.78", "Zone 24", "47.66, 11.52, 3"], undefined);
  // A comma that can also be a decimal comma never gives a rest of one number to the other.
  all(["47°60,11°", "47°39'60,11°", "47°12,5°"], undefined);
  for (const position of ["47°60,11°", "47°39'60,11°"]) {
    const { problems } = readValues({ "change-type": "add", "place-kind": "launch", "site-name": "New hill", position, observed: "2026-08-15", basis: "I flew there" });
    assert.deepEqual(problems.map(({ field }) => field), ["position"], position);
  }
  assert.match(positionProblemText("47.66N 11.52O"), /“O” is east in German and west in French/u);
  assert.match(positionProblemText("47,123"), /decimal comma or two numbers/u);
  assert.match(positionProblemText("47,12 11"), /not clear which commas/u);
});

test("the links of web maps give their marked place, or else their middle", () => {
  all(["https://www.google.com/maps/@47.66,11.52,15z", "https://www.google.com/maps/place/Hill/@47.1,11.1,15z/data=!3m1!4b1!4m5!3m4!8m2!3d47.66!4d11.52", "https://maps.google.com/?q=47.66,11.52",
    "https://www.google.com/maps/search/?api=1&query=47.66%2C11.52", "https://www.openstreetmap.org/#map=15/47.66/11.52", "https://www.openstreetmap.org/?mlat=47.66&mlon=11.52#map=15/47.1/11.1",
    "https://openlaunches.org/contribute/#map=14/47.66/11.52&place=pge:1", "geo:47.66,11.52?z=15"], PLACE, readMapLink);
  all(["https://maps.app.goo.gl/abc", "https://example.org/", "javascript:alert(1)"], undefined, readTypedPosition);
  assert.match(positionProblemText("https://maps.app.goo.gl/abc"), /short link/u);
});

test("a mark that cannot be read, or a second one that differs, is not replaced by the middle of the map", () => {
  all(["https://maps.google.com/?q=47,11&ll=48.2,12.7"], { lat: 47, lon: 11 }, readMapLink);
  all(["https://maps.google.com/?q=Hill&ll=48.2,12.7", "https://maps.google.com/?q=47.66&ll=48.2,12.7", "https://www.google.com/maps/@47.1,11.1,15z/data=!3d47.66", "https://www.google.com/maps/@47.1,11.1,15z/data=!3d97.66!4d11.52",
    "https://www.openstreetmap.org/?mlat=97&mlon=11.52#map=15/47.1/11.1", "https://www.openstreetmap.org/?mlat=47.66#map=15/47.1/11.1", "https://www.openstreetmap.org/?mlat=x&mlon=y#map=15/47.1/11.1",
    "https://www.openstreetmap.org/?mlat=47.66&mlon=11.52&q=47.1,11.1",
    "https://maps.google.com/?q=47,11&q=48,12", "https://maps.google.com/?query=47,11&query=48,12", "https://www.openstreetmap.org/?mlat=47&mlat=48&mlon=11", "https://www.openstreetmap.org/?mlat=47&mlon=11&mlon=12"], undefined, readMapLink);
});

test("two numbers that are no clear position are searched for no name", () => {
  for (const text of ["1,2", "0,0", "47,12 11", "91, 11"]) assert.deepEqual([readTypedPosition(text), isNumberPair(text)], [undefined, true], text);
  for (const text of ["47", "Zone 24, 3", "Brauneck"]) assert.ok(!isNumberPair(text), text);
});

test("a name with a number is not taken for a position", () => {
  for (const text of ["47,12 11", "47.66N 11", "47°39'", "https://example.org/"]) assert.ok(isLikePosition(text), text);
  for (const text of ["Zone 24", "Brauneck", "SE", "Startplatz 2"]) assert.ok(!isLikePosition(text), text);
});
