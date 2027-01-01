// SPDX-License-Identifier: MIT
// The prebuilt pack for the Nikon Z 7: every selection the page allows has its file, and the file holds what was picked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, gunzipSync } from 'node:zlib';
import { all, resolve, untick } from '../core/select.js';
import { build } from '../core/build.js';
import { codes } from '../core/menu.js';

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

// Nikon's code images, as the project's sources name them. "*": the setting is not at its default. "*a14" is worked out as "a14" + 1.
const IMAGE = new Map([[0x75d, 'd9'], [0x79f, '*d9'], [0xece, 'd13'], [0xed2, '*d13'], [0xb2e, 'a14']]);
for (let n = 1; n <= 10; n++) IMAGE.set(0x766 + n, `f${n}`).set(0x7a8 + n, `*f${n}`);
// Rows drawn with these images, and the text slot of a row's name. All other rows of the module draw their number as text.
const DRAWN = ['z7_trap_focus', 'z7_starlight', 'z7_focal_display', 'z7_iso_double_press', 'z7_af_on_function', 'z7_subselector_nav'];
const SLOT = { z7_trap_focus: 49, z7_wide_af_detect: 51, z7_subject_track: 58, z7_comp_ref: 212, z7_focal_display: 55, z7_iso_double_press: 52, z7_af_on_function: 53, z7_subselector_nav: 54 };
const NAMES = ['Virtual horizon type', 'Histogram size', 'Battery percentage', 'Custom monitor shooting display', 'Photo highlights', 'Highlight threshold'];
const FIRST = { a: 0, d: 20, f: 38 };   // place of a1, d1 and f1 in Nikon's list

// Reads the numbers out of the finished module, without running it. The patterns are those of the pinned compiler.
function numbersIn(raw) {
  const size = raw.readUInt32LE(16), image = raw.subarray(64, 64 + size), h = at => at < 0 || at + 2 > size ? 0 : image.readUInt16LE(at);
  const rows = {}, slots = {}, ids = [];
  for (let at = 0; at < size; at += 2) {
    const a = h(at), b = h(at + 2), imm = (a >> 10 & 1) << 11 | (b >> 12 & 7) << 8 | b & 255;
    if (b & 0x8000) continue;
    // movw, addw or mov.w puts the number of an image into a register
    const id = (a & 0xfbf0) === 0xf240 ? (a & 15) << 12 | imm : (a & 0xfbf0) === 0xf200 ? imm : (a & 0xfbff) === 0xf04f ? (0x80 | imm & 127) << 32 - (imm >> 7) : 0;
    if (IMAGE.has(id)) ids.push({ at, register: b >> 8 & 15, code: IMAGE.get(id) });
    // add.w r, r, #row ... ldr r, [r, #8]; cmp r, #slot: this row shows the name in this text slot
    if ((a & 0xfff0) === 0xf100 && !(b & 0x7000)) for (let q = at + 4; q < at + 96; q += 2)
      if ((h(q) & 0xf800) === 0x2800 && (h(q - 2) & 0xff80) === 0x6880 && Object.values(SLOT).includes(h(q) & 255)) { slots[h(q) & 255] = b & 255; break; }
  }
  // changed ? image : image in one register, after the search for the code column of a row: movs r1, #row; movs r2, #3
  ids.forEach((x, i) => {
    const y = ids[i + 1], codes = x.code === 'a14' ? ['a14'] : y?.register === x.register && y.at - x.at <= 16 ? [x.code, y.code].sort().reverse() : null;
    for (let q = x.at; codes && q > x.at - 96; q -= 2) if (h(q) === 0x2203 && h(q - 2) >> 8 === 0x21) { rows[h(q - 2) & 255] = codes; break; }
  });
  const text = at => image.toString('latin1', at, image.indexOf(0, at));
  const pointers = Array.from({ length: raw.readUInt32LE(28) }, (_, i) => raw.readUInt32LE(64 + size + 4 * i)).map(at => ({ at, text: text(image.readUInt32LE(at)) }));
  const list = first => { const i = pointers.findIndex(p => p.text === first); return pointers.slice(i, i + 6).filter((p, k) => p.at === pointers[i].at + 4 * k).map(p => p.text); };
  return { rows, slots, names: list('Virtual horizon type'), codes: list('*d14'), texts: image.toString('latin1').match(/\*[a-g]\d\d(?=\0)/g).sort(),
    nikon: [[0x1900, 0x75d, 0x79f, 0x75e, 0x7a0], [0x1b08, 0x75e, 0x7a0, 0xecc, 0xed0], [0x19cd, 0xecc, 0xed0, 0xecd, 0xed1]].every(r => image.includes(Buffer.from(Uint16Array.from(r).buffer))) };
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
  assert.ok(existsSync(new URL('../../' + pack.host.page, root)));
});

