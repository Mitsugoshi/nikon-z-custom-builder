// SPDX-License-Identifier: MIT
// The page: camera -> features -> build -> save. All rules are in core/, all wording is in text.js.
import { all, always, decode, encode, tick, untick, resolve } from './core/select.js';
import { build } from './core/build.js';
import { looksLikeCard, newJob, saveToCard } from './core/card.js';
import { zip } from './core/zip.js';
import { TEXT } from './text.js';

const single = globalThis.NCB_SINGLE;   // the one-file version (tools/make_single.py): { read, worker, home }
const $ = id => document.getElementById(id);
const store = {   // may be blocked, for example in a page opened from a file
  get(k) { try { return localStorage.getItem('ncb.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('ncb.' + k, v); } catch { /* not remembered then */ } },
};

let lang = store.get('lang') ?? (navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en');
let T = TEXT[lang];
let index = null, entry = null, pack = null, texts = {}, picked = new Set(), result = null, busy = false, turn = 0;
let card = null;                           // the last "Save to card": { of: result, slot, busy, dir, job }
let query = '', notes = {};               // notes: messages shown at a place, {place: () => nodes}
const open = new Set(), rows = new Map(), groups = new Map();

/* small helpers */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, ...kids);
}
function fill(el, ...kids) {   // lists are opened up, null and false are left out
  el.replaceChildren(...kids.flat().filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
const say = v => typeof v === 'string' ? v : v?.[lang] ?? v?.en ?? v?.zh ?? '';
const has = v => typeof v === 'string' ? !!v : !!(v && (v[lang]?.length || v.en?.length || v.zh?.length));
// keeps AF-C, AF-S and AF-ON on one line
const neat = t => t.replace(/\bAF-(?=[A-Z])/g, 'AF\u2011');
const lines = v => v?.[lang]?.length ? v[lang] : v?.en?.length ? v.en : v?.zh ?? [];
// an element with a project text; marks the language when only the other one exists
function p(tag, v, props = {}) {
  const other = typeof v === 'object' && v && !v[lang]?.length ? (lang === 'en' ? 'zh-Hans' : 'en') : undefined;
  return h(tag, { lang: other, ...props }, neat(say(v)));
}
const title = id => say(texts.features?.[id]?.name) || id;
const quote = lang => id => lang === 'zh' ? `「${title(id)}」` : title(id);
const names = ids => ids.map(quote(lang)).join(lang === 'zh' ? '、' : ', ');
const bytes = n => n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)} MB`;
const link = (url, text, props = {}) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...props }, text);
const safe = (url, start = 'https://') => typeof url === 'string' && url.startsWith(start) ? url : null;
const pageUrl = () => single ? single.home ?? '' : location.href.replace(/#.*/s, '');
const announce = text => { $('live').textContent = ''; setTimeout(() => { $('live').textContent = text; }, 50); };
const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const show = el => el.scrollIntoView({ behavior: quiet() ? 'auto' : 'smooth', block: 'start' });

async function read(path, got) {
  if (single) return single.read(path);
  let r;
  try { r = await fetch(path, path.endsWith('.json') ? { cache: 'no-cache' } : {}); } catch { r = null; }
  if (!r?.ok) throw Object.assign(new Error(path), { code: 'load', detail: path });
  if (!got || !r.body) return new Uint8Array(await r.arrayBuffer());
  const parts = [], from = r.body.getReader();
  let n = 0;
  try {
    for (let c; !(c = await from.read()).done;) { parts.push(c.value); n += c.value.length; got(n); }
  } catch { throw Object.assign(new Error(path), { code: 'load', detail: path }); }
  const out = new Uint8Array(n);
  n = 0;
  for (const c of parts) { out.set(c, n); n += c.length; }
  return out;
}
const readJson = async path => JSON.parse(new TextDecoder().decode(await read(path)));

/* camera */
function drawCameras() {
  fill($('cameras'), ...index.packs.map(x => h('label', { class: 'camera' },
    h('input', { type: 'radio', name: 'camera', value: x.id, checked: x.id === entry?.id, onchange: () => choose(x) }),
    h('span', {}, h('b', {}, x.camera), h('span', { class: 'quiet' }, T.firmware(x.firmware))),
    has(x.title) && p('span', x.title), has(x.note) && p('span', x.note, { class: 'quiet' }))));
  const list = index.elsewhere ?? [];
  $('elsewhere').hidden = !list.length;
  fill($('elsewhere').querySelector('ul'), ...list.map(x => h('li', {},
    h('b', {}, x.camera), x.firmware ? ` · ${T.firmware(x.firmware)}` : '', h('br'),
    safe(x.url) ? link(x.url, x.project) : x.project, has(x.note) && p('p', x.note, { class: 'quiet' }))));
}

function drawAbout() {
  const s = pack.source, host = pack.host ?? {};
  fill($('about-pack'),
    h('div', { class: 'box' },
      h('p', {}, `${T.from} `, safe(s.url) ? link(s.url, s.name) : s.name, ` · ${T.version} ${s.version} · ${T.licence} ${s.licence}`),
      h('p', { class: 'quiet' }, `${T.commit} `, h('span', { class: 'mono' }, s.commit.slice(0, 7)))),
    h('div', { class: 'box strong' },
      h('h3', {}, T.hostTitle(brief(host.needs))), host.needs && !brief(host.needs) && h('p', {}, host.needs),
      p('p', has(host.text) ? host.text : T.hostText),
      safe(host.guide) && h('p', {}, link(host.guide, T.hostGuide))));
}

const brief = v => v && v.length <= 20 ? v : '';   // a version fits into the heading, a sentence does not

async function choose(x, code) {
  const my = ++turn;
  entry = x;
  $('work').hidden = true;
  fill($('about-pack'), h('p', { class: 'box' }, T.loading));
  let a, b;
  try {
    [a, b] = await Promise.all([readJson(x.path + 'pack.json'), readJson(x.path + 'texts.json').catch(() => ({}))]);
  } catch {
    if (my === turn) fill($('about-pack'), failure(() => choose(x, code)));
    return;
  }
  if (my !== turn) return;
  pack = a; texts = b; result = null; busy = false; notes = {}; query = ''; $('search').value = '';
  open.clear();
  const d = decode(pack, code ?? store.get('sel.' + pack.id) ?? '');
  picked = d.picked;
  if (code !== undefined && (d.unknown.length || d.also.length)) {
    notes.top = () => [
      d.unknown.length ? h('p', {}, T.linkUnknown(d.unknown.map(u => u.slice(0, 60)).join(', '))) : null,
      d.also.length ? h('p', {}, T.linkAlso(names(d.also))) : null];
  }
  store.set('camera', pack.id);
  remember();
  draw();
  if (notes.top) announce($('msg-top').textContent);
}

const failure = again => h('div', { class: 'box strong', role: 'alert' }, h('p', {}, T.loadFail),
  h('button', { type: 'button', onclick: again }, T.retry));

function remember() {
  const code = encode(pack, picked);
  store.set('sel.' + pack.id, code);
  try { history.replaceState(null, '', `#${pack.id}=${code}`); } catch { /* not possible in every viewer */ }
}

/* features */
function drawFeatures() {
  rows.clear(); groups.clear();
  const list = [...(texts.groups ?? [])], known = new Set(list.map(g => g.id));
  const groupOf = f => known.has(texts.features?.[f.id]?.group) ? texts.features[f.id].group : '';
  if (pack.features.some(f => !groupOf(f))) list.push({ id: '', name: T.otherGroup });
  fill($('features'), h('p', { class: 'empty', id: 'nohits', hidden: true }, T.noHits));
  fill($('jump'));
  for (const g of list) {
    const inside = pack.features.filter(f => groupOf(f) === g.id);
    if (!inside.length) continue;
    const count = h('span'), n = h('span', { class: 'n' }), name = say(g.name), slot = h('div', { class: 'slot' });
    const buttons = [h('button', { type: 'button', class: 'plain', 'aria-label': T.groupAll(name), onclick: () => setGroup(g.id, true) }, T.all),
      h('button', { type: 'button', class: 'plain', 'aria-label': T.groupNone(name), onclick: () => setGroup(g.id, false) }, T.none)];
    const el = h('section', { class: 'group' }, h('header', {}, h('h3', {}, name, count), buttons), slot, h('ul', {}, inside.map(row)));
    const go = h('button', { type: 'button', onclick: () => show(el) }, name, ' ', n);
    groups.set(g.id, { ids: inside.map(f => f.id), el, go, count, n, slot, buttons });
    $('features').append(el);
    $('jump').append(go);
  }
}

function row(f) {
  const x = texts.features?.[f.id] ?? {}, locked = always(pack).has(f.id), name = title(f.id);
  const box = h('input', { type: 'checkbox', disabled: locked, 'aria-describedby': `i-${f.id}`, onchange: () => toggle(f.id, box.checked) });
  const why = [];
  if (locked) {
    const user = pack.features.find(o => always(pack).has(o.id) && o.needs?.includes(f.id));
    why.push(T.fixed, f.fixed ? say(f.fixed) : user ? T.fixedFor(title(user.id)) : '');
  } else if (f.default === false) why.push(T.offByDefault, ...lines(x.warnings).slice(0, 1));
  const panel = h('div', { class: 'more', id: `m-${f.id}`, hidden: true }), slot = h('div', { class: 'slot' });
  const word = h('span', {}, T.more);
  const more = h('button', { type: 'button', class: 'plain', 'aria-expanded': 'false', 'aria-controls': `m-${f.id}`, 'aria-label': T.moreAbout(name),
    onclick: () => unfold(!open.has(f.id)) }, word, h('i', { class: 'chev', 'aria-hidden': 'true' }));
  const unfold = on => {
    on ? open.add(f.id) : open.delete(f.id);
    if (on && !panel.childNodes.length) panel.append(...details(f, x));   // pictures are only asked for now
    panel.hidden = !on;
    more.setAttribute('aria-expanded', on);
    word.textContent = on ? T.less : T.more;
  };
  const state = ['camera', 'partly', 'offline'].includes(x.state) ? x.state : 'unknown';
  const el = h('li', { class: 'feature' + (locked ? ' fixed' : '') },
    h('label', { class: 'pick' }, box, has(x.name) ? p('span', x.name, { class: 'name' }) : h('span', { class: 'name' }, f.id)),
    h('div', { class: 'info', id: `i-${f.id}` },
      has(x.summary) && p('p', x.summary),
      why.length > 0 && h('p', {}, h('b', {}, why[0]), ' ', neat(why.slice(1).join(' '))),
      has(x.where) && h('p', { class: 'where' }, T.where, p('span', x.where))),
    h('div', { class: 'foot' }, h('span', { class: `state is-${state}` }, h('i', { 'aria-hidden': 'true' }), T.state[state]), more),
    slot, panel);
  rows.set(f.id, { el, box, slot, find: [f.id, ...['name', 'summary', 'where'].flatMap(k => [x[k]?.en, x[k]?.zh]),
    ...['en', 'zh'].flatMap(l => (x.about?.[l] ?? []).map(a => a.t))].filter(Boolean).join('\n').toLowerCase() });
  if (open.has(f.id)) unfold(true);
  return el;
}

function details(f, x) {
  const out = [], about = lines(x.about), warn = lines(x.warnings);
  const other = about.length && about !== x.about?.[lang] ? (lang === 'en' ? 'zh-Hans' : 'en') : undefined;
  if (has(x.stateNote)) out.push(p('p', x.stateNote, { class: 'quiet' }));
  if (warn.length) out.push(h('div', { class: 'warn' }, h('h4', {}, T.warnings), h('ul', {}, warn.map(w => h('li', {}, neat(w))))));
  let list = null;
  for (const a of about) {
    if (a.k === 'li') {
      if (!list) out.push(list = h('ul', { lang: other }));
      list.append(h('li', {}, neat(a.t)));
    } else { list = null; out.push(h(a.k === 'h' ? 'h4' : 'p', { lang: other }, neat(a.t))); }
  }
  if (!about.length && !has(x.summary)) out.push(h('p', {}, T.noText));
  const shots = (x.images ?? []).filter(i => safe(i.url, 'https://raw.githubusercontent.com/'));
  if (shots.length && single) {
    out.push(h('div', {}, h('p', { class: 'quiet' }, T.pictures), h('ul', {}, shots.map((i, n) => h('li', {}, link(i.url, say(i.alt) || T.picture(n + 1)))))));
  } else if (shots.length) {
    const wrap = h('div', { class: 'shots' }, shots.map((i, n) => {
      const fig = h('figure', {}, h('img', { src: i.url, alt: say(i.alt) || T.picture(n + 1), decoding: 'async', referrerpolicy: 'no-referrer',
        onerror: () => { fig.remove(); if (!wrap.childNodes.length) wrap.remove(); } }), say(i.alt) ? h('figcaption', {}, say(i.alt)) : null);
      return fig;
    }));
    out.push(wrap);
  }
  const mates = (pack.together ?? []).filter(g => g.includes(f.id)).flat().filter(id => id !== f.id);
  const rivals = (pack.conflicts ?? []).filter(g => g.includes(f.id)).flat().filter(id => id !== f.id);
  const users = pack.features.filter(o => o.needs?.includes(f.id) && !mates.includes(o.id)).map(o => o.id);
  const facts = [[T.needs, (f.needs ?? []).filter(id => !mates.includes(id))], [T.neededBy, users], [T.withs, mates], [T.rivals, rivals]]
    .filter(([, ids]) => ids.length).map(([k, ids]) => k + T.colon + names([...new Set(ids)]));
  if (f.settings?.length) facts.push(T.settings + T.colon + f.settings.join(', '));
  if (f.ownFiles?.length) facts.push(T.ownFiles + T.colon + f.ownFiles.join(', '));
  if (f.size) facts.push(T.fsize + T.colon + bytes(f.size));
  if (facts.length) out.push(h('ul', { class: 'quiet' }, facts.map(t => h('li', {}, t))));
  if (safe(x.guide)) out.push(h('p', {}, link(x.guide, T.guide)));
  return out;
}

function paint() {
  for (const [id, r] of rows) {
    r.box.checked = picked.has(id);
    r.el.classList.toggle('off', !picked.has(id));
    r.el.hidden = !!query && !r.find.includes(query);
  }
  let hits = false;
  for (const g of groups.values()) {
    const n = g.ids.filter(id => picked.has(id)).length, seen = g.ids.some(id => !rows.get(id).el.hidden);
    g.count.textContent = T.of(n, g.ids.length);
    g.n.textContent = T.of(n, g.ids.length);
    g.el.hidden = g.go.hidden = !seen;
    for (const b of g.buttons) b.hidden = !!query;   // they would also change rows that are hidden now
    hits ||= seen;
  }
  $('all').hidden = $('none').hidden = !!query;
  $('nohits').hidden = hits;
  $('count').textContent = T.count(picked.size, pack.features.length);
  const size = pack.features.reduce((n, f) => n + (picked.has(f.id) ? f.size ?? 0 : 0), 0);
  $('size').textContent = size ? T.size(bytes(size)) : '';
  $('build').disabled = busy || !!card?.busy;
  $('build').textContent = result ? T.again : T.build;
  fill($('msg-top'), ...note('top'));
  for (const [id, g] of groups) fill(g.slot, ...note('g:' + id));
  for (const [id, r] of rows) fill(r.slot, ...note(id));
}
const note = place => notes[place] ? [h('div', { class: 'note' }, notes[place]())] : [];

// Shows the new selection and says in place what else has changed.
function change(next, place, { added = [], removed = [], why = {}, errors = [] } = {}) {
  const before = picked;
  picked = next;
  notes = {};
  const on = added.filter(a => a.how !== 'fixed' && !before.has(a.id)), off = removed.filter(id => before.has(id));
  const clash = errors.filter(e => e.conflict);
  if (clash.length) picked = before;
  if (on.length || off.length || clash.length) {
    notes[place] = () => clash.length ? [h('p', {}, T.cannot(clash.map(e => names(e.conflict)).join('; ')))] : [
      off.length ? h('p', {}, T.alsoOff) : null,
      off.length ? h('ul', {}, off.map(id => h('li', {}, title(id) + T.colon + reason(why[id])))) : null,
      on.length ? h('p', {}, T.alsoOn) : null,
      on.length ? h('ul', {}, on.map(a => h('li', {}, title(a.id) + T.colon + (a.how === 'together' ? T.whyTogether : T.whyNeededBy)(title(a.because[0]))))) : null,
      h('button', { type: 'button', class: 'plain', onclick: () => change(before, 'top') }, T.undo)];
  }
  if (result || busy) { result = null; busy = false; turn++; drawResult(true); }
  remember();
  paint();
  if (notes[place]) announce([...document.querySelectorAll('.note p, .note li')].map(e => e.textContent).join(' ') + ' ' + $('count').textContent);
}
const reason = w => !w ? T.whyFixed : w.how === 'together' ? T.whyTogether(title(w.because)) : w.how === 'conflict' ? T.whyConflict(title(w.because)) : T.whyNeeds(title(w.because));

function toggle(id, on) {
  const r = on ? tick(pack, picked, id) : untick(pack, picked, id);
  change(r.picked, id, r);
}

function setGroup(id, on) {
  const ids = groups.get(id).ids, start = all(pack);
  let next = picked;
  const sum = { added: [], removed: [], why: {}, errors: [] };
  if (on) {
    const r = resolve(pack, new Set([...picked, ...ids.filter(x => start.has(x))]));
    next = r.picked; sum.added = r.added; sum.errors = r.errors;
  } else {
    for (const x of ids) {
      const r = untick(pack, next, x);
      next = r.picked;
      sum.removed.push(...r.removed.filter(y => !ids.includes(y)));
      Object.assign(sum.why, r.why);
    }
  }
  change(next, 'g:' + id, sum);
}

async function copyLink() {
  const url = `${pageUrl()}#${pack.id}=${encode(pack, picked)}`;
  let ok = true;
  try { await navigator.clipboard.writeText(url); } catch { ok = false; }
  notes = { top: () => [h('p', {}, ok ? T.copied : T.copyFail), ok ? null : h('p', { class: 'mono' }, url)] };
  paint();
  announce(ok ? T.copied : T.copyFail);
}

/* build */
function startWorker() {
  return single ? single.worker() : new Worker('core/worker.js', { type: 'module' });
}

// Builds in a worker so that the page stays usable; without a working worker it builds here.
function make(step, got) {
  const options = { page: pageUrl(), names: Object.fromEntries(pack.features.map(f => [f.id, texts.features?.[f.id]?.name?.en ?? ''])) };
  const path = entry.path, load = x => read(path + x, got), my = pack, list = new Set(picked);
  const here = () => build(my, list, load, { ...options, step });
  let w;
  try { w = startWorker(); } catch { return here(); }
  return new Promise((done, fail) => {
    let alive = false;
    const stop = () => { clearTimeout(timer); w.terminate(); };
    const instead = () => { stop(); here().then(done, fail); };
    const timer = setTimeout(instead, 5000);
    w.onerror = e => { e.preventDefault(); if (alive) { stop(); fail(new Error(e.message || 'worker')); } else instead(); };
    w.onmessage = async ({ data: m }) => {
      if (m.ready) { alive = true; clearTimeout(timer); w.postMessage({ pack: my, picked: [...list], options }); }
      else if (m.read) {
        try { const data = await load(m.read); w.postMessage({ id: m.id, data }, [data.buffer]); }
        catch (e) { w.postMessage({ id: m.id, error: String(e.message), code: e.code, detail: e.detail }); }
      } else if (m.step) step(...m.step);
      else if (m.result) { stop(); done(m.result); }
      else { stop(); fail(Object.assign(new Error(m.error), { code: m.code, detail: m.detail })); }
    };
  });
}

// A list of steps; step(name, done, total) moves it on.
function stepList(names) {
  const items = Object.entries(names).map(([k, t]) => [k, h('li', {}, t)]), bar = h('progress', { max: 1, value: 0 });
  const keys = items.map(([k]) => k);
  return {
    el: h('div', {}, h('ol', { class: 'steps' }, items.map(([, li]) => li)), bar),
    step(name, done = 0, total = 1) {
      const at = keys.indexOf(name);
      items.forEach(([k, li], i) => { li.className = i < at ? 'done' : i === at ? 'now' : ''; i === at ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current'); });
      items[at][1].textContent = names[name] + (total > 1 ? ` (${Math.min(done + 1, total)}/${total})` : '');
      bar.value = (at + done / total) / keys.length;
    },
    more(name, text) { items[keys.indexOf(name)][1].textContent = `${names[name]} · ${text}`; },
  };
}

async function run() {
  if (busy) return;
  const my = ++turn, steps = stepList(T.steps);
  busy = true; result = null; notes = {};
  paint();
  fill($('result'), steps.el);
  show($('h-build'));
  announce(T.steps.load);
  try {
    const r = await make((...a) => my === turn && steps.step(...a), n => my === turn && steps.more('load', bytes(n)));
    if (my !== turn) return;
    busy = false;
    result = { ...r, count: picked.size, total: pack.features.length };
    drawResult();
    paint();
    $('done').focus({ preventScroll: true });
    show($('h-build'));
    announce(`${T.done}. ${T.idLabel} ${r.buildId}`);
  } catch (e) {
    if (my !== turn) return;
    busy = false;
    const words = T.err[e.code] ?? T.err.other;
    fill($('result'), h('div', { class: 'box strong', role: 'alert' }, h('p', {}, words(e.detail || e.message)),
      h('button', { type: 'button', onclick: run }, T.retry)));
    paint();
  }
}

function save(name, data, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = h('a', { href: url, download: name.split('/').pop(), hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

function drawResult(changed) {
  if (card?.busy) return;   // toCard() calls again when it is done
  if (!result) {
    const full = encode(pack, picked) === '' && pack.official && pack.kind === 'link';
    fill($('result'), h('p', {}, changed ? T.changed : full ? T.readyAll(pack.source.released) : T.ready0), changed && card?.slot);
    return;
  }
  const r = result, need = r.files.filter(f => !f.info && !f.optional), extra = r.files.filter(f => f.optional), info = r.files.filter(f => f.info);
  if (card?.of !== r) card = { of: r, slot: h('div', { class: 'slot', id: 'card-slot' }) };
  const canWrite = typeof globalThis.showDirectoryPicker === 'function';
  const each = async e => {
    const b = e.currentTarget;
    b.disabled = true;   // one after the other, otherwise browsers drop some of them
    for (const f of need) { save(f.name, f.data); await new Promise(ok => setTimeout(ok, 700)); }
    b.disabled = false;
  };
  const steps = say(pack.install);
  const line = f => {
    const at = f.name.lastIndexOf('/');
    return h('li', {}, h('div', {}, h('b', { class: 'mono' }, f.name.slice(at + 1)),
      h('span', { class: 'quiet' }, bytes(f.data.length), at > 0 ? `, ${T.inFolder(f.name.slice(0, at))}` : '')),
    h('button', { type: 'button', 'aria-label': T.saveName(f.name), onclick: () => save(f.name, f.data) }, T.saveOne));
  };
  fill($('result'),
    h('h3', { id: 'done', tabindex: -1 }, T.done),
    h('dl', { class: 'id' },
      h('dt', {}, T.what), h('dd', {}, r.official ? T.kindAll(r.released) : T.kindOwn(r.count, r.total)),
      h('dt', {}, T.idLabel), h('dd', { class: 'mono' }, r.buildId)),
    h('div', { class: 'actions' },
      canWrite && h('button', { type: 'button', class: 'main', id: 'to-card', onclick: () => toCard() }, T.toCard),
      h('button', { type: 'button', class: canWrite ? '' : 'main', onclick: each }, T.toFiles(need.length)),
      h('button', { type: 'button', onclick: () => save(`${pack.id}-${r.buildId}.zip`, zip(r.files), 'application/zip') }, T.toZip)),
    card.slot,
    canWrite && h('p', { class: 'quiet' }, T.cardHint),
    h('p', { class: 'quiet' }, T.phoneHint(need[0].name)),
    h('h3', {}, T.needed), h('p', {}, T.neededNote(need.length)),
    h('ul', { class: 'files' }, need.map(line)),
    extra.length > 0 && [h('h3', {}, T.extra), h('p', {}, T.extraNote), h('ul', { class: 'files' }, extra.map(line))],
    h('details', {}, h('summary', {}, T.info(info.length)), h('p', {}, T.infoNote), h('ul', { class: 'files' }, info.map(line))),
    h('h3', {}, T.install),
    h('p', {}, T.hostTitle(brief(pack.host?.needs)) + (lang === 'zh' ? '。' : '. '), safe(pack.host?.guide) && link(pack.host.guide, T.hostGuide)),
    !r.official && h('p', { class: 'box' }, T.buttonNote),
    Array.isArray(steps) && h('ol', { class: 'install' }, steps.map(t => h('li', {}, t))));
}

async function toCard(dir, anyway) {
  const c = card, r = c.of, box = (...kids) => fill(c.slot, h('div', { class: 'note', role: 'alert' }, ...kids));
  const button = (text, go) => h('button', { type: 'button', onclick: go }, text);
  if (c.busy) return;
  c.busy = true;
  $('to-card').disabled = $('build').disabled = true;
  try {
    try { dir ??= await showDirectoryPicker({ id: 'card', mode: 'readwrite' }); } catch (e) {
      if (e.name === 'AbortError') return;   // the person closed the dialog
      throw e;
    }
    if (!anyway && !await looksLikeCard(dir)) {
      box(h('p', {}, T.cardAsk(dir.name)), h('div', { class: 'actions' }, button(T.cardOther, () => toCard()), button(T.cardAnyway, () => toCard(dir, true))));
      return;
    }
    if (!c.dir || !await dir.isSameEntry?.(c.dir)) Object.assign(c, { dir, job: newJob() });
    const steps = stepList(T.cardSteps);
    fill(c.slot, h('div', { class: 'note' }, steps.el));
    const { backup, skipped } = await saveToCard(dir, r.files, steps.step, c.job);
    c.dir = null;   // done; another click starts a new job
    box(h('p', {}, T.cardDone(dir.name)), backup && h('p', {}, T.cardBackup(backup)), skipped.length > 0 && h('p', {}, T.cardSkipped(skipped.join(', '))));
  } catch (e) {
    box(h('p', {}, e.code === 'compare' ? T.cardBad(e.message) : T.cardFail(e.message)), e.backup && h('p', {}, T.cardBackup(e.backup)),
      button(T.retry, () => toCard(dir, true)));
  } finally {
    c.busy = false;
    drawResult(true);   // the language or the selection may have changed meanwhile
    paint();
  }
}
addEventListener('beforeunload', e => { if (card?.busy) e.preventDefault(); });

/* whole page */
function draw() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
  document.title = T.title;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = T[el.dataset.t];
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', b.dataset.lang === lang);
  $('search').placeholder = T.search;
  $('jump').setAttribute('aria-label', T.jump);
  $('copy').hidden = single && !single.home;
  drawTheme();
  if (index) drawCameras();
  if (!pack || pack.id !== entry?.id) return;
  drawAbout(); drawFeatures(); paint();
  if (!busy) drawResult();
  $('work').hidden = false;
}

const dark = () => (document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function drawTheme() {
  $('theme').textContent = dark() ? T.light : T.dark;
  $('theme').title = T.theme;
}

// #<pack id>=<ids left out>
function fromLink() {
  const m = /^#([^=]+)(=(.*))?$/s.exec(location.hash);
  if (!m) return null;
  let id = m[1], code = m[3];
  try { id = decodeURIComponent(id); code = code && decodeURIComponent(code); } catch { /* keep it as it is */ }
  return { id, code };
}

async function start() {
  fill($('cameras'), h('p', {}, T.loading));
  try { index = await readJson('packs/index.json'); } catch {
    fill($('cameras'), failure(start));
    return;
  }
  const want = fromLink(), found = index.packs.find(x => x.id === (want?.id ?? store.get('camera')));
  if (found) entry = found;
  drawCameras();
  if (found) await choose(found, want?.code);
  else if (want) fill($('about-pack'), h('p', { class: 'box strong' }, T.linkPack(want.id.slice(0, 60))));
}

if (store.get('theme')) document.documentElement.dataset.theme = store.get('theme');
for (const b of document.querySelectorAll('[data-lang]')) b.addEventListener('click', () => { lang = b.dataset.lang; T = TEXT[lang]; store.set('lang', lang); draw(); });
$('theme').addEventListener('click', () => { const v = dark() ? 'light' : 'dark'; document.documentElement.dataset.theme = v; store.set('theme', v); drawTheme(); });
$('search').addEventListener('input', e => { query = e.target.value.trim().toLowerCase(); paint(); });
$('all').addEventListener('click', () => change(all(pack), 'top'));
$('none').addEventListener('click', () => change(new Set(always(pack)), 'top'));
$('copy').addEventListener('click', copyLink);
$('build').addEventListener('click', run);
addEventListener('hashchange', () => { const want = fromLink(), x = index?.packs.find(e => e.id === want?.id); if (x) choose(x, want.code); });
draw();
start();
