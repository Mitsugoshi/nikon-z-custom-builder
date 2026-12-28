// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { build, buildId, INFO } from '../core/build.js';
import { all, always, resolve, untick } from '../core/select.js';
import { plain, sha256 } from '../core/sha256.js';
import { zip } from '../core/zip.js';

const hash = d => createHash('sha256').update(d).digest('hex');
const text = d => new TextDecoder().decode(d);
function load(root) {
  const dir = new URL(root, import.meta.url), log = [];
  return { pack: JSON.parse(readFileSync(new URL('pack.json', dir))), log,
    read: async p => { log.push(p); return new Uint8Array(readFileSync(new URL(p, dir))); } };
}
const file = (r, name) => r.files.find(f => f.name === name)?.data;

test('SHA-256 without the browser gives the same result', async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 70001]) {
    const d = new Uint8Array(n).map((_, i) => i * 31 + n);
    assert.equal(plain(d), hash(d));
    assert.equal(await sha256(d), hash(d));
    assert.equal(plain(new Uint8Array([9, ...d]).subarray(1)), hash(d));
  }
});

test('everything on: the release files, unchanged', async () => {
  const { pack, read, log } = load('fixtures/packs/demo-link/');
  const r = await build(pack, all(pack), read, { names: { demo_grid: 'Grid' }, page: 'https://example.org/' });
  assert.equal(r.official, true);
  const main = file(r, 'DEMOMAIN.BIN');
  assert.deepEqual(Buffer.from(main), gunzipSync(readFileSync(new URL('fixtures/packs/demo-link/official/DEMOMAIN.BIN.gz', import.meta.url))));
  assert.equal(hash(main), pack.official['DEMOMAIN.BIN'].sha256);
  assert.ok(!log.includes('objects.bin.gz'));
  assert.deepEqual(r.files.map(f => f.name), ['DEMOMAIN.BIN', 'DEMO.WAV', 'SOUNDS/RED.WAV', INFO + 'LICENCE.TXT', INFO + 'BUILD.TXT', INFO + 'SHA256SUMS']);
  assert.deepEqual(r.files.filter(f => f.info).length, 3);
  const id = hash([pack.id, pack.source.commit, ...[...all(pack)].sort()].join('\n')).slice(0, 8);
  assert.equal(r.buildId, id);
  const note = text(file(r, INFO + 'BUILD.TXT'));
  for (const x of ['Demo One', 'v1.0', '1'.repeat(40), id, 'release files, unchanged', 'demo_grid  Grid', 'https://example.org/#demo-link=\n']) assert.ok(note.includes(x), x);
});

test('a selection is joined, marked and complete', async () => {
  const { pack, read } = load('fixtures/packs/demo-link/'), steps = [];
  const picked = untick(pack, all(pack), 'demo_grid').picked;
  const r = await build(pack, picked, read, { step: n => steps.push(n) });
  assert.equal(r.official, false);
  assert.deepEqual([...new Set(steps)], ['check', 'load', 'join', 'verify']);
  const main = file(r, 'DEMOMAIN.BIN'), ascii = Buffer.from(main).toString('latin1');
  assert.ok(ascii.startsWith('DEMO'));
  assert.ok(ascii.includes(r.buildId), 'the build id is in the version string');
  assert.ok(!ascii.includes('@@BUILD@@'));
  const full = await build({ ...pack, official: undefined }, all(pack), read);
  assert.ok(file(full, 'DEMOMAIN.BIN').length > main.length);
  assert.notEqual(full.buildId, r.buildId);
  const again = await build(pack, picked, read);
  assert.deepEqual(again.files.map(f => f.sha256), r.files.map(f => f.sha256), 'the same selection gives the same files');
  const note = text(file(r, INFO + 'BUILD.TXT'));
  assert.ok(note.includes('#demo-link=demo_grid.demo_zoom\n'));
  assert.match(note, /Left out \(3\)\n {2}demo_grid\n {2}demo_zoom\n {2}demo_day\n/);
  const sums = text(file(r, INFO + 'SHA256SUMS')).trim().split('\n').map(l => l.split('  '));
  assert.equal(sums.length, r.files.length - 1);
  for (const [sum, name] of sums) assert.equal(sum, hash(file(r, name)));
});

