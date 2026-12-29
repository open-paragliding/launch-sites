// Checks of the fields of a JSON object: each field has a test for its value.

export const matches = (pattern) => (value) => typeof value === "string" && pattern.test(value);
export const text = (value) => typeof value === "string";
export const filledText = matches(/\S/u);
export const count = (value) => Number.isSafeInteger(value) && value >= 0;
export const timestamp = (value) =>
  text(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
/** A day as YYYY-MM-DD that exists. */
export const day = (value) => matches(/^\d{4}-\d{2}-\d{2}$/u)(value) && timestamp(`${value}T00:00:00.000Z`);

export const within = (limit) => (value) => typeof value === "number" && Math.abs(value) <= limit;
export const listOf = (allowed) => (value) => Array.isArray(value) && value.every((entry) => allowed.includes(entry));
/** Marks a field that an object may lack. */
export const optional = (check) => Object.assign((value) => check(value), { optional: true });

export function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the values of the given fields; other fields are allowed. The messages show no texts: a text can hold a contact. */
export function valueErrors(value, fields) {
  if (!isObject(value)) return ["is not an object"];
  const errors = [];
  const names = Object.keys(fields);
  const missing = names.filter((name) => !fields[name].optional && !Object.hasOwn(value, name));
  if (missing.length > 0) errors.push(`misses ${missing.join(", ")}`);
  for (const name of names) {
    if (Object.hasOwn(value, name) && !fields[name](value[name])) {
      const shown = ["number", "boolean"].includes(typeof value[name]) ? `: ${value[name]}` : "";
      errors.push(`has an invalid ${name}${shown}`);
    }
  }
  return errors;
}

/** Checks that an object has the given fields and no others, in their order and with valid values. */
export function fieldErrors(value, fields) {
  const errors = valueErrors(value, fields);
  if (!isObject(value)) return errors;
  const names = Object.keys(fields);
  const unknown = Object.keys(value).filter((name) => !Object.hasOwn(fields, name));
  if (unknown.length > 0) errors.unshift(`has unknown fields: ${unknown.join(", ")}`);
  const hasAll = unknown.length === 0 && names.every((name) => fields[name].optional || Object.hasOwn(value, name));
  const ordered = names.filter((name) => Object.hasOwn(value, name));
  if (hasAll && Object.keys(value).join() !== ordered.join()) errors.unshift("has its fields in another order");
  return errors;
}

/** The fields of the list that have a value in `raw`, in the order of the list. */
export function filledFields(raw, names) {
  return Object.fromEntries(
    names.filter((name) => raw[name] !== undefined && raw[name] !== null && raw[name] !== "").map((name) => [name, raw[name]]),
  );
}
