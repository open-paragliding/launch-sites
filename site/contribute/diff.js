// What has changed in a text, word by word. Nothing here touches the page. Tests: test/diff.test.mjs.

/** The steps of the comparison grow with the product of the lengths. Above this the middle counts as replaced as a whole. */
const MAX_STEPS = 4_000_000;

/** Words, signs and spaces. Languages that write without spaces need the segmenter; a browser without it takes their text by signs. */
function partsOf(text) {
  if (typeof Intl.Segmenter === "function") return Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text), ({ segment }) => segment);
  return text.match(/[\p{L}\p{M}\p{N}]+|\s+|[^\p{L}\p{M}\p{N}\s]/gu) ?? [];
}

/** The longest common parts of two lists as `[type, part]`, with what is removed before what is added in its place. */
function compare(before, after) {
  if (before.length * after.length > MAX_STEPS) return [...before.map((part) => ["removed", part]), ...after.map((part) => ["added", part])];
  const width = after.length + 1;
  const common = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * width + j] = before[i] === after[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const steps = [];
  let [i, j] = [0, 0];
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) steps.push(["same", before[i++]]), (j += 1);
    else if (j === after.length || (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) steps.push(["removed", before[i++]]);
    else steps.push(["added", after[j++]]);
  }
  return steps;
}

/**
 * Two versions of a text as `{ before, after }`, each a list of `{ text, isChanged }` that together are that version. A space between
 * two changed words belongs to the change.
 */
export function textDiff(before, after) {
  const [a, b] = [partsOf(before), partsOf(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const steps = compare(a.slice(start, a.length - end), b.slice(start, b.length - end));
  const sides = { before: [], after: [] };
  const add = (side, text, isChanged) => {
    const last = sides[side].at(-1);
    if (last?.isChanged === isChanged) last.text += text;
    else if (text !== "") sides[side].push({ text, isChanged });
  };
  const addSame = (text) => ["before", "after"].forEach((side) => add(side, text, false));
  addSame(a.slice(0, start).join(""));
  steps.forEach(([type, text], index) => {
    if (type === "removed") add("before", text, true);
    else if (type === "added") add("after", text, true);
    else if (/^[^\S\n]+$/u.test(text) && isBetweenChanges(steps, index)) ["before", "after"].forEach((side) => add(side, text, sides[side].at(-1)?.isChanged ?? false));
    else addSame(text);
  });
  addSame(a.slice(a.length - end).join(""));
  return sides;
}
const isBetweenChanges = (steps, index) => [steps[index - 1], steps[index + 1]].every((step) => step && step[0] !== "same");
