// SPDX-License-Identifier: MIT
// node --test tests/link.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import zlib from 'node:zlib';
import { chooseUnits, crc32, linkImage, parseObject } from '../core/link.js';
import { cases, everything, only, openPack, without } from './link-cases.mjs';

const MIB = 1 << 20;
const find = (data, bytes) => {
  let count = 0;
  for (let at = data.indexOf(bytes[0]); at >= 0; at = data.indexOf(bytes[0], at + 1)) if (bytes.every((x, i) => data[at + i] === x)) count++;
  return count;
};
const ascii = text => [...text].map(c => c.charCodeAt());
const wide = text => ascii(text).flatMap(c => [c, 0]);

// The checks of the loader on the camera, plus the pointers one by one.
function inspect(file, magic) {
  const v = new DataView(file.buffer, file.byteOffset, file.length), u = at => v.getUint32(at, true);
  assert.equal(String.fromCharCode(...file.subarray(0, 4)), magic);
  const [version, target, size, image, bss, entry, count, crc] = [4, 8, 12, 16, 20, 24, 28, 32].map(u);
  assert.deepEqual([version, target, size], [1, 0x01700072, file.length]);
  for (let at = 36; at < 64; at += 4) assert.equal(u(at), 0);
  assert.equal(size, 64 + image + 4 * count);
  assert.equal(image % 64, 0);
  assert.ok(entry % 2 === 0 && entry < image);
  const blank = file.slice();
  blank.fill(0, 32, 36);
  assert.equal(crc, zlib.crc32 ? zlib.crc32(blank) : crc32(blank));
  let last = -4;
  for (let i = 0; i < count; i++) {
    const at = u(64 + image + 4 * i);
    assert.ok(at % 4 === 0 && at >= last + 4 && at + 4 <= image, 'pointer place');
    assert.ok(u(64 + at) < image + bss, 'pointer target');
    last = at;
  }
  return { image, bss, count };
}

for (const id of ['z7ii-upstream', 'z7ii-fork']) {
  const folder = fileURLToPath(new URL(`../packs/${id}`, import.meta.url)), { pack, parts, objects } = openPack(folder);
  const { 'Z72MAIN.BIN': main, 'Z72SMAIN.BIN': slave } = pack.link.images;
  const link = (image, picked) => linkImage(image, objects, picked, { marker: { ...pack.link.marker, value: '1a2b3c4d' } });

  test(`${id}: files of the pack`, () => {
    assert.equal(createHash('sha256').update(parts).digest('hex'), pack.link.sha256);
    for (const o of objects) parseObject(o);
    for (const card of pack.card) assert.ok(fs.statSync(`${folder}/${card.file}`).size, card.name);
    const magic = { 'Z72MAIN.BIN': 'Z72M', 'Z72SMAIN.BIN': 'Z72S' };
    for (const [name, { file, sha256 }] of Object.entries(pack.official)) {
      const data = zlib.gunzipSync(fs.readFileSync(`${folder}/${file}`));
      assert.equal(createHash('sha256').update(data).digest('hex'), sha256);
      inspect(data, magic[name]);
      assert.equal(find(data, ascii('custom.')), 0);
    }
  });

  for (const [name, picked] of Object.entries(cases(pack))) test(`${id}: ${name}, ${picked.size} features`, () => {
    const a = link(main, picked), b = link(slave, picked), m = inspect(a, 'Z72M'), s = inspect(b, 'Z72S');
    assert.ok(a.length <= 4 * MIB && m.image + m.bss <= 47 * MIB);
    assert.ok(s.image + s.bss + Math.ceil(b.length / 64) * 64 <= 15 * MIB);
    const custom = `${pack.source.version}-custom.1a2b3c4d\0`, full = picked.size === pack.features.length;
    assert.equal(find(a, ascii(custom)), full ? 0 : 1, 'version for the log');
    assert.equal(find(a, wide(custom)), full ? 0 : 1, 'version for the version page');
    assert.equal(find(a, ascii(pack.link.marker.text)) + find(a, wide(pack.link.marker.text)), 0, 'placeholder');
    assert.deepEqual(link(main, picked), a, 'the same again');
  });

  test(`${id}: every feature alone and everything without it`, () => {
    for (const { id: feature } of pack.features) {
      const name = feature.slice(4);
      for (const picked of [only(pack, name), without(pack, name)]) for (const image of [main, slave]) link(image, picked);
    }
  });

  test(`${id}: sizes`, () => {
    const none = only(pack), base = link(main, none).length;
    for (const f of pack.features) {
      if (f.fixed || f.needs.length || f.needsOne || pack.together.flat().includes(f.id)) continue;
      const real = link(main, only(pack, f.id.slice(4))).length - base + link(slave, only(pack, f.id.slice(4))).length - link(slave, none).length;
      const given = f.size + Object.values(pack.parts ?? {}).reduce((n, x) => n + (x.for[f.id] ?? 0), 0);   // with the shared parts
      assert.ok(Math.abs(real - given) < 2048 + given / 50, `${f.id}: ${given} given, ${real} linked`);
    }
  });

  test(`${id}: clear errors`, () => {
    const rest = everything(pack);
    rest.delete('z72_pixel_shift');   // pixel_merge needs it
    assert.throws(() => link(main, rest), /pixel_merge.* needs .*, which nothing in this selection has/);
    assert.throws(() => link({ ...main, limit: { ...main.limit, memory: MIB } }, everything(pack)), /too large: .* of memory/);
    assert.throws(() => link({ ...main, limit: { ...main.limit, file: 1000 } }, everything(pack)), /too large: file/);
    assert.throws(() => link({ ...slave, limit: { ...slave.limit, memory: 7.5 * MIB } }, everything(pack)), /while loading/);
    assert.throws(() => link({ ...main, entry: 'nothing' }, everything(pack)), /no entry/);
    assert.throws(() => linkImage(main, objects, only(pack), { marker: { ...pack.link.marker, text: '#none###', value: '1' } }), /build id/);
    assert.throws(() => linkImage(main, objects, only(pack), { marker: { ...pack.link.marker, value: '123456789' } }), /does not fit/);
    assert.throws(() => linkImage(main, [], everything(pack)), /not in the pack/);
    assert.throws(() => parseObject(new Uint8Array(100)), /not an ARM object/);
  });

  test(`${id}: left-out subject models are null in the companion`, () => {
    const count = picked => inspect(link(slave, picked), 'Z72S').count;
    assert.equal(count(only(pack, 'bird_af')) - count(only(pack)) >= 1, true);
    const units = chooseUnits(slave, objects, only(pack)).map(u => u.name);
    assert.deepEqual(units, ['sdk/core/subject_af_slave.c', 'generated/slave_models.c']);
  });
}
