// SPDX-License-Identifier: MIT
// A made-up update file in the format of Nikon's, with a recipe for it. Nothing in it is from Nikon. The file has to be a little
// over 16 MB, because the mask repeats only after that.
import { createHash } from 'node:crypto';

export const sha = data => createHash('sha256').update(data).digest('hex');
let seed = 7;
const noise = n => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 16);

export function madeUp() {
  seed = 7;
  const body = Buffer.alloc(0x1010000), at = 0x20000, size = 200000, name = 'eg1610_038000.bi';
  // a list of three parts, the program is the second one; the first 64 KB stay empty apart from that list
  body.writeUInt32BE(3, 32);
  [['one', 0x11000, 64], [name, at, size], ['three', 0x60000, 64]].forEach(([label, from, length], i) => {
    body.write(label, 48 + i * 32, 'latin1');
    body.writeUInt32BE(from, 48 + i * 32 + 16);
    body.writeUInt32BE(length, 48 + i * 32 + 20);
  });
  body.set(noise(size), at);
  body.set(noise(100000), 0x60000);
  const samples = [...Array.from({ length: 256 }, (_, b) => b << 16 | 32), ...Array.from({ length: 255 }, (_, r) => (r + 1) << 8)];
  for (const s of samples) body[s] = 0;
  const program = Buffer.from(body.subarray(at, at + size));

  const column = noise(256), row = noise(256), block = noise(256), masked = Buffer.from(body);
  for (let i = 32; i < masked.length; i++) masked[i] ^= column[i & 255] ^ row[i >> 8 & 255] ^ block[i >> 16 & 255];
  const file = Buffer.concat([noise(32), masked]);

  const edits = [[100, '0102'], [5000, 'aabbccdd'], [199990, 'ff']], append = Buffer.from('made-up loader');
  const made = Buffer.concat([program.subarray(0, -2), append]);
  for (const [to, hex] of edits) made.write(hex, to, 'hex');
  let crc = 0;
  for (const x of made) { crc ^= x << 8; for (let i = 0; i < 8; i++) crc = (crc << 1 ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff; }
  const want = Buffer.concat([made, Buffer.from([crc >> 8, crc & 255])]);
  return { file, want, recipe: {
    input: { name: 'Z_7_0380.bin', size: file.length, sha256: sha(file), anchor: 0x4000, samples },
    program: { name, size, sha256: sha(program) },
    output: { name: 'EG161080.BIN', size: want.length, sha256: sha(want) },
    edits, append: append.toString('base64') } };
}
