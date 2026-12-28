// SPDX-License-Identifier: MIT
// The page: camera -> features -> build -> save. All rules are in core/, all wording is in text.js.
import { all, always, decode, encode, tick, untick, resolve } from './core/select.js';
import { build } from './core/build.js';
import { codes, place as fillIn } from './core/menu.js';
import { looksLikeCard, newJob, saveToCard } from './core/card.js';
import { zip } from './core/zip.js';
import { TEXT } from './text.js';
import { buttons, inOrder } from './guide.js';

const single = globalThis.NCB_SINGLE;   // the one-file version (tools/make_single.py): { read, worker, home }
const $ = id => document.getElementById(id);
const store = {   // may be blocked, for example in a page opened from a file
  get(k) { try { return localStorage.getItem('ncb.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('ncb.' + k, v); } catch { /* not remembered then */ } },
};

let lang = store.get('lang') ?? (navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en');
let T = TEXT[lang];
let index = null, entry = null, pack = null, texts = {}, picked = new Set(), result = null, busy = false, turn = 0;
let changed = false;                      // there were files, but the selection is another one now
let kept = null;                           // the last files and their selection, { result, code }: they come back with it
let failed = null, steps = null;           // the last build: its error, or its list of steps while it runs
let card = null;                           // the last "Save to card": { of: result, pack, slot, busy, say, steps, dir, job }
let query = '', notes = {};               // notes: messages shown at a place, {place: () => nodes}
let coverNote = null;                      // the same for the place under the name of the camera
const open = new Set(), rows = new Map(), groups = new Map();
let asked = null;                          // the group just chosen in the bar

// Wide: the bar with the groups, the list, and at the right one open feature, the camera or the files.
// Barred: the bar and the list; details stand below their row, the files at the end.
// Narrow: one column. The search stays at the top, the bar is a block above the list.
const wide = matchMedia('(min-width: 1180px)'), barred = matchMedia('(min-width: 960px)');
let view = 'camera';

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
  el.replaceChildren(...kids.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
const say = v => typeof v === 'string' ? v : v?.[lang] ?? v?.en ?? v?.zh ?? '';
const has = v => typeof v === 'string' ? !!v : !!(v && (v[lang]?.length || v.en?.length || v.zh?.length));
// keeps AF-C, AF-ON, 1.70-r5, "i menu" and "15 KB" on one line
const neat = t => t.replace(/\bAF-(?=[A-Z])/g, 'AF\u2011').replace(/(\d)-(?=r\d)/g, '$1\u2011').replace(/\bi (?=menu|button)/g, 'i\u00a0').replace(/(\d) (?=(?:KB|MB|MiB|s|MHz|GHz)\b)/g, '$1\u00a0');
const lines = v => v?.[lang]?.length ? v[lang] : v?.en?.length ? v.en : v?.zh ?? [];
// an element with a project text; marks the language when only the other one exists
function p(tag, v, props = {}) {
  const other = typeof v === 'object' && v && !v[lang]?.length ? (lang === 'en' ? 'zh-Hans' : 'en') : undefined;
  return h(tag, { lang: other, ...props }, neat(say(v)));
}
const title = id => say(texts.features?.[id]?.name) || id;
const quote = lang => id => lang === 'zh' ? `「${title(id)}」` : title(id);
const names = (ids, most = ids.length, more = T.more) => ids.slice(0, most).map(quote(lang)).join(lang === 'zh' ? '、' : ', ') + (ids.length > most ? more(ids.length - most) : '');
// for the search: AF-ON, AF\u2011ON and "af on" are the same
const flat = t => t.normalize('NFKC').toLowerCase().replace(/[\s\u2010\u2011-]+/g, ' ');
const bytes = n => n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 2 : 1)} MB`;
const link = (url, text, props = {}) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...props }, text);
const safe = (url, start = 'https://') => typeof url === 'string' && url.startsWith(start) ? url : null;
const pageUrl = () => single ? single.home ?? '' : location.href.replace(/#.*/s, '');
const announce = text => { $('live').textContent = ''; setTimeout(() => { $('live').textContent = text; }, 50); };
const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const show = (el, block = 'start') => el.scrollIntoView({ behavior: quiet() ? 'auto' : 'smooth', block });
// for messages that take the place of the button that was pressed; a person who has gone elsewhere stays there
const keepFocus = el => { if (!document.activeElement || document.activeElement === document.body) el?.focus({ preventScroll: true }); };

/* places */
const move = (el, into, before) => { if (el.parentNode !== into) into.insertBefore(el, before); };
function place() {
  const w = wide.matches, side = $('plate');
  side.hidden = !w;
  if (w) document.documentElement.style.setProperty('--bar', `${side.offsetWidth - side.clientWidth - 1}px`);   // the room its scrollbar takes
  barred.matches ? move($('find'), $('head'), $('lang')) : move($('find'), $('work'), $('side'));
  barred.matches ? move($('unofficial'), $('dock'), $('build')) : move($('unofficial'), $('cover').parentNode, $('cover'));
  (w ? side : $('place-camera')).append($('view-camera'));
  if (w) side.append($('view-feature'));
  (w ? side : $('place-files')).append($('view-files'));
  if (w && open.size > 1) for (const id of [...open].slice(0, -1)) rows.get(id)?.fold(false);
  for (const id of open) put(id);
  look(w && open.size && view === 'camera' ? 'feature' : view);
}
// the open panel of a feature belongs on the right side or below its row
function put(id) {
  const r = rows.get(id);
  if (!r) return;
  if (wide.matches) $('view-feature').replaceChildren(r.panel); else r.el.append(r.panel);
}
function look(name) {
  if (name === 'feature' && !open.size) name = 'camera';
  view = name;
  const w = wide.matches;
  for (const v of ['camera', 'feature', 'files']) $('view-' + v).hidden = w && v !== view;
  $('view-files').hidden = w ? view !== 'files' : !pack;
  for (const b of document.querySelectorAll('[data-view]')) {
    b.setAttribute('aria-pressed', b.dataset.view === view);
    b.disabled = b.dataset.view !== 'camera' && ($('work').hidden || (b.dataset.view === 'feature' && !open.size));
  }
  for (const [id, r] of rows) r.el.classList.toggle('shown', w && view === 'feature' && open.has(id));
  const group = view === 'feature' && [...groups].find(([, g]) => g.ids.some(id => open.has(id)))?.[1];   // the running head
  $('section').textContent = group ? group.name : '';
  $('plate').scrollTop = 0;
}

/* the drawing of the camera */
function letter(drawing, marked) {   // writes the names; "marked": only these buttons
  for (const g of drawing.querySelectorAll('[data-part]')) {
    g.classList.toggle('on', !!marked?.includes(g.dataset.part));
    g.querySelector('text').textContent = T.part[g.dataset.part].replace(/\s*[(（].*/, '');
  }
  drawing.classList.toggle('marks', !!marked);
  drawing.setAttribute('aria-label', marked ? T.buttons(partNames(marked)) : T.backCaption);
  return drawing;
}
// the names of buttons in the order of the drawing: down the right side, then beside the screen, then above it
const spot = k => { const t = $('back').querySelector(`[data-part="${k}"] text`); return (t.getAttribute('x') > 500 ? 0 : t.getAttribute('text-anchor') ? 1000 : 2000) + +t.getAttribute('y'); };
const partNames = list => [...list].sort((a, b) => spot(a) - spot(b)).map(k => T.part[k]).join(lang === 'zh' ? '、' : ', ');
function drawing(marked) {
  const el = $('back').cloneNode(true);
  el.removeAttribute('id');
  // wide enough for the larger names on a phone; only "Movie record" stands above the camera
  el.setAttribute('viewBox', marked.includes('rec') ? '-4 -30 772 432' : '-4 -4 772 406');
  return letter(el, marked);
}

async function read(path, got) {
  if (single) return single.read(path);
  let r;
  try { r = await fetch(path, path.endsWith('.json') ? { cache: 'no-cache' } : {}); } catch { r = null; }
  // a login page of a hotel or a proxy also comes with "ok"; no file of a pack is HTML
  if (!r?.ok || /^text\/html\b/.test(r.headers.get('content-type'))) throw Object.assign(new Error(path), { code: 'load', detail: path });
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
  const here = $('cameras').contains(document.activeElement);
  fill($('cameras'), ...index.packs.map(x => h('label', { class: 'camera camera-cols', onclick: e => { if (e.detail) unfold(false); } },   // not with the arrow keys, they pass over other cameras
    h('input', { type: 'radio', name: 'camera', value: x.id, checked: x.id === entry?.id, onchange: () => choose(x) }),
    h('b', {}, x.camera), h('span', { class: 'firmware' }, h('span', { class: 'sr' }, T.colFirmware + ' '), x.firmware),
    has(x.title) && p('span', x.title, { class: 'project' }), has(x.note) && p('span', x.note, { class: 'about' }))));
  if (here) $('cameras').querySelector(':checked')?.focus({ preventScroll: true });   // the arrow keys go on working
  const list = index.elsewhere ?? [];
  $('elsewhere').hidden = !list.length;
  $('elsewhere').querySelector('summary').textContent = `${T.other} (${list.length})`;
  fill($('elsewhere').querySelector('ul'), ...list.map(x => h('li', { class: 'camera-cols' },
    h('b', {}, x.camera), h('span', { class: 'firmware' }, x.firmware ?? ''),
    h('span', { class: 'project' }, safe(x.url) ? link(x.url, x.project) : x.project), has(x.note) && p('span', x.note, { class: 'about' }))));
}

const model = x => x.camera.replace(/ (?=[^ ]+$)/, '\u00a0');   // "Z 7II" stays on one line

// The head of the page. Once a camera is chosen, the table of cameras is folded and the list starts higher up.
function drawChosen() {
  $('model').textContent = entry ? model(entry) : T.step1;
  fill($('chosen'), entry && h('ul', { class: 'facts' }, fact(T.colFirmware, entry.firmware), has(entry.title) && fact(T.colProject, p('span', entry.title))),
    entry && has(entry.note) && p('p', entry.note, { class: 'quiet' }));
  $('change').hidden = !entry;
  document.body.classList.toggle('start', !entry);
  fill($('cover-note'), coverNote?.());
}
function unfold(on) {
  $('choice').hidden = !on;
  $('change').setAttribute('aria-expanded', on);
}

// About the pack. Above the list there is only room for the part that has to be done first, the rest is folded there.
function drawAbout() {
  const s = pack.source, host = pack.host ?? {}, was = $('about-more')?.open;
  const head = h('h3', {}, T.hostTitle(brief(say(host.needs)))), guide = hostGuide(host), more = guide && h('p', {}, guide);
  const text = [has(host.needs) && !brief(say(host.needs)) && p('p', host.needs), p('p', has(host.text) ? host.text : T.hostText)];
  const terms = (pack.card ?? []).some(c => c.info && c.name === 'NOTICE') && /^[\w.-]+\/[\w.-]+$/.test(s.name);
  const facts = h('ul', { class: 'facts' }, fact(T.from, safe(s.url) ? link(s.url, s.name) : s.name), fact(T.version, s.version),
    fact(T.commit, h('span', { class: 'mono' }, s.commit.slice(0, 7))),
    fact(T.licence, s.licence, terms && [lang === 'zh' ? '，' : '; ', T.someData, ' ', link(`https://github.com/${s.name}/blob/${s.commit}/NOTICE`, 'NOTICE')]));
  fill($('about-pack'), wide.matches ? [h('div', { class: 'host' }, head, text, more), facts]
    : [h('div', { class: 'host' }, head, more), h('details', { id: 'about-more', open: was }, h('summary', {}, T.aboutMore),
      has(entry.note) && p('p', entry.note, { class: 'about-note' }), text, facts)]);
}
const hostGuide = host => (lang === 'zh' && safe(host?.guideZh) || safe(host?.guide)) && link(lang === 'zh' && safe(host.guideZh) || host.guide, T.hostGuide);
// one line of a table with a name in the margin and the value beside it
const fact = (name, ...value) => h('li', {}, h('span', { class: 'key' }, name, h('span', { class: 'colon' }, T.colon.trim())), h('span', { class: 'gap' }, ' '), h('span', { class: 'value' }, ...value));

const brief = v => v && v.length <= 20 ? v.replaceAll('-', '\u2011') : '';   // a version fits into the heading, a sentence does not

async function choose(x, code) {
  const my = ++turn;
  entry = x;
  $('elsewhere').open = false;
  $('work').hidden = true;
  fill($('about-pack'));
  coverNote = () => h('p', {}, T.loading);
  drawCameras(); drawChosen();   // its name stands there at once, also when the files do not come
  look('camera');
  let a, b;
  try {   // without the texts there would be no warnings either, so there is no list without them
    [a, b] = await Promise.all([readJson(x.path + 'pack.json'), readJson(x.path + 'texts.json')]);
  } catch {
    if (my !== turn) return;
    coverNote = () => failure(() => { unfold(false); choose(x, code); });
    drawChosen();
    unfold(true);
    keepFocus($('cover-note').querySelector('button'));
    return;
  }
  if (my !== turn) return;
  pack = a; texts = b; result = kept = failed = coverNote = null; busy = false; changed = !!card?.busy; notes = {}; query = ''; $('search').value = '';
  open.clear();
  $('view-feature').replaceChildren();
  view = 'camera';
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
  announce(`${$('msg-top').textContent} ${$('count').textContent}`);
}

// a link to a camera this page does not have
function lost(id) {
  coverNote = () => h('p', { class: 'box' }, T.linkPack(id.slice(0, 60)));
  drawChosen();
  unfold(true);
  if (pack && !$('work').hidden) remember();   // the address names the camera that is shown
  scrollTo(0, 0);
  announce(T.linkPack(id.slice(0, 60)));
}

const failure = again => h('div', { class: 'box', role: 'alert' }, h('p', {}, T.loadFail),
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
  fill($('features'));
  fill($('jump'));
  const off = pack.features.filter(f => f.default === false).map(f => f.id);
  $('hint').textContent = T.hint(off.length ? names(off) : '');
  for (const g of list) {
    const inside = pack.features.filter(f => groupOf(f) === g.id);
    if (!inside.length) continue;
    const count = h('span', { class: 'n' }), n = h('span', { class: 'n' }), name = say(g.name);
    const buttons = inside.every(f => always(pack).has(f.id)) ? [] : [h('button', { type: 'button', class: 'plain', 'aria-label': T.groupAll(name), onclick: () => setGroup(g.id, true) }, T.all),
      h('button', { type: 'button', class: 'plain', 'aria-label': T.groupNone(name), onclick: () => setGroup(g.id, false) }, T.none)];
    const el = h('section', { class: 'group' }, h('header', { class: 'feature-cols' }, h('h3', {}, h('span', {}, name), ' ', count), h('div', {}, buttons)), h('ul', {}, inside.map(row)));
    const go = h('button', { type: 'button', onclick: () => { asked = g.id; show(el); spy(); } }, h('span', {}, name), ' ', n);
    groups.set(g.id, { name, ids: inside.map(f => f.id), el, go, count, n, buttons });
    $('features').append(el);
    $('jump').append(go);
  }
}

// ON or OFF. In the list it shows one word, beside the title of the open feature both.
function onOff(id, props = {}) {
  const locked = always(pack).has(id);
  return h('button', { type: 'button', role: 'switch', class: 'switch', disabled: locked, 'aria-label': title(id), 'aria-checked': String(picked.has(id)), onclick: () => toggle(id), ...props },
    h('span', {}, 'ON'), h('span', {}, 'OFF'), locked && h('small', {}, T.fixedShort));
}

// why a feature cannot be left out, or is off at the start
function reason(f, x) {
  const why = [];
  if (always(pack).has(f.id)) {
    const user = pack.features.find(o => always(pack).has(o.id) && o.needs?.includes(f.id));
    why.push(T.fixed, f.fixed ? say(f.fixed) : user ? T.fixedFor(title(user.id)) : '');
  } else if (f.default === false) why.push(T.offByDefault, ...lines(x.warnings).slice(0, 1));
  return why.length > 0 && h('p', {}, h('b', {}, why[0]), lang === 'zh' ? '' : ' ', neat(why.slice(1).join(lang === 'zh' ? '' : ' ')));
}

function row(f) {
  const x = texts.features?.[f.id] ?? {}, name = title(f.id), i = k => `${k}-${f.id}`;
  const flip = onOff(f.id, { 'aria-describedby': `${i('i')} ${i('w')} ${i('t')}` });
  const panel = h('div', { class: 'more', id: i('m'), hidden: true });
  const label = p('span', has(x.name) ? x.name : f.id);
  const more = h('button', { type: 'button', class: 'name', 'aria-expanded': 'false', 'aria-controls': i('m'), 'aria-label': T.moreAbout(name), onclick: () => press() },
    label, h('i', { class: 'chev', 'aria-hidden': 'true' }));
  const fold = on => {
    if (on && wide.matches) for (const id of [...open]) if (id !== f.id) rows.get(id)?.fold(false);
    on ? open.add(f.id) : open.delete(f.id);
    if (on && !panel.childNodes.length) panel.append(...details(f, x));   // pictures are only asked for now
    panel.hidden = !on;
    more.setAttribute('aria-expanded', on);
    if (on) put(f.id); else if (wide.matches) panel.remove();
  };
  const press = () => {
    if (!wide.matches) return fold(!open.has(f.id));
    if (open.has(f.id) && view === 'feature') return panel.querySelector('h3').focus();   // a second press goes to the text
    fold(true);
    look('feature');
  };
  const state = ['camera', 'partly', 'offline'].includes(x.state) ? x.state : 'unknown';
  const other = has(x.where) && !x.where[lang]?.length ? (lang === 'en' ? 'zh-Hans' : 'en') : undefined;
  const hit = h('span', { class: 'hit', hidden: true }), summary = has(x.summary) && p('p', x.summary);
  if (summary) summary.append(' ', hit);
  const cell = h('span', { class: 'where', id: i('w') });
  const el = h('li', { class: 'feature feature-cols', onclick: e => { if (wide.matches && !e.target.closest('button, a') && !String(getSelection())) press(); } },
    more, flip,
    cell,
    h('span', { class: 'size num' }, f.size ? bytes(f.size) : ''),
    h('span', { class: `test is-${state}`, id: i('t') }, h('span', { class: 'short', 'aria-hidden': 'true' }, T.test[state]), h('span', { class: 'long' }, T.state[state])),
    h('div', { class: 'info', id: i('i') }, summary || h('p', {}, hit), reason(f, x)));
  const all = l => [x.name?.[l], x.summary?.[l], ...(x.about?.[l] ?? []).map(a => a.t), ...(x.warnings?.[l] ?? [])];
  const text = flat([...lines(x.about).map(a => a.t), ...lines(x.warnings)].join('\n'));
  const both = flat([...all('en'), ...all('zh')].filter(Boolean).join('\n')), r = { el, flip, more, panel, fold, hit };
  r.where = of => {   // the numbers in Custom Settings depend on the selection
    if (panel.childNodes.length) fill(panel.querySelector('.numbers'), numbers(x, of));
    const now = where(x, of), at = say(now);
    if (r.at === at) return;
    r.at = at;
    cell.title = at;
    fill(cell, at && [h('span', { class: 'sr' }, T.where),
      h('span', { class: 'full', lang: other }, menu(at)), h('span', { class: 'brief', lang: other, 'aria-hidden': 'true' }, menu(shorter(at)))]);
    if (panel.childNodes.length) fill(panel.querySelector('.menu-place') ?? h('i'), menu(at));
    r.seen = flat([f.id, name, say(x.summary), at].join('\n'));
    r.text = `${r.seen} ${text}`;
    r.find = [r.text, both, flat(Object.values(now).join('\n'))].join(' ');
  };
  rows.set(f.id, r);
  if (open.has(f.id)) fold(true);
  return el;
}

// The place in the camera's menu with the numbers that Custom Settings has in this selection.
const where = (x, of) => Object.fromEntries(Object.entries(typeof x.where === 'string' ? { en: x.where } : x.where ?? {}).map(([l, t]) => [l, fillIn(t, of)]));
// Numbers (d18) are set off.
const CODE = /\b([a-g]\d{1,2})\b/;
const menu = t => neat(t).split(CODE).map((w, n) => n % 2 ? h('b', {}, w) : w);
// For the narrow column: the first part of the way, without "Menu" (the head of the column says it). Of numbers only the numbers.
function shorter(t) {
  const head = t.replace(/[,，:：;；].*/s, ''), found = head.match(new RegExp(CODE, 'g'));
  return found ? head.slice(0, head.search(CODE)) + found.join(lang === 'zh' ? '、' : ', ') : head.replace(/ Menu\b/g, '').replace(/菜单的 .*/, '菜单');
}
// The guides use the numbers of the full build. [["d18", "d17"], ["d19", undefined]]: the numbers that are others in this selection
const moved = of => [...codes(pack, new Set(pack.features.map(f => f.id)))].flatMap(([id, list]) => list.map((code, n) => [code, of.get(id)?.[n]])).filter(([a, b]) => a !== b)
  .sort(([a], [b]) => a[0].localeCompare(b[0]) || a.slice(1) - b.slice(1));
// ... and those of them that a text speaks of. "as on the Z8 (d19)" is another camera.
function numbers(x, of) {
  const said = [say(x.summary), ...lines(x.about).map(a => a.t), ...lines(x.warnings), say(x.stateNote)].join('\n').match(/(?<!Z8 ?[(（])\b[a-g]\d{1,2}\b/g) ?? [];
  const out = moved(of).filter(([code]) => said.includes(code));
  return out.length > 0 && h('p', { class: 'box' }, T.numbers(out));
}

// The page about one feature.
function details(f, x) {
  const out = [], about = lines(x.about), warn = lines(x.warnings);
  const other = about.length && about !== x.about?.[lang] ? (lang === 'en' ? 'zh-Hans' : 'en') : undefined;
  out.push(h('div', { class: 'head' }, h('h3', { tabindex: -1 }, title(f.id)), onOff(f.id), has(x.summary) && p('p', x.summary), reason(f, x)));
  const figure = (inside, words, props = {}) => h('figure', props, inside, h('figcaption', { 'data-fig': T.fig }, neat(words)));
  const shots = (x.images ?? []).filter(i => safe(i.url, 'https://raw.githubusercontent.com/'));
  const pictures = single ? [] : shots.map((i, n) => {
    const words = say(i.alt) || T.picture(n + 1);
    const fig = figure(h('img', { src: i.url, alt: words, decoding: 'async', referrerpolicy: 'no-referrer', onerror: () => fig.remove() }), words, { lang: lang === 'zh' && typeof i.alt === 'string' ? 'en' : undefined });
    return fig;
  });
  const used = buttons(f.id, x), back = used.length ? figure(drawing(used), T.buttons(partNames(used))) : null;
  back?.classList.add('drawing');
  if (pictures.length) out.push(pictures[0]);
  if (warn.length) out.push(h('div', { class: 'warn' }, h('h4', {}, T.warnings), warn.length > 1 ? h('ul', {}, warn.map(w => h('li', {}, neat(w)))) : h('p', {}, neat(warn[0]))));
  out.push(h('div', { class: 'numbers' }, numbers(x, codes(pack, picked))));
  // a run of list items: steps, a table when every item reads "name: value", or a plain list
  const run = [], steps = inOrder(f.id, other === 'zh-Hans' ? 'zh' : other ?? lang);
  let left = steps;
  const flush = () => {
    if (!run.length) return;
    const n = Math.min(left, run.length), first = run.slice(0, n), rest = run.slice(n), pair = /^([^:：.。]{1,34}(?:\([^)]*\))?)[:：] ?(.+)$/s;
    left -= n;
    if (first.length) out.push(h('ol', { class: 'inorder', lang: other }, first.map(t => h('li', {}, neat(t)))));
    if (rest.length > 1 && rest.every(t => pair.test(t))) {
      out.push(h('ul', { class: 'facts', lang: other }, rest.map(t => { const m = pair.exec(t); return fact(neat(m[1]), neat(m[2])); })));
    } else if (rest.length) out.push(h('ul', { lang: other }, rest.map(t => h('li', {}, neat(t)))));
    run.length = 0;
  };
  for (const a of about) {
    if (a.k === 'li') { run.push(a.t); continue; }
    flush();
    out.push(h(a.k === 'h' ? 'h4' : 'p', { lang: other }, neat(a.t)));
  }
  flush();
  if (!about.length && !has(x.summary)) out.push(h('p', {}, T.noText));
  if (back) pictures.length ? out.push(back) : out.splice(1, 0, back);   // without a picture the drawing comes first
  out.push(...pictures.slice(1));
  if (shots.length && single) out.push(h('div', {}, h('p', { class: 'quiet' }, T.pictures), h('ul', {}, shots.map((i, n) => h('li', {}, link(i.url, say(i.alt) || T.picture(n + 1)))))));
  const mates = (pack.together ?? []).filter(g => g.includes(f.id)).flat().filter(id => id !== f.id);
  const rivals = (pack.conflicts ?? []).filter(g => g.includes(f.id)).flat().filter(id => id !== f.id);
  const users = pack.features.filter(o => o.needs?.includes(f.id) && !mates.includes(o.id)).map(o => o.id);
  const state = ['camera', 'partly', 'offline'].includes(x.state) ? x.state : 'unknown';
  const facts = [has(x.where) && fact(T.colMenu, h('span', { class: 'menu-place', lang: x.where[lang]?.length ? undefined : lang === 'en' ? 'zh-Hans' : 'en' }, menu(say(where(x, codes(pack, picked)))))),
    fact(T.colTest, T.state[state] + (lang === 'zh' ? '。' : '. '), has(x.stateNote) && p('span', x.stateNote)),
    f.size > 0 && fact(T.fsize, bytes(f.size)),
    ...[[T.needs, (f.needs ?? []).filter(id => !mates.includes(id))], [T.neededBy, users], [T.withs, mates], [T.rivals, rivals]]
      .filter(([, ids]) => ids.length).map(([k, ids]) => fact(k, names([...new Set(ids)]))),
    f.settings?.length > 0 && fact(T.settings, f.settings.join(', ')),
    f.ownFiles?.length > 0 && fact(T.ownFiles, f.ownFiles.join(', '))];
  out.push(h('ul', { class: 'facts' }, facts));
  if (safe(x.guide)) out.push(h('p', {}, link(lang === 'zh' && safe(x.guideZh) || x.guide, T.guide)));
  return out;
}

function paint() {
  const out = leftOut(), of = codes(pack, picked), words = query.split(' '), every = t => words.every(w => t.includes(w));
  for (const [id, r] of rows) {
    for (const b of [r.flip, r.panel.querySelector('.switch')]) b?.setAttribute('aria-checked', picked.has(id));
    r.el.classList.toggle('off', !picked.has(id));
    r.where(of);
    r.el.hidden = !every(r.find);
    r.hit.hidden = !query || every(r.seen);
    r.hit.textContent = r.hit.hidden ? '' : every(r.text) ? T.inText : T.inOther;
  }
  let hits = 0;
  for (const g of groups.values()) {
    const n = g.ids.filter(id => picked.has(id)).length, seen = g.ids.filter(id => !rows.get(id).el.hidden).length;
    g.count.textContent = query ? T.found(seen) : T.of(n, g.ids.length);
    g.n.textContent = query ? seen : n < g.ids.length ? T.of(n, g.ids.length) : n;   // only a group with something left out says more
    g.go.classList.toggle('part', !query && n < g.ids.length);
    g.go.disabled = g.el.hidden = !seen;   // in the bar every group stays at its place
    for (const b of g.buttons) b.hidden = !!query;   // they would also change rows that are hidden now
    hits += seen;
  }
  $('all').hidden = $('none').hidden = !!query;
  $('found').hidden = !query;
  $('found').textContent = !query ? '' : hits ? T.foundAll(hits) : T.noHits;
  $('left').classList.toggle('none', $('left-fold').disabled = !out.length);
  $('left').querySelector('.n').textContent = out.length;
  fill($('left').querySelector('ul'), out.map(id => h('li', {}, h('button', { type: 'button', onclick: () => jump(id) }, title(id)))));
  $('count').textContent = T.count(picked.size, pack.features.length);
  // the files when their size is known; before a build of parts it is only known for the features
  const sum = list => list.reduce((n, x) => n + x, 0), ready = pack.prebuilt?.files[pack.prebuilt.switches.map(x => picked.has(x) ? '1' : '0').join('')]?.bytes;
  const files = result ? sum(result.files.filter(f => !f.info && !f.optional).map(f => f.data.length)) : ready, size = sum(pack.features.map(f => picked.has(f.id) ? f.size ?? 0 : 0));
  $('size').textContent = files ? T.sizeFiles(bytes(files)) : size ? T.size(bytes(size)) : '';
  $('dock-model').textContent = T.on(entry.camera, entry.firmware);
  $('build').disabled = busy || !!card?.busy;
  $('build').classList.toggle('main', !result);   // once the files are there, saving them is the next step
  $('build').textContent = busy ? T.building : result ? T.again : T.build;
  fill($('msg-top'), ...note('top'));
  fill($('said'), ...note('said'));
  fill($('copy-note'), notes.copy?.() ?? h('p', {}, T.copyNote));
}
const note = place => notes[place] ? [h('div', { class: 'note' }, notes[place]())] : [];
const leftOut = () => [...groups.values()].flatMap(g => g.ids).filter(id => !picked.has(id));

// goes to the row of a feature and opens it
function jump(id) {
  const r = rows.get(id);
  if (r.el.hidden) { query = $('search').value = ''; paint(); }
  r.fold(true);
  look('feature');
  show(r.more, 'center');
  r.more.focus({ preventScroll: true });
}

// Does something and keeps "el" where it is on the screen, whatever has become longer or shorter above it.
function steady(el, act) {
  const top = el?.getBoundingClientRect().top;
  act();
  const by = el?.isConnected ? el.getBoundingClientRect().top - top : 0;
  if (by) scrollBy({ top: by, behavior: 'instant' });
}

// Shows the new selection. What else has changed is said above the foot of the page, so that the list does not move.
// "head": what has been done; "lead": the same, but only worth a message when something else has changed too.
// "from": gives the button that was pressed, which gets the focus back after Undo and Close.
function change(next, { added = [], removed = [], why = {}, errors = [], head, lead, from } = {}) {
  const before = picked, code = encode(pack, before);
  picked = next;
  notes = {};
  const on = added.filter(a => a.how !== 'fixed' && !before.has(a.id)), off = removed.filter(id => before.has(id));
  const clash = errors.filter(e => e.conflict);
  if (clash.length) picked = before;
  const undo = encode(pack, picked) !== code && (() => { change(before, { from }); from().focus({ preventScroll: true }); });
  if (on.length || off.length || clash.length || head) {
    const close = () => { delete notes.said; fill($('said')); from().focus({ preventScroll: true }); };
    const list = (items, line) => h('ul', {}, items.map(x => h('li', {}, line(x))));
    const said = () => {   // made again when the language changes
      const first = h('p', {}, (head ?? lead)());
      if (off.length || on.length) first.append(lang === 'zh' ? '' : ' ', off.length ? T.alsoOff : T.alsoOn);
      return [first, off.length > 0 && list(off, id => title(id) + T.colon + cause(why[id])), off.length > 0 && on.length > 0 && h('p', {}, T.alsoOn),
        on.length > 0 && list(on, a => title(a.id) + T.colon + (a.how === 'together' ? T.whyTogether : T.whyNeededBy)(title(a.because[0])))];
    };
    notes.said = () => [...clash.length ? [h('p', {}, T.cannot(clash.map(e => names(e.conflict)).join(lang === 'zh' ? '；' : '; ')))] : said(),
      h('div', { class: 'actions' }, undo && h('button', { type: 'button', class: 'plain', onclick: undo }, T.undo), h('button', { type: 'button', class: 'plain', onclick: close }, T.close))];
  }
  const now = encode(pack, picked);
  if (now !== code) {
    if (result) kept = { result, code };
    if (result || busy || failed) { result = failed = null; busy = false; turn++; changed = true; }
    if (kept?.code === now) { result = kept.result; changed = false; }   // back to the selection these files are for
  }
  steady(from?.(), () => { drawResult(); remember(); paint(); });
  announce([...document.querySelectorAll('.note:not(#card-slot *) :is(p, li)')].map(e => e.textContent).join(' ') + ' ' + $('count').textContent);
}
const cause = w => !w ? T.whyFixed : w.how === 'together' ? T.whyTogether(title(w.because)) : w.how === 'conflict' ? T.whyConflict(title(w.because)) : T.whyNeeds(title(w.because));

function toggle(id) {
  const r = picked.has(id) ? untick(pack, picked, id) : tick(pack, picked, id);
  change(r.picked, { ...r, lead: () => (r.picked.has(id) ? T.nowOn : T.nowOff)(title(id)), from: () => rows.get(id).flip });
}

// "All on" and "All off", for a group or for everything. On never switches a feature off: what is off at the start, or cannot
// be combined with something that is on, stays as it is and is named.
function setMany(ids, on, whole, from) {
  const start = all(pack), fixed = ids.some(id => always(pack).has(id));
  let next = picked;
  const sum = { added: [], removed: [], why: {}, from };
  if (on) {
    for (const x of ids) {
      if (next.has(x) || !start.has(x)) continue;
      const r = resolve(pack, new Set([...next, x]));
      if (r.errors.length) continue;
      next = r.picked;
      sum.added.push(...r.added.filter(a => !ids.includes(a.id)));
    }
    const rest = ids.filter(x => !next.has(x));
    sum.head = () => (whole ? T.allOn : T.groupOn)(names(rest));
  } else {
    sum.head = () => (whole ? T.allOff : T.groupOff)(fixed);
    for (const x of ids) {
      const r = untick(pack, next, x);
      next = r.picked;
      sum.removed.push(...r.removed.filter(y => !ids.includes(y)));
      Object.assign(sum.why, r.why);
    }
  }
  change(next, sum);
}
const setGroup = (id, on) => setMany(groups.get(id).ids, on, false, () => groups.get(id).buttons[on ? 0 : 1]);

async function copyLink() {
  const url = `${pageUrl()}#${pack.id}=${encode(pack, picked)}`;
  let ok = true;
  try { await navigator.clipboard.writeText(url); } catch { ok = false; }
  notes = { copy: () => [h('p', {}, ok ? T.copied : T.copyFail), ok ? null : h('p', { class: 'mono' }, url)] };
  paint();
  announce(ok ? T.copied : T.copyFail);
}

/* build */
function startWorker() {
  return single ? single.worker() : new Worker('core/worker.js', { type: 'module' });
}

// Builds in a worker so that the page stays usable; without a working worker it builds here.
function make(step, got) {
  const options = { page: pageUrl(), lang, names: Object.fromEntries(pack.features.map(f => [f.id, title(f.id)])) };   // for BUILD.TXT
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
    rename(now) { names = now; for (const [k, li] of items) li.textContent = names[k]; },   // the counter comes back with the next step
  };
}

async function run() {
  if (busy) return;
  const my = ++turn, code = encode(pack, picked), list = steps = stepList(T.steps);
  busy = true; result = kept = failed = null; changed = false; notes = {};
  paint();
  fill($('result'), list.el);
  look('files');
  if (!wide.matches) show($('h-build'));
  announce(T.steps.load);
  try {
    const r = await make((...a) => my === turn && list.step(...a), n => my === turn && list.more('load', bytes(n)));
    if (my !== turn) return;
    busy = false;
    result = { ...r, count: picked.size, total: pack.features.length };
    kept = { result, code };
    drawResult();
    paint();
    if (view === 'files' || !wide.matches) $('done').focus({ preventScroll: true });
    if (!wide.matches) show($('h-build'));
    announce(`${T.done}. ${r.official ? `${T.version} ${pack.source.version}` : `${T.idLabel} ${r.buildId}`}`);
  } catch (e) {
    if (my !== turn) return;
    busy = false;
    failed = e;
    drawResult();
    paint();
    if (view === 'files' || !wide.matches) keepFocus($('result').querySelector('button'));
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

function drawResult() {
  if (card?.busy) return;   // toCard() calls again when it is done
  if (card) drawCard(card);
  if (failed) {
    fill($('result'), h('div', { class: 'box', role: 'alert' }, h('p', {}, (T.err[failed.code] ?? T.err.other)(failed.detail || failed.message)),
      h('button', { type: 'button', onclick: run }, T.retry)));
    return;
  }
  const own = encode(pack, picked) !== '', todo = say(pack.install), guide = hostGuide(pack.host);
  const install = left => [h('h3', {}, T.install),
    h('p', {}, T.hostTitle(brief(say(pack.host?.needs))) + (lang === 'zh' ? '。' : '. '), guide),
    left && h('p', { class: 'box' }, T.buttonNote),
    Array.isArray(todo) && h('ol', { class: 'inorder' }, todo.map(t => h('li', {}, t))),
    moved(codes(pack, picked)) && h('p', { class: 'quiet' }, T.numbersMove)];
  // what is off at the start has a reason, for example that it needs another camera host
  const risky = pack.features.filter(f => f.default === false && picked.has(f.id)).map(f => [title(f.id), texts.features?.[f.id]?.warnings]).filter(([, w]) => lines(w).length)
    .map(([name, w]) => h('p', { class: 'box' }, h('b', {}, name + T.colon), h('span', { lang: w[lang]?.length ? undefined : lang === 'en' ? 'zh-Hans' : 'en' }, neat(lines(w)[0]))));
  if (!result) {
    const full = !own && pack.official && pack.kind === 'link';
    fill($('result'), h('p', {}, changed ? T.changed : full ? T.readyAll(pack.source.released) : T.ready0), changed && !card?.asks && card?.slot, risky, install(own));
    return;
  }
  const r = result, need = r.files.filter(f => !f.info && !f.optional), extra = r.files.filter(f => f.optional), info = r.files.filter(f => f.info);
  if (card?.of !== r) card = { of: r, pack, slot: h('div', { class: 'slot', id: 'card-slot' }) };
  const canWrite = typeof globalThis.showDirectoryPicker === 'function', out = leftOut();
  const each = async e => {
    const b = e.currentTarget;
    b.disabled = true;   // one after the other, otherwise browsers drop some of them
    for (const f of need) { save(f.name, f.data); await new Promise(ok => setTimeout(ok, 700)); }
    b.disabled = false;
  };
  const line = f => {
    const at = f.name.lastIndexOf('/');
    return h('li', {}, h('b', { class: 'mono' }, f.name.slice(at + 1)), ' ',
      h('span', { class: 'size' }, bytes(f.data.length), at > 0 && !f.info ? `${lang === 'zh' ? '，' : ', '}${T.inFolder(f.name.slice(0, at))}` : ''),
      h('button', { type: 'button', class: 'plain', 'aria-label': T.saveName(f.name), onclick: () => save(f.name, f.data) }, T.saveOne));
  };
  const table = list => [h('div', { class: 'heads', 'aria-hidden': 'true' }, h('span', {}, T.file), h('span', {}, T.colSize)), h('ul', { class: 'files' }, list.map(line))];
  fill($('result'),
    h('p', { id: 'done', tabindex: -1 }, T.done + (lang === 'zh' ? '。' : '.')),
    h('ul', { class: 'id facts' }, fact(T.what, r.official ? T.kindAll(r.released) : T.kindOwn(r.count, r.total)),
      // the project's own files do not hold the build id, and without a marker the camera shows none
      r.official ? fact(T.version, pack.source.version) : fact(T.idLabel, h('span', { class: 'mono' }, r.buildId), !pack.link?.marker && ` (${T.inBuildTxt})`),
      barred.matches && out.length > 0 && fact(T.leftOut, names(out, 4, T.moreLeft))),
    !r.official && h('p', { class: 'quiet' }, T.notTried),
    risky,
    h('div', { class: 'actions' },
      canWrite && h('button', { type: 'button', class: 'main', id: 'to-card', onclick: () => toCard() }, T.toCard),
      h('button', { type: 'button', class: canWrite ? '' : 'main', onclick: each }, T.toFiles(need.length)),
      h('button', { type: 'button', onclick: () => save(`${pack.id}-${r.buildId}.zip`, zip(r.files), 'application/zip') }, T.toZip)),
    card.slot,
    canWrite && h('p', { class: 'quiet' }, T.cardHint),
    !barred.matches && out.length > 0 && h('ul', { class: 'facts' }, fact(T.leftOut, names(out, 12))),
    table(need),
    h('p', {}, T.neededNote(need.length)),
    h('p', { class: 'quiet' }, T.phoneHint(need[0].name, need.length > 1)),
    install(!r.official),
    extra.length > 0 && [h('h3', {}, T.extra), h('p', {}, T.extraNote(canWrite)), table(extra)],
    h('details', {}, h('summary', {}, T.info(info.length)), h('p', {}, T.infoNote(canWrite)), h('ul', { class: 'files' }, info.map(line))));
}

const drawCard = c => c.busy ? c.steps?.rename(T.cardSteps) : fill(c.slot, c.say && h('div', { class: 'note', role: 'alert', tabindex: -1 }, c.say()));
async function onCard(dir, path) {
  const parts = path.split('/'), name = parts.pop();
  try { for (const x of parts) dir = await dir.getDirectoryHandle(x); await dir.getFileHandle(name); return true; } catch { return false; }
}

async function toCard(dir, anyway) {
  const c = card, r = c.of, box = (say, asks = false) => Object.assign(c, { say, asks });
  const button = (text, go) => h('button', { type: 'button', onclick: go }, text);
  if (c.busy) return;
  c.busy = true;
  for (const b of [$('to-card'), $('build')]) if (b) b.disabled = true;
  try {
    try { dir ??= await showDirectoryPicker({ id: 'card', mode: 'readwrite' }); } catch (e) {
      if (e.name === 'AbortError') return;   // the person closed the dialog
      throw e;
    }
    if (!anyway && !await looksLikeCard(dir)) {
      box(() => [h('p', {}, T.cardAsk(dir.name)), h('div', { class: 'actions' }, button(T.cardOther, () => toCard()), button(T.cardAnyway, () => toCard(dir, true)))], true);
      return;
    }
    if (!c.dir || !await dir.isSameEntry?.(c.dir)) Object.assign(c, { dir, job: newJob() });
    c.steps = stepList(T.cardSteps);
    fill(c.slot, h('div', { class: 'note' }, c.steps.el));
    const { backup, skipped } = await saveToCard(dir, r.files, c.steps.step, c.job);
    c.dir = null;   // done; another click starts a new job
    // files of the camera software that only another build has; sounds may be the person's own
    const made = new Set(r.files.map(f => f.name)), old = [], p = c.pack;
    for (const n of new Set([...Object.keys(p.official ?? {}), ...Object.keys(p.link?.images ?? {}), ...(p.card ?? []).filter(x => !x.info && !x.optional).map(x => x.name)])) {
      if (!made.has(n) && await onCard(dir, n)) old.push(n);
    }
    box(() => [h('p', {}, T.cardDone(dir.name)), backup && h('p', {}, T.cardBackup(backup)), skipped.length > 0 && h('p', {}, T.cardSkipped(skipped.join(', '))),
      old.length > 0 && h('p', {}, T.cardOld(old.join(', '), old.length))]);
  } catch (e) {
    box(() => [h('p', {}, e.code === 'compare' ? T.cardBad(e.message) : T.cardFail(e.message)), e.backup && h('p', {}, T.cardBackup(e.backup)),
      h('div', { class: 'actions' }, button(T.retry, () => toCard(dir, true)))]);
  } finally {
    c.busy = false; c.steps = null;
    drawResult();   // the language or the selection may have changed meanwhile
    paint();
    keepFocus(c.say ? c.slot.firstChild : $('to-card'));
  }
}
addEventListener('beforeunload', e => { if (card?.busy) e.preventDefault(); });

/* whole page */
function draw() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
  document.title = T.title;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = T[el.dataset.t];
  $('foot2').textContent = single ? T.foot2Single : T.foot2;
  $('lang').setAttribute('aria-checked', lang === 'zh');
  $('search').placeholder = T.search;
  $('jump').setAttribute('aria-label', T.jump);
  $('tabs').setAttribute('aria-label', T.views);
  document.querySelector('#view-camera figcaption').dataset.fig = T.fig;
  letter($('back'));
  $('copy').parentNode.hidden = single && !single.home;
  $('cameras').setAttribute('aria-label', T.step1);
  if (index) drawCameras();
  drawChosen();
  $('skip').hidden = !pack || pack.id !== entry?.id;
  if ($('skip').hidden) return place();
  // the other language has longer or shorter lines: what is at the top of the window stays there
  const top = [...rows].find(([, r]) => !r.el.hidden && r.el.getBoundingClientRect().bottom > 120), at = scrollY > 0 && top?.[1].el.getBoundingClientRect().top, side = $('plate').scrollTop;
  drawAbout(); drawFeatures(); paint();
  busy ? steps.rename(T.steps) : drawResult();
  if (card?.busy) drawCard(card);
  $('work').hidden = false;
  place();
  if (at && rows.has(top[0])) scrollBy({ top: rows.get(top[0]).el.getBoundingClientRect().top - at, behavior: 'instant' });
  $('plate').scrollTop = side;
  spy();
}

// marks the group in the bar that is on the screen, or the one just asked for (the last ones cannot reach the top)
function spy() {
  if ($('work').hidden) return;
  let now = null;
  for (const g of groups.values()) if (!g.el.hidden && (now === null || g.el.getBoundingClientRect().top < 160)) now = g;
  if (groups.has(asked) && !groups.get(asked).el.hidden) now = groups.get(asked);
  for (const g of groups.values()) g === now ? g.go.setAttribute('aria-current', 'true') : g.go.removeAttribute('aria-current');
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
  unfold(!found);
  drawCameras();
  $('elsewhere').open = !found && wide.matches;   // there is room for it on the first page
  if (found) await choose(found, want?.code);
  else if (want) lost(want.id);
}

$('lang').addEventListener('click', () => { lang = lang === 'zh' ? 'en' : 'zh'; T = TEXT[lang]; store.set('lang', lang); draw(); });
const toList = () => $('features').querySelector('.feature:not([hidden]) .name')?.focus();
$('skip').addEventListener('click', toList);
$('search').addEventListener('keydown', e => {
  if (e.isComposing || (e.key !== 'ArrowDown' && e.key !== 'Enter')) return;   // Enter also ends the typing of Chinese
  e.preventDefault();
  toList();
});
$('search').addEventListener('input', e => {
  query = flat(e.target.value).trim();
  paint();
  announce($('found').textContent);
  const top = $('list').getBoundingClientRect().top;
  if (top < 0 || top > innerHeight / 2) $('list').scrollIntoView();   // the hits are where one looks
  spy();
});
$('change').addEventListener('click', () => unfold($('choice').hidden));
const foldLeft = on => { $('left-list').hidden = !on; $('left-fold').setAttribute('aria-expanded', on); };
$('left-fold').addEventListener('click', () => foldLeft($('left-list').hidden));
foldLeft(barred.matches);
$('all').addEventListener('click', () => setMany(pack.features.map(f => f.id), true, true, () => $('all')));
$('none').addEventListener('click', () => setMany(pack.features.map(f => f.id), false, true, () => $('none')));
$('copy').addEventListener('click', copyLink);
$('build').addEventListener('click', run);
for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => look(b.dataset.view));
for (const m of [wide, barred]) m.addEventListener('change', () => { if (!$('work').hidden) { drawAbout(); if (!busy) drawResult(); } place(); });
addEventListener('scroll', spy, { passive: true });
for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) addEventListener(type, () => { asked = null; }, { passive: true });
// up and down in the list, as in other programs; Escape goes back from the text to the list
$('features').addEventListener('keydown', e => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], el = e.target.closest?.('.feature');
  if (!step || !el || e.altKey || e.ctrlKey || e.metaKey || !e.target.matches('.name, .switch')) return;
  const flips = e.target.matches('.switch'), list = [...rows.values()].filter(r => !r.el.hidden && !(flips && r.flip.disabled));
  const next = list[list.findIndex(r => r.el === el) + step];
  if (!next) return;
  e.preventDefault();
  if (flips) next.flip.focus();
  else { next.more.focus(); if (wide.matches) { next.fold(true); look('feature'); } }
});
$('view-feature').addEventListener('keydown', e => { if (e.key === 'Escape') rows.get([...open].at(-1))?.more.focus(); });
addEventListener('hashchange', () => { const want = fromLink(), x = index?.packs.find(e => e.id === want?.id); if (x) choose(x, want.code); else if (want && index) lost(want.id); });
draw();
start();
