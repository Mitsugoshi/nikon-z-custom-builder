// SPDX-License-Identifier: MIT
// Makes the camera host for the Nikon Z 7 from the person's own copy of Nikon's update file. Nothing of Nikon's is in this
// project: the recipe (packs/z7-tylermcm/host.json) holds the project's own code and the places where it is hooked in.
// The result is only handed out if it is, byte for byte, the host file that the project has run on its camera.
import { sha256 } from './sha256.js';

const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const stop = (code, detail) => { throw Object.assign(new Error(code), { code, detail }); };

const TABLE = Uint16Array.from({ length: 256 }, (_, n) => {
  let c = n << 8;
  for (let i = 0; i < 8; i++) c = (c << 1) ^ (c & 0x8000 ? 0x1021 : 0);
  return c;
});
export function crc16(data) {
  let c = 0;
  for (let i = 0; i < data.length; i++) c = ((c << 8) & 0xffff) ^ TABLE[(c >> 8) ^ data[i]];
  return c;
}

// What kind of file was chosen, for a helpful message when it is not the right one.
export function kind(name, data) {
  const at = (i, text) => [...text].every((c, n) => data[i + n] === c.charCodeAt(0));
  if (at(0, 'MZ')) return 'exe';
  if (at(0, 'PK') || at(0, 'Rar!') || at(0, '7z')) return 'zip';
  if (/\.dmg$/i.test(name) || at(data.length - 512, 'koly')) return 'dmg';
  if (/^z_?7_?2/i.test(name)) return 'z7ii';
  return 'other';
}

// Nikon's update file is stored XOR a repeating mask. The mask is worked out from places that are known to be zero;
// these are only positions ("samples", "anchor"). Returns the file without the mask, from its 32nd byte on.
export function unmask(file, { samples, anchor }) {
  const body = file.subarray(32), v = new Int16Array(512).fill(-1);
  const column = body.slice(anchor, anchor + 256).map(x => x ^ body[anchor]);
  v[0] = 0;
  for (const at of samples) {
    const row = (at >> 8) & 255, block = 256 + ((at >> 16) & 255), x = body[at] ^ column[at & 255];
    if (v[row] >= 0) {
      if (v[block] >= 0 && v[block] !== (v[row] ^ x)) stop('decode', 'mask');
      v[block] = v[row] ^ x;
    } else if (v[block] >= 0) v[row] = v[block] ^ x;
    else stop('decode', 'order');
  }
  if (v.includes(-1)) stop('decode', 'samples');
  const out = new Uint8Array(body.length);
  for (let i = 0; i < out.length; i += 256) {
    const high = v[(i >> 8) & 255] ^ v[256 + ((i >> 16) & 255)], end = Math.min(256, out.length - i);
    for (let n = 0; n < end; n++) out[i + n] = body[i + n] ^ column[n] ^ high;
  }
  out.set(body.subarray(0, 32));   // the first 32 bytes are not masked
  return out;
}

// The camera program inside the update file, by its name in the list at the start.
export function part(body, { name, size }) {
  const view = new DataView(body.buffer, body.byteOffset, body.length), count = view.getUint32(32);
  if (count > 16) stop('decode', 'list');
  for (let i = 0; i < count; i++) {
    const at = 48 + i * 32, label = String.fromCharCode(...body.subarray(at, at + 16)).replace(/\0+$/, '');
    if (label !== name) continue;
    const from = view.getUint32(at + 16);
    if (view.getUint32(at + 20) !== size || from + size > body.length) stop('decode', 'size');
    return body.subarray(from, from + size);
  }
  return stop('decode', 'name');
}

// step(name): "check" | "make" | "compare". Returns { name, data, sha256 }, or throws an error with a code:
// "size" and "file" = not Nikon's original file, "decode", "program" and "result" = nothing was made.
export async function makeHost(file, recipe, step = () => {}, name = '') {
  const { input, program, output } = recipe;
  await step('check');
  if (file.length !== input.size) stop('size', kind(name, file));
  if (await sha256(file) !== input.sha256) stop('file', kind(name, file));
  await step('make');
  const stock = part(unmask(file, input), program);
  if (await sha256(stock) !== program.sha256) stop('program');
  const tail = bytes(recipe.append), end = stock.length - 2, data = new Uint8Array(end + tail.length + 2);
  data.set(stock.subarray(0, end));
  data.set(tail, end);
  for (const [at, hex] of recipe.edits) data.set(hex.match(/../g).map(x => parseInt(x, 16)), at);
  const crc = crc16(data.subarray(0, -2));
  data.set([crc >> 8, crc & 255], data.length - 2);
  await step('compare');
  const sum = await sha256(data);
  if (data.length !== output.size || sum !== output.sha256) stop('result', sum);
  return { name: output.name, data, sha256: sum };
}
