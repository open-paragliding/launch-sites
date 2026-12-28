// Checks of the fields of a JSON object: each field has a test for its value.

export const matches = (pattern) => (value) => typeof value === "string" && pattern.test(value);
export const text = (value) => typeof value === "string";
export const filledText = matches(/\S/u);
export const count = (value) => Number.isSafeInteger(value) && value >= 0;
export const timestamp = (value) =>
  text(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;

export function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the values of the given fields; other fields are allowed. */
export function valueErrors(value, fields) {
  if (!isObject(value)) return ["is not an object"];
  const errors = [];
  const names = Object.keys(fields);
  const missing = names.filter((name) => !Object.hasOwn(value, name));
  if (missing.length > 0) errors.push(`misses ${missing.join(", ")}`);
  for (const name of names) {
    if (Object.hasOwn(value, name) && !fields[name](value[name])) {
      errors.push(`has an invalid ${name}: ${JSON.stringify(value[name])}`);
    }
  }
  return errors;
}

/** Checks that an object has exactly the given fields, in their order and with valid values. */
export function fieldErrors(value, fields) {
  const errors = valueErrors(value, fields);
  if (!isObject(value)) return errors;
  const names = Object.keys(fields);
  const unknown = Object.keys(value).filter((name) => !Object.hasOwn(fields, name));
  if (unknown.length > 0) errors.unshift(`has unknown fields: ${unknown.join(", ")}`);
  const hasAll = unknown.length === 0 && names.every((name) => Object.hasOwn(value, name));
  if (hasAll && Object.keys(value).join() !== names.join()) errors.unshift("has its fields in another order");
  return errors;
}
