// SPDX-License-Identifier: MIT
// Small helpers that both pages use (app.js and z7-host.js).
export const single = globalThis.NCB_SINGLE;   // the one-file version (tools/make_single.py): { read, worker, home }
export const store = {   // may be blocked, for example in a page opened from a file
  get(k) { try { return localStorage.getItem('ncb.' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('ncb.' + k, v); } catch { /* not remembered then */ } },
};
export const firstLang = () => store.get('lang') ?? (navigator.language?.toLowerCase().startsWith('zh') ? 'zh' : 'en');

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, ...kids);
}
export function fill(el, ...kids) {   // lists are opened up, null and false are left out
  el.replaceChildren(...kids.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}
export const link = (url, text, props = {}) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', ...props }, text);
// one line of a table with a name in the margin and the value beside it
export const factLine = (colon, name, ...value) => h('li', {}, h('span', { class: 'key' }, name, h('span', { class: 'colon' }, colon.trim())), h('span', { class: 'gap' }, ' '), h('span', { class: 'value' }, ...value));

export async function read(path, got) {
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
export const readJson = async path => JSON.parse(new TextDecoder().decode(await read(path)));
