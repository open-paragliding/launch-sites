// Tables as text. A missing value gives an empty field.

const cell = (value) => String(value ?? "").replace(/\s+/gu, " ").trim();
const quoted = (text) => (/[",]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

function tableText(columns, rows, separator, format) {
  return [columns, ...rows].map((row) => `${row.map((value) => format(cell(value))).join(separator)}\n`).join("");
}

export function tsvText(columns, rows) {
  return tableText(columns, rows, "\t", (text) => text);
}

export function csvText(columns, rows) {
  return tableText(columns, rows, ",", quoted);
}
