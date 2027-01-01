// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { all, always, decode, encode, resolve, tick, untick } from '../core/select.js';

const pack = { id: 'p', features: [
  { id: 'a', needs: [] }, { id: 'b', needs: ['a'] }, { id: 'c', needs: ['b'] },
  { id: 'x', needs: [] }, { id: 'y', needs: ['a'] },
  { id: 'n', needs: [] }, { id: 'd', needs: ['f1'], default: false },
  { id: 'f0', needs: ['f1'], fixed: { en: 'part of the start code' } }, { id: 'f1', needs: [] }],
together: [['x', 'y']], conflicts: [['n', 'd']] };
const list = s => [...s].sort().join(' ');

test('start: everything except features that are off by default', () => {
  assert.equal(list(all(pack)), 'a b c f0 f1 n x y');
  assert.equal(list(always(pack)), 'f0 f1');
});

test('resolve adds needs, pairs and fixed features and says why', () => {
  const r = resolve(pack, new Set(['c']));
  assert.equal(list(r.picked), 'a b c f0 f1');
  assert.deepEqual(r.added.find(a => a.id === 'b'), { id: 'b', because: ['c'], how: 'needs' });
  assert.deepEqual(r.added.find(a => a.id === 'f0'), { id: 'f0', because: [], how: 'fixed' });
  assert.equal(list(resolve(pack, new Set(['x'])).picked), 'a f0 f1 x y');
  assert.deepEqual(resolve(pack, new Set(['n', 'd', 'zz'])).errors, [{ unknown: 'zz' }, { conflict: ['d', 'n'] }]);
});

test('untick removes what needs it, and pairs together', () => {
  const r = untick(pack, all(pack), 'a');
  assert.equal(list(r.picked), 'f0 f1 n');
  assert.equal(list(r.removed), 'b c x y');
  assert.deepEqual(r.why.c, { how: 'needs', because: 'b' });
  assert.deepEqual(r.why.x, { how: 'together', because: 'y' });
  assert.equal(list(untick(pack, all(pack), 'f1').picked), list(all(pack)), 'fixed features stay');
});

test('tick takes out what cannot be combined', () => {
  const r = tick(pack, all(pack), 'd');
  assert.ok(r.picked.has('d') && !r.picked.has('n'));
  assert.deepEqual(r.removed, ['n']);
  assert.deepEqual(r.why.n, { how: 'conflict', because: 'd' });
  assert.deepEqual(r.errors, []);
});

test('one of several: the first one comes along, and the last one takes the feature out', () => {
  const some = { id: 'q', features: [{ id: 'a', needs: [] }, { id: 'b', needs: [] }, { id: 'c', needs: ['d'] }, { id: 'd', needs: [] },
    { id: 'x', needs: [], needsOne: ['b', 'c'] }, { id: 'y', needs: [], needsOne: ['c', 'b'] }] };
  const r = resolve(some, new Set(['x']));
  assert.equal(list(r.picked), 'b x');
  assert.deepEqual(r.added, [{ id: 'b', because: ['x'], how: 'needs' }]);
  assert.equal(list(resolve(some, new Set(['x', 'c'])).picked), 'c d x');
  assert.equal(list(resolve(some, new Set(['y', 'x'])).picked), 'b x y', 'one is enough for both');
  const without = untick(some, all(some), 'b');
  assert.equal(list(without.picked), 'a c d x y');
  const none = untick(some, without.picked, 'd');
  assert.equal(list(none.picked), 'a');
  assert.deepEqual(none.why.x, { how: 'needs', because: 'c' });
});

test('links: round trip, unknown ids, left-out features win', () => {
  for (const s of [all(pack), new Set(always(pack)), tick(pack, all(pack), 'd').picked, untick(pack, all(pack), 'x').picked]) {
    const d = decode(pack, encode(pack, s));
    assert.equal(list(d.picked), list(s));
    assert.deepEqual([d.unknown, d.also], [[], []]);
  }
  assert.equal(encode(pack, all(pack)), '');
  assert.equal(encode(pack, tick(pack, all(pack), 'd').picked), 'n.+d');
  assert.ok(decode(pack, 'n. d').picked.has('d'));
  const d = decode(pack, 'gone.b.other');
  assert.deepEqual([d.unknown, d.also], [['gone', 'other'], ['c']]);
  assert.ok(!d.picked.has('b') && !d.picked.has('c') && d.picked.has('a'));
});

test('rules hold for every pack in packs/', { skip: !existsSync(new URL('../packs/index.json', import.meta.url)) }, () => {
  const root = new URL('../', import.meta.url), json = u => JSON.parse(readFileSync(new URL(u, root)));
  for (const { id, path } of json('packs/index.json').packs) {
    const p = json(path + 'pack.json'), ids = new Set(p.features.map(f => f.id));
    assert.equal(p.id, id);
    assert.equal(ids.size, p.features.length, 'ids are unique');
    for (const x of [...p.features.flatMap(f => f.needs ?? []), ...(p.together ?? []).flat(), ...(p.conflicts ?? []).flat(), ...(p.card ?? []).flatMap(c => c.when ?? [])]) assert.ok(ids.has(x), `${id}: ${x}`);
    const start = all(p);
    assert.deepEqual(resolve(p, start).errors, []);
    for (const f of p.features) {
      const u = untick(p, start, f.id), r = resolve(p, u.picked);
      assert.equal(list(r.picked), list(u.picked), `${id}: without ${f.id} nothing is missing`);
      const t = tick(p, new Set(always(p)), f.id);
      assert.deepEqual(t.errors, []);
      assert.ok(t.picked.has(f.id));
      assert.equal(list(decode(p, encode(p, u.picked)).picked), list(u.picked));
    }
  }
});