test('card files follow their features', async () => {
  const { pack, read } = load('fixtures/packs/demo-link/');
  const r = await build(pack, new Set(always(pack)), read);
  assert.ok(file(r, 'DEMO.WAV') && !file(r, 'SOUNDS/RED.WAV'));
});

test('ready-made packs pick the matching file', async () => {
  const { pack, read, log } = load('fixtures/packs/demo-ready/');
  const r = await build(pack, new Set(['two_light']), read);
  assert.deepEqual(log, ['variants/01.bin.gz']);
  assert.ok(text(file(r, 'DEMOAPP.BIN')).startsWith('ready made 01'));
  assert.equal(r.official, false);
  assert.equal((await build(pack, all(pack), read)).official, true, 'marked as the release file in the pack');
});

test('damaged, missing and impossible input is refused', async () => {
  const { pack, read } = load('fixtures/packs/demo-ready/');
  await assert.rejects(build(pack, all(pack), async p => { const d = gunzipSync(await read(p)); d[3] ^= 1; return new Uint8Array(d); }), { code: 'checksum' });
  await assert.rejects(build({ ...pack, prebuilt: { ...pack.prebuilt, files: {} } }, all(pack), read), { code: 'variant' });
  await assert.rejects(build(pack, new Set(['nope']), read), { code: 'selection' });
  const demo = load('fixtures/packs/demo-link/');
  for (const c of demo.pack.card) await assert.rejects(build(demo.pack, resolve(demo.pack, new Set(c.when ?? [])).picked, async p => p === c.file ? new Uint8Array([1]) : demo.read(p)), { code: 'checksum', detail: c.file });
  const { sha256: _, ...bare } = demo.pack.card.find(c => !c.when);   // a file nobody can check is not given out either
  await assert.rejects(build({ ...demo.pack, card: [bare] }, always(demo.pack), demo.read), { code: 'checksum' });
  await assert.rejects(build(demo.pack, new Set(['demo_night', 'demo_day']), demo.read), { code: 'selection' });
});

test('ZIP opens with other tools', () => {
  const dir = mkdtempSync(join(tmpdir(), 'zip-'));
  try {
    const files = [{ name: 'A.BIN', data: new Uint8Array(5000).fill(7) }, { name: INFO + 'BUILD.TXT', data: new TextEncoder().encode('hello\n') }, { name: 'EMPTY', data: new Uint8Array() }];
    writeFileSync(join(dir, 't.zip'), zip(files, 'top'));
    const out = execFileSync('python3', ['-I', '-c', `import zipfile,sys,json
z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None
print(json.dumps([[i.filename,i.file_size,i.date_time[0]] for i in z.infolist()]))
assert z.read('top/${INFO}BUILD.TXT')==b'hello\\n'`, join(dir, 't.zip')], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out).map(x => x.slice(0, 2)), [['top/A.BIN', 5000], [`top/${INFO}BUILD.TXT`, 6], ['top/EMPTY', 0]]);
  } finally { rmSync(dir, { recursive: true }); }
});

// Every pack that is published: all, none, and a few in between.
const index = new URL('../packs/index.json', import.meta.url);
for (const { id, path } of existsSync(index) ? JSON.parse(readFileSync(index)).packs : []) {
  test(`pack ${id}`, async () => {
    const { pack, read } = load('../' + path), start = all(pack);
    const full = await build(pack, start, read);
    if (pack.official) assert.equal(full.official, true);
    for (const [name, f] of Object.entries(pack.official ?? {})) assert.equal(hash(file(full, name)), f.sha256);
    const sets = [new Set(always(pack))];
    for (const n of [1, Math.floor(pack.features.length / 2), pack.features.length - 1]) sets.push(untick(pack, start, pack.features[n].id).picked);
    sets.push(resolve(pack, new Set(pack.features.filter((f, i) => start.has(f.id) && i % 2).map(f => f.id))).picked);
    const ids = new Set([full.buildId]), bins = Object.keys(pack.official ?? pack.link?.images ?? { [pack.prebuilt.name]: 1 });
    for (const s of sets) {
      const r = await build(pack, s, read);
      ids.add(r.buildId);
      assert.equal(r.buildId, await buildId(pack, s));
      for (const b of bins) assert.ok(file(r, b)?.length > 100, `${b} is there`);
      assert.ok(r.files.some(f => f.info && /LICEN[SC]E/i.test(f.name)), 'a licence is included');
    }
    assert.ok(ids.size > 1);
  });
}
