// SPDX-License-Identifier: MIT
// core/host.js with a made-up update file, and the recipe for the Z 7. Nikon's file is not here, so the real result cannot be tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crc16, kind, makeHost, unmask } from '../core/host.js';
import { madeUp, sha } from './made-up-z7.mjs';

const { file, want, recipe } = madeUp();
const refuses = (data, r, code, detail, name = 'Z_7_0380.bin') =>
  assert.rejects(makeHost(data, r, undefined, name), e => { assert.equal(e.code, code); if (detail) assert.equal(e.detail, detail); return true; });

test('the checksum is the one of this kind of file', () => assert.equal(crc16(Buffer.from('123456789')), 0x31c3));

test('the right file gives the host, byte for byte, and every step is told', async () => {
  const steps = [], before = sha(file), made = await makeHost(new Uint8Array(file), recipe, x => { steps.push(x); });
  assert.deepEqual(steps, ['check', 'make', 'compare']);
  assert.deepEqual([made.name, made.sha256, made.data.length], ['EG161080.BIN', sha(want), want.length]);
  assert.ok(want.equals(made.data));
  assert.equal(crc16(made.data), 0);
  assert.equal(sha(file), before, 'the chosen file stays as it is');
});

test('another file is refused, also when only one byte is different', async () => {
  await refuses(file.subarray(0, -1), recipe, 'size', 'other');
  await refuses(Buffer.alloc(0), recipe, 'size', 'other');
  for (const at of [0, 40, 0x20000, file.length - 1]) {
    const other = Buffer.from(file);
    other[at] ^= 1;
    await refuses(other, recipe, 'file', 'other');
  }
  await refuses(Buffer.from('MZ and more'), recipe, 'size', 'exe', 'Setup.exe');
});

test('what kind of file it is', () => {
  const end = Buffer.alloc(600);
  end.write('koly', 600 - 512);
  for (const [name, data, is] of [['a.bin', 'MZ', 'exe'], ['a.bin', 'PK', 'zip'], ['a.bin', 'Rar!', 'zip'], ['a.bin', '7z', 'zip'], ['A.DMG', 'x', 'dmg'], ['a.bin', end, 'dmg'],
    ['Z7_2_0170.bin', 'x', 'z7ii'], ['Z_7_0380.bin', 'x', 'other'], ['Z_7_0200.bin', 'x', 'other'], ['Z_6_0380.bin', '', 'other']]) {
    assert.equal(kind(name, Buffer.from(data)), is, `${name} ${is}`);
  }
});

test('nothing is handed out when a part of the work has another result', async () => {
  const change = (k, v) => ({ ...recipe, [k]: { ...recipe[k], ...v } }), zeros = '0'.repeat(64);
  await refuses(file, change('output', { sha256: zeros }), 'result');
  await refuses(file, change('output', { size: want.length + 1 }), 'result');
  await refuses(file, { ...recipe, edits: recipe.edits.slice(1) }, 'result');
  await refuses(file, change('program', { sha256: zeros }), 'program');
  await refuses(file, change('program', { name: 'another' }), 'decode', 'name');
  await refuses(file, change('program', { size: 1 }), 'decode', 'size');
  await refuses(file, change('input', { samples: recipe.input.samples.slice(0, -1) }), 'decode', 'samples');
  await refuses(file, change('input', { samples: recipe.input.samples.toReversed() }), 'decode', 'order');
});

test('the recipe for the Z 7 is complete and holds no bytes of Nikon\'s', () => {
  const r = JSON.parse(readFileSync(new URL('../packs/z7-tylermcm/host.json', import.meta.url), 'utf8'));
  // only these fields: whatever is new has to be looked at
  const fields = (x, at = '') => Object.entries(x).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? fields(v, `${at}${k}.`) : [at + k]);
  assert.deepEqual(fields(r), ['format', 'camera', 'firmware', 'api', 'source.name', 'source.commit', 'source.licence', 'source.build', 'source.notes',
    'input.name', 'input.size', 'input.sha256', 'input.anchor', 'input.samples', 'program.name', 'program.size', 'program.sha256',
    'output.name', 'output.size', 'output.sha256', 'code.size', 'code.sha256', 'edits', 'append']);
  assert.deepEqual([r.format, r.camera, r.firmware, r.api], [1, 'Nikon Z 7', 'C 3.80', 44]);
  // from the notes of the project and from Nikon's page
  assert.deepEqual([r.input.name, r.input.size, r.input.sha256], ['Z_7_0380.bin', 34472614, '07cf19513ada5b770caec4cfc3531a6734c48aede28dcec037f0f8374ef441a2']);
  assert.deepEqual([r.output.name, r.output.size, r.output.sha256], ['EG161080.BIN', 33058842, 'f479950ea8188f1de337719bda34dc3765f397c97d79759349ec21566d58f140']);
  const code = Buffer.from(r.append, 'base64');
  assert.equal(r.program.size + code.length, r.output.size);
  assert.equal(sha(code.subarray(0, r.code.size)), r.code.sha256);
  let end = 0;
  for (const edit of r.edits) {
    assert.equal(edit.length, 2, 'a position and the new bytes, not the old ones');
    const [at, hex] = edit;
    assert.ok(Number.isInteger(at) && at >= end, 'in order, not overlapping');
    assert.match(hex, /^(?:[0-9a-f]{2}){1,16}$/);
    end = at + hex.length / 2;
  }
  assert.ok(end <= r.program.size - 2, 'inside the program');
  assert.ok(r.input.samples.every(at => Number.isInteger(at) && at >= 32 && at < r.input.size - 32));
  unmask(new Uint8Array(r.input.size), r.input);   // throws if the samples do not give the whole mask
});
