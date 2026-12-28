// SPDX-License-Identifier: MIT
// ZIP writer. Files are stored, not compressed.
import { crc32 } from './link.js';

// files: [{name, data}]; folder: optional folder inside the ZIP
export function zip(files, folder = '', date = new Date()) {
  const enc = new TextEncoder(), prefix = folder ? folder.replace(/\/*$/, '/') : '', parts = [], list = [];
  const year = Math.max(1980, date.getFullYear());
  const day = (year - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate();
  const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
  let at = 0;
  const record = (size, fields) => {
    const b = new Uint8Array(size), v = new DataView(b.buffer);
    for (const [o, bits, x] of fields) bits === 32 ? v.setUint32(o, x, true) : v.setUint16(o, x, true);
    return b;
  };
  for (const { name, data } of files) {
    const path = enc.encode(prefix + name), crc = crc32(data) >>> 0;
    const common = o => [[o, 16, 0x0800], [o + 4, 16, time], [o + 6, 16, day], [o + 8, 32, crc],
      [o + 12, 32, data.length], [o + 16, 32, data.length], [o + 20, 16, path.length]];
    const head = record(30, [[0, 32, 0x04034b50], [4, 16, 20], ...common(6)]);
    list.push(record(46, [[0, 32, 0x02014b50], [4, 16, 20], [6, 16, 20], ...common(8), [42, 32, at]]), path);
    parts.push(head, path, data);
    at += head.length + path.length + data.length;
  }
  const size = list.reduce((n, b) => n + b.length, 0);
  list.push(record(22, [[0, 32, 0x06054b50], [8, 16, files.length], [10, 16, files.length], [12, 32, size], [16, 32, at]]));
  const out = new Uint8Array(at + size + 22);
  let to = 0;
  for (const b of [...parts, ...list]) { out.set(b, to); to += b.length; }
  return out;
}
