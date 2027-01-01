// SPDX-License-Identifier: MIT
// The page that makes the camera host for the Nikon Z 7 from the person's own copy of Nikon's update file.
// The work is done in core/host.js, all wording is in text.js.
import { makeHost } from './core/host.js';
import { HOST, TEXT } from './text.js';
import { factLine, fill, firstLang, h, link, readJson, single, store } from './ui.js';

const $ = id => document.getElementById(id);
const REPORT = 'https://github.com/Mitsugoshi/nikon-z-custom-builder/issues';
const home = single ? single.home : './';   // the one-file version may not know where the other page is
const words = { en: { ...TEXT.en, ...HOST.en }, zh: { ...TEXT.zh, ...HOST.zh } };

let lang = firstLang(), T = words[lang];
let now = {};          // { step } while it works, then { made: { name, size, sha256, url } } or { failed: error, name }
let agreed = false;    // the person has read what a failed update can do
let recipe = null;

const neat = t => t.replace(/(\b[CZ]|\d) (?=\d|MB)/g, '$1\u00a0');   // keeps "Z 7", "C 3.80" and "33 MB" on one line

function draw() {
  document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : 'en';
  document.title = T.name;
  for (const el of document.querySelectorAll('[data-t]')) el.textContent = neat(T[el.dataset.t]);
  $('lang').setAttribute('aria-checked', lang === 'zh');
  fill($('for-list'), T.forList.map(([k, v]) => factLine(T.colon, k, neat(v))));
  fill($('put-list'), T.putList.map(t => h('li', {}, neat(t))));
  drawOut();
}

function drawOut() {
  const { step, made, failed } = now;
  $('pick').textContent = made || failed ? T.pickOther : T.pick;
  $('pick').classList.toggle('main', !made);   // then saving is the next thing to do
  fill($('out'), step && steps(step), failed && trouble(failed, now.name), made && result(made));
}

function steps(name) {
  const keys = Object.keys(T.work), at = keys.indexOf(name);
  return h('ol', { class: 'steps' }, keys.map((k, i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : '', 'aria-current': i === at && 'step' }, T.work[k])));
}

function result({ name, size, sha256, url }) {
  const save = h('button', { type: 'button', class: 'main', id: 'save', disabled: !agreed, onclick: () => h('a', { href: url, download: name }).click() }, T.saveHost(name));
  const tick = h('input', { type: 'checkbox', checked: agreed, onchange: e => { agreed = e.target.checked; save.disabled = !agreed; } });
  return [h('p', {}, h('strong', {}, T.made + (lang === 'zh' ? '。' : '.')), lang === 'zh' ? '' : ' ', neat(T.same)),
    h('ul', { class: 'facts' }, factLine(T.colon, T.fileName, name), factLine(T.colon, T.fileSize, T.bytes(size)), factLine(T.colon, 'SHA-256', h('span', { class: 'mono' }, sha256))),
    h('p', { class: 'quiet' }, T.sumNote),
    h('p', {}, T.before), h('label', { class: 'agree' }, tick, h('span', {}, neat(T.agree))),
    save, h('p', { class: 'quiet' }, T.phoneHint(name))];
}

function trouble({ code, detail, message }, file) {
  const t = T.trouble, name = file.length > 60 ? file.slice(0, 60) + '…' : file;
  if (['decode', 'program', 'result'].includes(code)) {
    return h('div', { class: 'box', role: 'alert' }, h('p', {}, t.made), h('p', { class: 'mono' }, ['z7-host', code, detail].filter(Boolean).join(' ')), h('p', {}, link(REPORT, t.report)));
  }
  const text = code === 'load' ? t.load : code === 'read' ? t.read(name)
    : code !== 'size' && code !== 'file' ? t.other(message)
    : detail !== 'other' ? t[detail](name)
    : code === 'file' ? t.file(name) : t.size(name, T.bytes(now.size), T.bytes(recipe.input.size));
  return h('div', { class: 'box', role: 'alert' }, h('p', {}, neat(text)));
}

// Shows the step and lets the browser draw it before the work goes on. The timer is for a page in the background, which draws nothing.
const step = name => new Promise(go => {
  now = { step: name };
  drawOut();
  requestAnimationFrame(() => setTimeout(go));
  setTimeout(go, 200);
});
const bad = code => e => { throw Object.assign(new Error(code), { code, detail: String(e?.message ?? e) }); };

let next;   // a file chosen while another one is at work: it comes right after
async function choose(file) {
  if (!file) return;
  if (now.step) { next = file; return; }
  if (now.made) URL.revokeObjectURL(now.made.url);   // 33 MB
  try {
    await step('read');
    recipe ??= await readJson('packs/z7-tylermcm/host.json').catch(bad('load'));
    // Of a file with another size only the two ends are read. That is enough to say what it is, and it may be very large.
    const part = file.size === recipe.input.size ? file : new Blob([file.slice(0, 4096), file.slice(-512)]);
    const { name, data, sha256 } = await makeHost(new Uint8Array(await part.arrayBuffer().catch(bad('read'))), recipe, step, file.name);
    now = { made: { name, sha256, size: data.length, url: URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' })) } };
  } catch (e) {
    now = { failed: e, name: file.name, size: file.size };
  }
  if (next) { file = next; next = null; return choose(file); }
  drawOut();
  $('live').textContent = now.made ? `${T.made}. ${T.same}` : '';   // an error is read out by itself
  $('out').scrollIntoView({ block: 'nearest' });
}

$('lang').addEventListener('click', () => { lang = lang === 'zh' ? 'en' : 'zh'; T = words[lang]; store.set('lang', lang); draw(); });
$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', e => { choose(e.target.files[0]); e.target.value = ''; });   // the same file can be chosen again
// A file may be dropped anywhere. Otherwise the browser would open it and leave the page when the box is missed.
const drag = e => { if (!e.dataTransfer?.types.includes('Files')) return false; e.preventDefault(); $('drop').classList.toggle('over', e.type !== 'drop'); return true; };
for (const type of ['dragenter', 'dragover']) addEventListener(type, drag);
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { if (drag(e)) choose(e.dataTransfer.files[0]); });

if (home) { $('home').href = home; $('features').href = home + '#z7-tylermcm='; }
draw();
