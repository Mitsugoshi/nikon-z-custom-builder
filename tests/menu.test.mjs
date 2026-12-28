// SPDX-License-Identifier: MIT
// core/menu.js: numbers in the camera's Custom Settings that close up when a feature is left out.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from '../core/build.js';
import { codes, place, shifted } from '../core/menu.js';
import { all, always, resolve, untick } from '../core/select.js';

const json = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const demo = { menuItems: { a: 12, d: 14 }, menu: [
  { feature: 'trap', group: 'a', after: 12 }, { feature: 'pre', group: 'd', after: 2 }, { feature: 'grid', group: 'd', item: 12 },
  { feature: 'light', group: 'd', after: 14 }, { feature: 'light', group: 'd', after: 14 }, { feature: 'disp', group: 'd', after: 14 }] };
const at = (...ids) => Object.fromEntries(codes(demo, new Set(ids)));

test('numbers close up', () => {
  assert.deepEqual(at('trap', 'pre', 'grid', 'light', 'disp'), { trap: ['a13'], pre: ['d3'], grid: ['d13'], light: ['d16', 'd17'], disp: ['d18'] });
  assert.deepEqual(at('trap', 'grid', 'light', 'disp'), { trap: ['a13'], grid: ['d12'], light: ['d15', 'd16'], disp: ['d17'] });
  assert.deepEqual(at('pre', 'disp'), { pre: ['d3'], disp: ['d16'] });
  assert.deepEqual(at(), {});
  assert.deepEqual(codes({}, new Set(['x'])), new Map());
});

test("Nikon's own items that move", () => {
  assert.deepEqual(shifted(demo, new Set(['pre', 'light', 'trap'])), [{ from: ['d3', 'd14'], to: ['d4', 'd15'] }]);
  assert.deepEqual(shifted(demo, new Set(['light', 'trap'])), []);
  const two = { menuItems: { d: 6 }, menu: [{ feature: 'a', group: 'd', after: 2 }, { feature: 'b', group: 'd', after: 4 }] };
  assert.deepEqual(shifted(two, new Set(['a', 'b'])), [{ from: ['d3', 'd4'], to: ['d4', 'd5'] }, { from: ['d5', 'd6'], to: ['d7', 'd8'] }]);
});

test('menu places as text', () => {
  const n = codes(demo, new Set(['trap', 'light']));
  assert.equal(place('Custom Settings {light} and {light:2}', n), 'Custom Settings d15 and d16');
  assert.equal(place('Custom Settings {trap} (photo)[ and {disp} (movie)], pages', n), 'Custom Settings a13 (photo), pages');
  assert.equal(place('Custom Settings {disp}, pages', n), 'Custom Settings, pages');
  assert.equal(place('自定义设定 {trap}（照片）[和 {light:2}（视频）]', n), '自定义设定 a13（照片）和 d16（视频）');
  assert.equal(place('Setup Menu, Beep options', n), 'Setup Menu, Beep options');
});

