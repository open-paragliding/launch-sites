// A zip archive with a few files, and the way back for the check. The same files give the same bytes.

import { deflateRawSync, inflateRawSync } from "node:zlib";

const [LOCAL, CENTRAL, END] = [0x04034b50, 0x02014b50, 0x06054b50];
const [LOCAL_BYTES, CENTRAL_BYTES, END_BYTES] = [30, 46, 22];
const DEFLATED = 8;
const VERSION = 20;
/** 1 January 1980, the first day of the format: with a real time the hash would change without the content. */
const FIRST_DAY = (1 << 5) | 1;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
function crcOf(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Writes numbers of two or four bytes: `[[value, bytes], ...]`. */
function record(fields) {
  const bytes = Buffer.alloc(fields.reduce((sum, [, length]) => sum + length, 0));
  let at = 0;
  for (const [value, length] of fields) at = bytes.writeUIntLE(value, at, length);
  return bytes;
}

/** The archive of `files`, a map from the name of a file in ASCII letters to its text. */
export function zipOf(files) {
  const parts = [];
  const entries = [];
  let offset = 0;
  for (const [file, text] of files) {
    const [name, content] = [Buffer.from(file, "ascii"), Buffer.from(text, "utf8")];
    const packed = deflateRawSync(content, { level: 9 });
    const common = [[VERSION, 2], [0, 2], [DEFLATED, 2], [0, 2], [FIRST_DAY, 2], [crcOf(content), 4], [packed.length, 4], [content.length, 4], [name.length, 2], [0, 2]];
    const head = Buffer.concat([record([[LOCAL, 4], ...common]), name]);
    entries.push(record([[CENTRAL, 4], [VERSION, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name);
    parts.push(head, packed);
    offset += head.length + packed.length;
  }
  const list = Buffer.concat(entries);
  return Buffer.concat([...parts, list, record([[END, 4], [0, 2], [0, 2], [files.size, 2], [files.size, 2], [list.length, 4], [offset, 4], [0, 2]])]);
}

/** The files of an archive of zipOf as texts by their names. Fails when it is broken. */
export function readZip(bytes) {
  const end = bytes.length - END_BYTES;
  if (end < 0 || bytes.readUInt32LE(end) !== END) throw new Error("is no zip archive");
  const files = new Map();
  let at = bytes.readUInt32LE(end + 16);
  for (let number = bytes.readUInt16LE(end + 10); number > 0; number -= 1) {
    if (bytes.readUInt32LE(at) !== CENTRAL) throw new Error("has a broken list of files");
    const [crc, packed, size, nameLength, start] = [bytes.readUInt32LE(at + 16), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)];
    const name = bytes.toString("ascii", at + CENTRAL_BYTES, at + CENTRAL_BYTES + nameLength);
    if (bytes.readUInt32LE(start) !== LOCAL) throw new Error(`does not have ${name} where its list says`);
    const from = start + LOCAL_BYTES + nameLength;
    const content = inflateRawSync(bytes.subarray(from, from + packed));
    if (content.length !== size || crcOf(content) !== crc) throw new Error(`has a broken ${name}`);
    files.set(name, content.toString("utf8"));
    at += CENTRAL_BYTES + nameLength;
  }
  return files;
}
