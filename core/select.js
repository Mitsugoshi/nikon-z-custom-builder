// SPDX-License-Identifier: MIT
// Selection rules: what a feature needs, what belongs together, what is always in, what cannot be combined.

const graphs = new WeakMap();

function graph(pack) {
  let g = graphs.get(pack);
  if (g) return g;
  const map = () => new Map(pack.features.map(f => [f.id, []]));
  g = { needs: map(), users: map(), mates: map(), rivals: map(), one: new Map(), fixed: new Set() };
  for (const f of pack.features) if (f.needsOne) g.one.set(f.id, f.needsOne.filter(id => g.needs.has(id)));
  for (const f of pack.features) for (const n of f.needs ?? []) {
    if (!g.needs.has(n)) continue;
    g.needs.get(f.id).push(n);
    g.users.get(n).push(f.id);
  }
  const link = (table, lists) => {
    for (const list of lists ?? []) for (const a of list) for (const b of list) if (a !== b) table.get(a)?.push(b);
  };
  link(g.mates, pack.together);
  link(g.rivals, pack.conflicts);
  graphs.set(pack, g);
  g.fixed = grow(g, pack.features.filter(f => f.fixed).map(f => f.id)).picked;
  return g;
}

// Adds needs and partners until nothing is missing.
function grow(g, start) {
  const picked = new Set(start), added = new Map(), todo = [...picked];
  const add = (id, how, because) => {
    if (picked.has(id)) {
      const a = added.get(id);
      if (a && a.how === how && !a.because.includes(because)) a.because.push(because);
      return;
    }
    picked.add(id);
    added.set(id, { id, because: [because], how });
    todo.push(id);
  };
  while (todo.length) {
    const id = todo.shift();
    for (const n of g.needs.get(id)) add(n, 'needs', id);
    for (const m of g.mates.get(id)) add(m, 'together', id);
    if (!todo.length) for (const [f, list] of g.one) {   // the first one, when none of them is in
      if (list.length && picked.has(f) && !list.some(x => picked.has(x))) add(list[0], 'needs', f);
    }
  }
  return { picked, added: [...added.values()] };
}

// Always included: the fixed features and everything they need.
export const always = pack => graph(pack).fixed;

// The normal starting point: everything except features marked "default": false.
export function all(pack) {
  return grow(graph(pack), pack.features.filter(f => f.default !== false).map(f => f.id)).picked;
}

// picked + everything it needs. added: [{id, because:[ids], how:"needs"|"together"|"fixed"}]
// errors: [{unknown:id} | {conflict:[a,b]}]
export function resolve(pack, picked) {
  const g = graph(pack), errors = [], start = [];
  for (const id of picked) g.needs.has(id) ? start.push(id) : errors.push({ unknown: id });
  const fixed = [...g.fixed].filter(id => !start.includes(id));
  const r = grow(g, [...start, ...fixed]);
  for (const id of r.picked) for (const other of g.rivals.get(id)) {
    if (id < other && r.picked.has(other)) errors.push({ conflict: [id, other] });
  }
  return { picked: r.picked, added: [...fixed.map(id => ({ id, because: [], how: 'fixed' })), ...r.added], errors };
}

// Takes one feature out, with its partners and everything that needs it.
// removed: other ids that went too; why: {id: {how:"needs"|"together", because:id}}
export function untick(pack, picked, id) {
  const g = graph(pack), out = new Set(picked), removed = [], why = {};
  if (g.fixed.has(id) || !out.has(id)) return { picked: out, removed, why };
  out.delete(id);
  const todo = [id];
  const drop = (x, how, because) => {
    if (!out.delete(x)) return;
    removed.push(x);
    why[x] = { how, because };
    todo.push(x);
  };
  while (todo.length) {
    const x = todo.shift();
    for (const m of g.mates.get(x)) drop(m, 'together', x);
    for (const u of g.users.get(x)) drop(u, 'needs', x);
    for (const [u, list] of g.one) if (list.includes(x) && !list.some(y => out.has(y))) drop(u, 'needs', x);
  }
  return { picked: out, removed, why };
}

// Adds one feature with what it needs. Features that cannot be combined with it are taken out first.
export function tick(pack, picked, id) {
  const g = graph(pack), removed = [], why = {};
  let now = new Set(picked);
  if (!g.needs.has(id)) return { picked: now, added: [], removed, why, errors: [{ unknown: id }] };
  const wanted = grow(g, [id]).picked;
  for (const w of wanted) for (const rival of g.rivals.get(w)) {
    if (!now.has(rival) || wanted.has(rival) || g.fixed.has(rival)) continue;
    const r = untick(pack, now, rival);
    now = r.picked;
    removed.push(rival, ...r.removed);
    why[rival] = { how: 'conflict', because: w };
    Object.assign(why, r.why);
  }
  now.add(id);
  const r = resolve(pack, now);
  return { picked: r.picked, added: r.added, removed: removed.filter(x => !r.picked.has(x)), why, errors: r.errors };
}

// Selection as text for links and for storage: ids left out, joined by "." (a feature that is off
// by default is only listed when it is in, as "+id").
export function encode(pack, picked) {
  const base = all(pack);
  return pack.features.flatMap(({ id }) => base.has(id) === picked.has(id) ? [] : [base.has(id) ? id : '+' + id]).join('.');
}

// Reads such a text. unknown: ids this pack does not have; also: ids that had to go too.
export function decode(pack, text) {
  const g = graph(pack), unknown = [], out = [], extra = [];
  for (const part of String(text ?? '').split('.')) {
    const plus = /^[+ ]/.test(part), id = plus ? part.slice(1) : part;   // some programs turn + into a space
    if (!id) continue;
    if (!g.needs.has(id)) unknown.push(id);
    else if (plus) extra.push(id);
    else out.push(id);
  }
  let picked = all(pack);
  const also = [];
  for (const id of extra) picked = tick(pack, picked, id).picked;
  for (const id of out) {
    const r = untick(pack, picked, id);
    picked = r.picked;
    also.push(...r.removed.filter(x => !out.includes(x)));
  }
  return { picked, unknown, also };
}
