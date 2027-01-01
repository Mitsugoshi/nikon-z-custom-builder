// SPDX-License-Identifier: MIT
// The prebuilt pack for the Nikon Z 6II: every selection the page allows has its file, and the file holds what was picked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crc32, gunzipSync } from 'node:zlib';
import { all, resolve, untick } from '../core/select.js';
import { build } from '../core/build.js';

const root = new URL('../packs/z6ii-cinematic/', import.meta.url);
const read = async path => new Uint8Array(await readFile(new URL(path, root)));
const pack = JSON.parse(await readFile(new URL('pack.json', root), 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const { switches, files } = pack.prebuilt;
const keyOf = picked => switches.map(id => picked.has(id) ? '1' : '0').join('');
const OFFICIAL = '98296a163f6f9918ce3323c46d6354d518a2e87dcd677c5a53e385604697f142';   // release/Z62APP.BIN of the commit

// Text that is in the module only together with the feature. Menu texts are ASCII, or UTF-16 when the menus are translated.
const TEXT = {
  z62_raw_video: 'RAW video recording', z62_exposure_index: 'Exposure index', z62_opengate: 'OpenGate 24p', z62_waveform: 'Histogram display',
  z62_framing_guide: 'Framing guide', z62_grid: 'Golden ratio', z62_battery: 'Battery percent', z62_focal_length: 'Focal length',
};

// The checks of the project's loader before it starts a module.
function loaderAccepts(raw) {
  const w = at => raw.readUInt32LE(at), image = w(16), bss = w(20), count = w(28);
  assert.deepEqual([w(0), w(4), w(8), w(12)], [0x4d32365a, 1, 0x01700062, raw.length]);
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
  assert.deepEqual([pack.format, pack.id, pack.kind, pack.firmware], [1, 'z6ii-cinematic', 'prebuilt', 'C 1.70']);
  assert.match(pack.source.commit, /^[0-9a-f]{40}$/);
  assert.equal(pack.source.licence, 'PolyForm Noncommercial 1.0.0');
  assert.deepEqual(pack.features.map(f => f.id), switches);
  for (const f of pack.features) for (const n of [...f.needs ?? [], ...f.needsOne ?? []]) assert.ok(switches.includes(n), n);
  const { features } = JSON.parse(readFileSync(new URL('texts.json', root), 'utf8'));
  for (const f of pack.features.filter(f => f.default === false)) assert.ok(features[f.id].warnings.en[0] && features[f.id].warnings.zh[0], `${f.id}: why it is off`);
  for (const id of pack.together.flat()) assert.ok(switches.includes(id));
  assert.equal(pack.install.en.length, pack.install.zh.length);
  assert.ok(!pack.host.page && pack.host.guide.startsWith('https://github.com/xioi/z6ii-cinematic/'), 'the loader is not offered here, only linked');
});

test('making the pack again gives the same texts', () => {
  const tools = fileURLToPath(new URL('../../tools', root)), said = execFileSync('python3', ['-B', '-c',
    'import sys, json; sys.path.insert(0, sys.argv[1]); import make_pack_z6ii as m; print(json.dumps([m.HOST, m.INSTALL, m.HINT, m.COMMIT, m.TOGETHER, m.OFFICIAL]))', tools]);
  assert.deepEqual(JSON.parse(said), [pack.host, pack.install, pack.hint, pack.source.commit, pack.together, OFFICIAL]);
});

test('every selection the page allows has a file, and there are no others', async () => {
  const keys = new Set();
  for (let bits = 0; bits < 2 ** switches.length; bits++) keys.add(keyOf(resolve(pack, switches.filter((_, i) => bits >> i & 1)).picked));
  assert.deepEqual([...keys].sort(), Object.keys(files).sort());
  assert.deepEqual((await readdir(new URL('variants/', root))).sort(), Object.values(files).map(f => f.file).filter(f => f.startsWith('variants/')).map(f => f.slice(9)).sort());
  let total = 0;
  for (const name of await readdir(root, { recursive: true })) { const s = await stat(new URL(name, root)); total += s.isFile() ? s.size : 0; }
  assert.ok(total < 40e6, `${total} bytes`);
});

test('every file is intact, would be accepted by the loader and holds the picked features', async () => {
  for (const [key, f] of Object.entries(files)) {
    const raw = gunzipSync(await read(f.file));
    assert.equal(sha(raw), f.sha256, key);
    assert.equal(raw.length, f.bytes, key);
    loaderAccepts(raw);
    for (const [id, text] of Object.entries(TEXT)) assert.equal(raw.includes(text) || raw.includes(Buffer.from(text, 'utf16le')), key[switches.indexOf(id)] === '1', `${key} ${id}`);
  }
  assert.equal(new Set(Object.values(files).map(f => f.sha256)).size, Object.keys(files).length);
  for (const c of pack.card) assert.equal(sha(await read(c.file)), c.sha256, c.name);
});

test('the normal selection is the author\'s own file, and no other selection is', async () => {
  const start = all(pack), r = await build(pack, start, read);
  assert.ok(r.official && r.released);
  assert.equal(sha(r.files.find(f => f.name === 'Z62APP.BIN').data), OFFICIAL);
  assert.deepEqual(Object.keys(files).filter(k => files[k].sha256 === OFFICIAL), [keyOf(start)]);
  assert.deepEqual(switches.filter(id => !start.has(id)), pack.features.filter(f => f.default === false).map(f => f.id));
  const own = await build(pack, untick(pack, start, 'z62_grid').picked, read);
  assert.ok(!own.official && !own.released);
});

test('licence, notice and credit come with every download', async () => {
  for (const picked of [all(pack), new Set(), resolve(pack, ['z62_battery']).picked]) {
    const out = (await build(pack, picked, read)).files, info = name => String(Buffer.from(out.find(f => f.name.endsWith(name)).data));
    assert.match(info('LICENCES.TXT'), /Required Notice: Copyright \(c\) 2026 Yorei Puewwoc/);
    assert.match(info('LICENCES.TXT'), /the work of Yorei Puewwoc/);
    assert.match(info('LICENCES.TXT'), /github\.com\/xioi\/z6ii-cinematic/);
    assert.match(info('LICENSE-PolyForm.txt'), /^# PolyForm Noncommercial License 1\.0\.0[^]*Required Notice: Copyright \(c\) 2026 Yorei Puewwoc/);
    assert.match(info('LICENSE-MIT.txt'), /Copyright \(c\) 2026 JKWTCN/);
    assert.match(info('BUILD.TXT'), /PolyForm Noncommercial 1\.0\.0/);
  }
});

test('what goes together and what needs something else', () => {
  const start = all(pack);
  assert.deepEqual(untick(pack, start, 'z62_raw_video').removed.sort(), ['z62_exposure_index', 'z62_opengate']);
  assert.deepEqual(untick(pack, start, 'z62_waveform').removed, ['z62_framing_guide']);
  assert.ok(untick(pack, start, 'z62_portrait').removed.includes('z62_battery'));
  assert.ok(resolve(pack, ['z62_menu_locale']).picked.has('z62_grid'), 'translated menus need a feature with a menu');
});
