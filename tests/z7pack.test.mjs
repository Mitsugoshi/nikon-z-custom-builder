// SPDX-License-Identifier: MIT
// The prebuilt pack for the Nikon Z 7: every selection the page allows has its file, and the file holds what was picked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { crc32, gunzipSync } from 'node:zlib';
import { all, resolve, untick } from '../core/select.js';
import { build } from '../core/build.js';

const root = new URL('../packs/z7-tylermcm/', import.meta.url);
const read = async path => new Uint8Array(await readFile(new URL(path, root)));
const pack = JSON.parse(await readFile(new URL('pack.json', root), 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const { switches, files } = pack.prebuilt;
const keyOf = picked => switches.map(id => picked.has(id) ? '1' : '0').join('');
const every = new Set(pack.features.map(f => f.id)), ZEBRAS = 'z7_photo_zebras';
const OFFICIAL = 'a70f79f5522b11cb76237072895cec143c0b7a5d932e04172b62c50fa0c68904';   // in the project's release notes

// Text that is in the module only together with the feature.
const TEXT = {
  z7_wide_af_detect: 'Wide-area AF detection', z7_subject_track: 'Subject tracking', z7_comp_ref: 'Composition reference',
  z7_af_area_roles: 'Z7AFR.DAT', z7_iso_double_press: 'Auto ISO double-press', z7_af_on_function: 'Custom AF-ON function',
  z7_subselector_nav: 'Sub-selector navigation', z7_raw_video: 'RAW movie recording', z7_screenshot: 'Z7SHOT.ON',
  z7_splash: 'Z7SPLASH.RFG', [ZEBRAS]: 'Z7ZBR.DAT',
};

// The checks of the camera host before it starts a module.
function hostAccepts(raw) {
  const w = at => raw.readUInt32LE(at), image = w(16), bss = w(20), count = w(28);
  assert.deepEqual([w(0), w(4), w(8), w(12)], [0x314d375a, 1, 0x03800007, raw.length]);
  assert.ok(raw.subarray(36, 64).every(x => !x) && image && image % 64 === 0 && image + bss <= 4 << 20 && raw.length <= 1 << 20);
  assert.ok(w(24) % 2 === 0 && w(24) < image && raw.length === 64 + image + 4 * count);
  assert.equal(crc32(raw.subarray(36), crc32(Buffer.alloc(4), crc32(raw.subarray(0, 32)))), w(32));
  for (let i = 0, last = -4; i < count; i++) {
    const at = w(64 + image + 4 * i);
    assert.ok(at % 4 === 0 && at > last && at <= image - 4 && w(64 + at) < image + bss);
    last = at;
  }
}

test('pack.json is complete', () => {
  assert.deepEqual([pack.format, pack.id, pack.kind, pack.firmware], [1, 'z7-tylermcm', 'prebuilt', 'C 3.80']);
  assert.match(pack.source.commit, /^[0-9a-f]{40}$/);
  assert.equal(every.size, pack.features.length);
  assert.deepEqual(pack.features.filter(f => !f.fixed).map(f => f.id), switches);
  assert.deepEqual(Object.keys(TEXT), switches);
  for (const f of pack.features) {
    for (const n of f.needs ?? []) assert.ok(every.has(n));
    if (f.fixed) assert.ok(f.fixed.en && f.fixed.zh, f.id); else assert.ok(f.size > 0, f.id);
  }
  for (const id of pack.together.flat()) assert.ok(switches.includes(id));
  assert.ok(pack.host.text.en && pack.host.text.zh && pack.host.guide.includes(pack.source.commit));
  assert.equal(pack.install.en.length, pack.install.zh.length);
});

test('every selection the page allows has a file, and there are no others', async () => {
  const keys = new Set();
  for (let bits = 0; bits < 2 ** switches.length; bits++) keys.add(keyOf(resolve(pack, switches.filter((_, i) => bits >> i & 1)).picked));
  assert.deepEqual([...keys].sort(), Object.keys(files).sort());
  assert.deepEqual((await readdir(new URL('variants/', root))).sort(), Object.values(files).map(f => f.file).filter(f => f.startsWith('variants/')).map(f => f.slice(9)).sort());
  let total = 0;
  for (const name of await readdir(root, { recursive: true })) total += (await stat(new URL(name, root))).isFile() ? (await stat(new URL(name, root))).size : 0;
  assert.ok(total < 25e6, `${total} bytes`);
});

test('every file is intact, would be accepted by the camera host and holds the picked features', async () => {
  for (const [key, f] of Object.entries(files)) {
    const raw = gunzipSync(await read(f.file));
    assert.equal(sha(raw), f.sha256, key);
    assert.equal(raw.length, f.bytes, key);
    hostAccepts(raw);
    switches.forEach((id, i) => assert.equal(raw.includes(TEXT[id]), key[i] === '1', `${key} ${id}`));
  }
  assert.equal(new Set(Object.values(files).map(f => f.sha256)).size, Object.keys(files).length);
});

test('everything ticked, zebras too: the project\'s own file', async () => {
  const module = (await build(pack, every, read)).files.find(f => f.name === 'Z7APP.BIN');
  assert.equal(sha(module.data), OFFICIAL);
  assert.deepEqual(Object.keys(files).filter(k => files[k].official), [keyOf(every)]);
  assert.equal(files[keyOf(every)].sha256, OFFICIAL);
});

test('the normal selection has no zebras, because they need another camera host', async () => {
  const start = all(pack);
  assert.deepEqual([...every].filter(id => !start.has(id)), [ZEBRAS]);
  const { files: out } = await build(pack, start, read), module = out.find(f => f.name === 'Z7APP.BIN');
  assert.equal(sha(module.data), files[keyOf(start)].sha256);
  assert.ok(!Buffer.from(module.data).includes(TEXT[ZEBRAS]));
  assert.ok(out.some(f => f.name.endsWith('LICENCES.TXT') && Buffer.from(f.data).includes('Copyright (c) 2026 WonderLantern')));
});

test('unticking a15 takes a16 with it, and the build is that file', async () => {
  const { picked, removed } = untick(pack, all(pack), 'z7_wide_af_detect');
  assert.deepEqual(removed, ['z7_subject_track']);
  const module = (await build(pack, picked, read)).files.find(f => f.name === 'Z7APP.BIN');
  assert.equal(sha(module.data), files['00111111110'].sha256);
});