test('making the pack again gives the same texts', () => {
  const tools = fileURLToPath(new URL('../../tools', root)), said = execFileSync('python3', ['-B', '-c',
    'import sys, json; sys.path.insert(0, sys.argv[1]); import make_pack_z7 as m; print(json.dumps([m.HOST, m.INSTALL, m.COMMIT, m.MENU, m.TOGETHER]))', tools]);
  assert.deepEqual(JSON.parse(said), [pack.host, pack.install, pack.source.commit, pack.menu, pack.together]);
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
  for (const c of pack.card) assert.equal(sha(await read(c.file)), c.sha256, c.name);
});

test('everything ticked, zebras too: the numbers of the project\'s documents', () => {
  assert.deepEqual(Object.fromEntries(codes(pack, every)), {
    z7_trap_focus: ['a14'], z7_wide_af_detect: ['a15'], z7_subject_track: ['a16'], z7_starlight: ['d9'], z7_grids: ['d10'], z7_focal_display: ['d13'],
    z7_horizon: ['d14'], z7_histogram: ['d15'], z7_battery: ['d16'], z7_disp: ['d17'], z7_comp_ref: ['d18'], [ZEBRAS]: ['d19', 'd20'],
    z7_af_area_roles: ['f2'], z7_iso_double_press: ['f8'], z7_af_on_function: ['f9'], z7_subselector_nav: ['f10'] });
  assert.deepEqual(pack.menuItems, { a: 13, d: 11, f: 7 });
});

test('a left-out row leaves no gap', () => {
  const now = (...out) => { const c = codes(pack, new Set([...every].filter(id => !out.includes(id)))); return id => c.get(id)?.join(' '); };
  assert.equal(now('z7_iso_double_press', 'z7_subselector_nav')('z7_af_on_function'), 'f8');
  assert.equal(now('z7_af_on_function', 'z7_af_area_roles')('z7_subselector_nav'), 'f9');
  assert.equal(now('z7_comp_ref')(ZEBRAS), 'd18 d19');
});

// Shows for each file: the code images with their places in the list; the places of a14 to a16, d13, d18 and f8 to f10 by the text slot of
// their names; and the number texts with the names they belong to: right behind the name for a15, a16 and d18, in a second list for d14 to
// d17 and the zebras. It does not show the places of these last six rows (a loop in the code) or what the camera's screen looks like.
test('every file draws the numbers that follow from "menu"', async () => {
  for (const [key, f] of Object.entries(files)) {
    const picked = new Set([...every].filter(id => !switches.includes(id) || key[switches.indexOf(id)] === '1'));
    const raw = gunzipSync(await read(f.file)), is = numbersIn(raw), code = codes(pack, picked), rows = {}, slots = {}, texts = [];
    pack.menu.filter(r => r.after !== undefined && picked.has(r.feature)).forEach(({ feature, group, after }, before) => {
      const place = FIRST[group] + after + before, [n] = code.get(feature);
      if (SLOT[feature]) slots[SLOT[feature]] = place;
      if (DRAWN.includes(feature)) rows[place] = n === 'a14' ? [n] : [n, '*' + n];
      else texts.push(...code.get(feature).map(c => '*' + c));
      if (SLOT[feature] && !DRAWN.includes(feature)) assert.ok(raw.includes(`${TEXT[feature]}\0*${n}\0`), `${key} ${feature} ${n}`);
      if (feature === 'z7_iso_double_press') rows[place - 1] = ['f7', '*f7'];   // this feature also draws Nikon's f7 again
    });
    assert.deepEqual(is.rows, rows, key);
    assert.deepEqual(is.slots, slots, key);
    assert.deepEqual(is.texts, [...new Set(texts)].sort(), key);
    // d14 to d17 and the zebras: a list of names and a list of numbers, in the same order
    const listed = ['z7_horizon', 'z7_histogram', 'z7_battery', 'z7_disp', ZEBRAS].flatMap(id => code.get(id) ?? []);
    assert.deepEqual(is.codes.slice(0, listed.length), listed.map(c => '*' + c), key);
    assert.deepEqual(is.names.slice(0, listed.length), NAMES.slice(0, listed.length), key);
    assert.ok(is.nikon && code.get('z7_grids')[0] === 'd10', key);   // Nikon's d9 to d11 are drawn as d10 to d12
  }
});

test('texts that are the same for every selection name no menu number, because the numbers move', async () => {
  const texts = [String(Buffer.from(await read('files/LICENCES.TXT'))), pack.host, pack.install, pack.features.map(f => f.fixed ?? '')].map(x => JSON.stringify(x));
  for (const t of texts) assert.deepEqual(t.match(/(?<![\w-])[a-g]\d{1,2}(?![\w-])/g), null);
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

test('BUILD.TXT has one line for the two rows of the zebras', async () => {
  const said = async picked => String(Buffer.from((await build(pack, picked, read, { names: { [ZEBRAS]: 'Zebras' } })).files.find(f => f.name.endsWith('BUILD.TXT')).data));
  assert.match(await said(every), /^  d18  z7_comp_ref\n  d19, d20 Zebras$/m);
  assert.match(await said(new Set([...every].filter(id => id !== 'z7_comp_ref'))), /^  d17  z7_disp\n  d18, d19 Zebras$/m);
});
