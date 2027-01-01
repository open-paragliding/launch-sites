// The queue of contributions in Firestore, by its REST API. The page uses it with the token of a person, bound by
// firestore.rules; src/queue-worker.mjs uses the same functions with its key.
//
// queue/<uid>-<day>-<slot>   an entry. Its time is in `sent` while it waits, then in `taken`, at last in `finished`
// people/<uid>               number of the contributor, count of the contributions taken, ban
// leaving/<uid>              the person wants all of this deleted

/** Entries of an account on a day (UTC); firestore.rules has the same number. */
export const PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Of a title, in letters; the rules allow twice as many, because they count some letters as two. */
const MAX_LABEL = 100;
const TIMEOUT_MS = 20_000;

function encode(value) {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (Number.isSafeInteger(value)) return { integerValue: String(value) };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  throw new Error("This kind of value is not used in the queue");
}

/** A value of the queue; of any other kind, which nobody has written on purpose, undefined. Times are texts. */
function decode({ stringValue, booleanValue, integerValue, timestampValue, arrayValue }) {
  if (integerValue !== undefined) return Number(integerValue);
  if (arrayValue) return (arrayValue.values ?? []).map(decode);
  return stringValue ?? booleanValue ?? timestampValue;
}

const mapValues = (object, change) => Object.fromEntries(Object.entries(object).map(([name, value]) => [name, change(value)]));

/**
 * The database. `token` gives the token for a request. An error has `code`, such as PERMISSION_DENIED, or UNREACHABLE; its
 * message names no document, because the ids of documents hold those of accounts and the log of the worker is public.
 */
export function openQueue({ projectId, token, fetch = globalThis.fetch.bind(globalThis), origin = "https://firestore.googleapis.com" }) {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const nameOf = (path) => `${root}/${path}`;

  async function request(action, body) {
    const authorization = `Bearer ${await token()}`;
    let response;
    let answer;
    try {
      response = await fetch(`${origin}/v1/${root}:${action}`, {
        method: "POST",
        headers: { Authorization: authorization, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      answer = await response.json();
    } catch {
      if (!response || response.ok) throw Object.assign(new Error(`Firestore ${action}: no answer`), { code: "UNREACHABLE" });
    }
    if (response.ok) return answer;
    const code = (Array.isArray(answer) ? answer[0] : answer)?.error?.status ?? `HTTP_${response.status}`;
    throw Object.assign(new Error(`Firestore ${action}: ${code}`), { code });
  }

  const documentOf = ({ name, fields = {}, updateTime }) => ({ path: name.slice(root.length + 1), updateTime, data: mapValues(fields, decode) });

  return {
    /** The documents of a collection as `{ documents, time }`; `time` is that of the server. */
    async list(collection, { where, orderBy, limit }) {
      const filter = where && { fieldFilter: { field: { fieldPath: where[0] }, op: where[1], value: encode(where[2]) } };
      const structuredQuery = {
        from: [{ collectionId: collection }],
        ...(filter && { where: filter }),
        ...(orderBy && { orderBy: [{ field: { fieldPath: orderBy } }] }),
        limit,
      };
      const answer = await request("runQuery", { structuredQuery });
      return { documents: answer.filter((it) => it.document).map((it) => documentOf(it.document)), time: new Date(answer[0].readTime) };
    },
    /** A document, or null. */
    async read(path) {
      const [{ found }] = await request("batchGet", { documents: [nameOf(path)] });
      return found ? documentOf(found) : null;
    },
    /** Does all writes or none. Returns the new `updateTime` of each document, none for a deleted one. */
    async commit(writes) {
      const { writeResults } = await request("commit", {
        writes: writes.map(({ path, data, now, condition }) => ({
          ...(data ? { update: { name: nameOf(path), fields: mapValues(data, encode) } } : { delete: nameOf(path) }),
          ...(now && { updateTransforms: [{ fieldPath: now, setToServerValue: "REQUEST_TIME" }] }),
          ...(condition && { currentDocument: condition }),
        })),
      });
      return (writeResults ?? []).map((result) => result?.updateTime);
    },
  };
}

const ownEntries = (queue, uid) => queue.list("queue", { where: ["uid", "EQUAL", uid], limit: 300 });

/** What became of the entries of a person, the newest first. */
export async function readEntries(queue, uid) {
  const { documents } = await ownEntries(queue, uid);
  const shown = documents.map(({ data }) => data).filter(({ state }) => state !== "withdrawn");
  return shown.sort((a, b) => b.day - a.day || b.slot - a.slot);
}

export const isWaiting = ({ state }) => state === "waiting";

const sortKeys = (_, value) =>
  value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
/**
 * The key of a contribution, in the form that firestore.rules want: from its values alone, so it is the same from every tab,
 * from a draft, and when it is sent again after a lost answer.
 */
export async function entryKey(values) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(values, sortKeys))));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 36);
}

/**
 * Puts a contribution into the queue. `key` is that of this contribution: sent again, after a lost answer or from another
 * tab, it stays one entry. Returns `sent`, or `limit` when the day has no free slot.
 */
export async function sendEntry(queue, { uid, key, label, consent, values }) {
  for (let attempt = 1; ; attempt += 1) {
    const { documents, time } = await ownEntries(queue, uid);
    if (documents.some(({ data }) => data.key === key && data.state !== "refused")) return "sent";
    const day = Math.floor(time.getTime() / DAY_MS);
    const used = documents.filter(({ data }) => data.day === day).map(({ data }) => data.slot);
    const slot = Array.from({ length: PER_DAY }, (_, index) => index + 1).find((number) => !used.includes(number));
    if (!slot) return "limit";
    const data = { uid, day, slot, state: "waiting", key, label: [...label.toWellFormed()].slice(0, MAX_LABEL).join(""), consent, content: JSON.stringify(values) };
    try {
      await queue.commit([{ path: `queue/${uid}-${day}-${slot}`, data, now: "sent", condition: { exists: false } }]);
      return "sent";
    } catch (error) {
      // Another tab has taken the slot, or the answer was lost: the list says which.
      if (attempt === 3 || !["ALREADY_EXISTS", "FAILED_PRECONDITION", "ABORTED", "UNREACHABLE"].includes(error.code)) throw error;
    }
  }
}

const withdrawal = ({ uid, day, slot }) => ({
  path: `queue/${uid}-${day}-${slot}`,
  data: { uid, day, slot, state: "withdrawn" },
  now: "finished",
  condition: { exists: true },
});

export const withdrawEntry = (queue, entry) => queue.commit([withdrawal(entry)]);

/** Empties what waits and asks the worker to delete the rest. */
export async function leaveQueue(queue, uid) {
  const { documents } = await ownEntries(queue, uid);
  const waiting = documents.map(({ data }) => data).filter(isWaiting);
  // The wish is written once. It can be there already when deleting the account itself has failed before.
  const wish = (await queue.read(`leaving/${uid}`)) ? [] : [{ path: `leaving/${uid}`, data: {}, now: "at", condition: { exists: false } }];
  if (waiting.length + wish.length > 0) await queue.commit([...waiting.map(withdrawal), ...wish]);
}

/** The number of the contributor; undefined before the first contribution was checked. */
export const readNumber = async (queue, uid) => (await queue.read(`people/${uid}`))?.data.number;

/** Whether the account is banned. */
export const isBanned = async (queue, uid) => (await queue.read(`people/${uid}`))?.data.banned === true;