// The numbers of the full build as the projects' documents give them.
const DOCUMENTED = {
  'z7ii-upstream': { z72_framing_grid: 'd12' },
  'z7ii-fork': { z72_trap_focus: 'a13', z72_tracking_reacquire: 'a14', z72_pre_capture: 'd3', z72_framing_grid: 'd13', z72_photo_highlights: 'd16',
    z72_composition_reference: 'd17', z72_custom_disp: 'd18', z72_custom_movie_disp: 'd19', z72_iso_double_click: 'f13' },
  'z7-tylermcm': { z7_trap_focus: 'a14', z7_wide_af_detect: 'a15', z7_subject_track: 'a16', z7_starlight: 'd9', z7_grids: 'd10', z7_focal_display: 'd13',
    z7_horizon: 'd14', z7_histogram: 'd15', z7_battery: 'd16', z7_disp: 'd17', z7_comp_ref: 'd18', z7_photo_zebras: 'd19 d20', z7_af_area_roles: 'f2',
    z7_iso_double_press: 'f8', z7_af_on_function: 'f9', z7_subselector_nav: 'f10' },
};
for (const { id } of json('packs/index.json').packs) test(`${id}: menu places`, async () => {
  const pack = json(`packs/${id}/pack.json`), { features } = json(`packs/${id}/texts.json`), ids = new Set(pack.features.map(f => f.id));
  const full = codes(pack, ids);
  if (DOCUMENTED[id]) assert.deepEqual(Object.fromEntries([...full].map(([k, v]) => [k, v.join(' ')])), DOCUMENTED[id]);
  for (const r of pack.menu) assert.ok(ids.has(r.feature) && /^[a-g]$/.test(r.group) && (r.after ?? r.item) >= 0 && (r.item || r.after <= pack.menuItems[r.group]), JSON.stringify(r));
  const seen = new Set();
  for (const [f, x] of Object.entries(features)) for (const lang of ['en', 'zh']) {
    const text = x.where?.[lang] ?? '';
    for (const [, k] of text.matchAll(/\{(\w+)(?::\d)?\}/g)) { assert.ok(full.has(k), `${f}: ${k} has no row`); seen.add(k); }
    assert.doesNotMatch(text, /\b(a1[3-9]|d\d+|f([89]|1\d))\b/, `${f}: a number that can move is written as text`);
    assert.doesNotMatch(place(text, full), /[{}[\]]|  | ,/);
    assert.doesNotMatch(place(text, new Map()), /[{}[\]]|  | ,/);
  }
  for (const k of full.keys()) assert.ok(seen.has(k), `${k} has a row, but its text does not say where`);
  // never a gap, never a number twice, whatever is left out
  for (const f of ids) for (const picked of [untick(pack, all(pack), f).picked, resolve(pack, new Set([f])).picked]) {
    const list = [...codes(pack, picked).values()].flat();
    assert.equal(new Set(list).size, list.length);
    for (const [g, last] of Object.entries(pack.menuItems)) {
      const own = pack.menu.filter(r => r.group === g && r.after === last && picked.has(r.feature)).length, inside = pack.menu.filter(r => r.group === g && r.after < last && picked.has(r.feature)).length;
      for (let n = 1; n <= own; n++) assert.ok(list.includes(g + (last + inside + n)), `${g}${last + inside + n} is missing without ${f}`);
    }
  }
});

test('BUILD.TXT holds the numbers of the build', async () => {
  const id = 'z7ii-fork', pack = json(`packs/${id}/pack.json`), { features } = json(`packs/${id}/texts.json`);
  const read = async path => new Uint8Array(readFileSync(new URL(`../packs/${id}/${path}`, import.meta.url)));
  const names = Object.fromEntries(Object.entries(features).map(([k, x]) => [k, x.name.en]));
  const text = async (picked, lang) => new TextDecoder().decode((await build(pack, picked, read, { names, lang })).files.find(f => f.name.endsWith('BUILD.TXT')).data);
  const full = await text(all(pack)), less = await text(untick(pack, all(pack), 'z72_pre_capture').picked), none = await text(always(pack));
  assert.match(full, /\n  d3   Pre-capture\n  d13  Framing grid\n(.*\n){2}  d18  Custom photo DISP\n/);
  assert.match(full, /Nikon's own d3 to d14 are d4 to d15 in this build\./);
  assert.match(less, /\n  d12  Framing grid\n(.*\n){2}  d17  Custom photo DISP\n/);
  assert.doesNotMatch(less, /Nikon's own/);
  assert.doesNotMatch(none, /Numbers in Custom Settings/);
  const zh = await text(all(pack), 'zh');
  assert.match(zh, /\n生成编号：[0-9a-f]{8}\n/);
  assert.match(zh, /原厂的 d3 至 d14 在此版本中为 d4 至 d15。/);
  assert.equal(zh.split('\n').length, full.split('\n').length);
});
