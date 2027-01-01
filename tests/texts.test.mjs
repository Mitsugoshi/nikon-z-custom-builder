// SPDX-License-Identifier: MIT
// The texts of the packs: complete, clean, pinned to one commit and really taken from the projects.
// SOURCES=<folder with the trees z7ii-upstream, z7ii-fork, z7 and z6ii> also compares them with the projects' own files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { HOST, TEXT } from '../text.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const json = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const sources = process.env.SOURCES;
const TREE = { 'z7-tylermcm': 'z7', 'z6ii-cinematic': 'z6ii' };   // folder in SOURCES when it is not the pack id
const LANGS = ['en', 'zh'], STATES = ['camera', 'partly', 'offline', 'unknown'];
const index = json('packs/index.json'), words = json('tools/translations.json');
const loose = !!process.env.ONE_LANGUAGE_OK;   // a new release may have texts that nobody has translated yet; its pull request lists them

// Own words in front of a quote, marked in the maps as "Label: =quote".
const maps = join(root, 'tools/feature_map');
const labels = readdirSync(maps).flatMap(f => [...strings(json(`tools/feature_map/${f}`))]).map(([, s]) => s.match(/^(.* )=\S/)?.[1].trim()).filter(Boolean);

// Every string with the way to it, for messages.
function* strings(x, at = '') {
  if (typeof x === 'string') yield [at, x];
  else if (x && typeof x === 'object') for (const k in x) yield* strings(x[k], `${at}/${k}`);
}
const clean = (x, where) => {
  for (const [at, s] of strings(x)) {
    assert.ok(s.trim() && s === s.trim(), `${where}${at}: empty or with spaces around it`);
    if (/^https:/.test(s)) continue;
    assert.doesNotMatch(s, /\*\*|`|\]\(|!\[|~~|<\/?(br|p|a|b|img|sub|div|kbd|details|summary)\b|^#+ |^> |^\|/i, `${where}${at}: Markdown left`);
    assert.doesNotMatch(s, /\p{Extended_Pictographic}|undefined|\bNone\b.*\bnull\b|�/u, `${where}${at}: unexpected characters`);
  }
};

test('text.js: both languages have the same entries', () => {
  const shape = (x, at) => x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => shape(v, `${at}/${k}`)) : [`${at} ${typeof x}`];
  for (const [name, all] of Object.entries({ TEXT, HOST })) {
    assert.deepEqual(Object.keys(all), LANGS);
    assert.deepEqual(shape(all.zh, name).sort(), shape(all.en, name).sort());
  }
  assert.deepEqual(Object.keys(HOST.en).filter(k => k in TEXT.en), [], 'z7-host.js uses both, so a name must not be in both');
  clean(HOST, 'HOST');
  // file names, versions and checksum names are the same in both languages
  const marks = x => [...new Set(JSON.stringify([...strings(x)].map(s => s[1])).match(/\b(?:[\w-]+\.(?:BIN|bin)|C \d\.\d\d|Z \d(?:II)?|SHA-256|33 MB)(?!\w)/g))].sort();
  assert.deepEqual(marks(HOST.zh), marks(HOST.en));
  assert.deepEqual(marks(HOST.zh.putList), marks(HOST.en.putList));
});

test('the published site has every file of the pages', () => {
  const copied = readFileSync(join(root, '.github/workflows/pages.yml'), 'utf8').match(/cp -r (.*) _site\/$/m)[1].split(' ');
  assert.deepEqual(readdirSync(root).filter(f => /\.(html|css|js)$/.test(f) && !/^nikon-z-custom-builder.*\.html$/.test(f)).filter(f => !copied.includes(f)), []);
  for (const f of copied) assert.ok(existsSync(join(root, f)), f);
});

test('translations.json', () => {
  clean(words, 'translations.json');
  for (const [en, zh] of Object.entries(words.zh)) {
    assert.match(zh, /\p{Script=Han}/u, en);
    // numbers, menu codes and file names are the same in both languages
    for (const x of en.match(/\b(?:[a-g]\d{1,2}|[\w-]+\.(?:BIN|TXT|BMP|JPG|NEF|CFG|IDX|DAT|LOG|MOV))\b|\d+(?:\.\d+)?/g) ?? []) assert.ok(zh.includes(x), `${en}: ${x} is missing in "${zh}"`);
  }
});

test('index.json', () => {
  assert.equal(index.format, 1);
  assert.ok(index.packs.length && new Set(index.packs.map(p => p.id)).size === index.packs.length);
  clean(index, 'index.json');
  for (const p of index.packs) {
    assert.equal(p.path, `packs/${p.id}/`);
    for (const k of LANGS) assert.ok(p.title[k] && p.note[k], p.id);
    const pack = existsSync(join(root, p.path, 'pack.json')) && json(p.path + 'pack.json');
    if (pack) assert.deepEqual([pack.id, pack.camera, pack.firmware], [p.id, p.camera, p.firmware]);
  }
  for (const x of index.elsewhere) {
    assert.equal(x.url, `https://github.com/${x.project}`);
    assert.match(x.firmware, /^C \d\.\d\d$/);
    assert.ok(x.camera.startsWith('Nikon ') && x.note.en && x.note.zh, x.project);
  }
});

for (const { id, path } of index.packs) {
  const texts = json(path + 'texts.json'), features = Object.entries(texts.features);
  const pack = existsSync(join(root, path, 'pack.json')) && json(path + 'pack.json');
  const [, repo, commit] = features.find(f => f[1].guide)[1].guide.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([0-9a-f]{40})\//);
  const tree = sources && join(sources, TREE[id] ?? id);

  test(`${id}: every feature has its texts`, () => {
    assert.equal(texts.format, 1);
    const groups = new Set(texts.groups.map(g => g.id));
    for (const g of texts.groups) assert.ok(g.name.en && g.name.zh, g.id);
    for (const [i, f] of features) {
      assert.ok(groups.has(f.group), `${i}: group ${f.group}`);
      assert.ok(f.name.en && f.summary.en, `${i}: no English name or summary`);
      assert.ok(f.summary.en.length <= 300, `${i}: long summary`);
      assert.ok(STATES.includes(f.state), `${i}: state ${f.state}`);
      if (f.state !== 'unknown') assert.ok(f.stateNote.en || f.stateNote.zh, `${i}: no reason for the state`);
      for (const k of LANGS) {
        assert.ok(Array.isArray(f.about[k]) && Array.isArray(f.warnings[k]), i);
        for (const a of f.about[k]) assert.ok(['p', 'li', 'h'].includes(a.k) && a.t, i);
        assert.notEqual(f.about[k].at(-1)?.k, 'h', `${i}: ends with a heading`);
      }
      clean(f, i);
      // both languages everywhere; what the project does not have in one of them is in tools/translations.json
      if (!loose) for (const k of ['name', 'summary', 'where', 'stateNote', 'about', 'warnings']) assert.equal(!!f[k]?.en?.length, !!f[k]?.zh?.length, `${i}: ${k} is there in one language only`);
      for (const x of f.images) assert.ok(loose ? x.alt : x.alt.en && x.alt.zh, `${i}: caption "${x.alt}" in one language only`);
      for (const [k, l] of (f.translated ?? []).map(t => t.split('.'))) {
        const [to, from] = [f[k][l], f[k][l === 'zh' ? 'en' : 'zh']].map(v => [v].flat().map(x => x.t ?? x));
        assert.deepEqual(to, from.map(t => words[l][t]), `${i}: ${k} is not the text in tools/translations.json`);
      }
    }
    if (pack) {
      for (const f of pack.features) assert.ok(texts.features[f.id], `${f.id}: in pack.json, but it has no texts`);
      for (const f of pack.features) if (f.default === false) assert.ok(texts.features[f.id].warnings.en.length, `${f.id}: no reason why it is off`);
      assert.equal(features.length, pack.features.length);
      for (const [part, x] of Object.entries(pack.parts ?? {})) {   // shared parts are no features, but they have a name and a text
        const t = texts.parts?.[part];
        for (const k of LANGS) assert.ok(t?.name[k] && t.text[k], `${part}: ${k}`);
        for (const f of Object.keys(x.for)) assert.ok(texts.features[f], `${part}: ${f}`);
      }
      assert.deepEqual(Object.keys(texts.parts ?? {}).sort(), Object.keys(pack.parts ?? {}).sort());
      clean(texts.parts ?? {}, 'parts');
      for (const x of [pack.hint, pack.host?.needs, pack.host?.text, ...pack.features.map(f => f.note)]) {
        if (x && typeof x === 'object') for (const k of LANGS) assert.ok(x[k]?.length, JSON.stringify(x));
      }
    }
  });

  test(`${id}: links are pinned to one commit`, () => {
    if (pack) assert.deepEqual([pack.source.url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)(?:\/tree\/[0-9a-f]{40})?$/)?.[1], pack.source.commit], [repo, commit]);
    for (const [i, f] of features) {
      for (const g of [f.guide, f.guideZh].filter(Boolean)) assert.ok(g.startsWith(`https://github.com/${repo}/blob/${commit}/`), `${i}: ${g}`);
      assert.ok(f.images.length <= 4 && new Set(f.images.map(x => x.url)).size === f.images.length, `${i}: pictures`);
      for (const x of f.images) {
        assert.ok(x.url.startsWith(`https://raw.githubusercontent.com/${repo}/${commit}/`), `${i}: ${x.url}`);
      }
    }
  });

  test(`${id}: size`, () => assert.ok(statSync(join(root, path, 'texts.json')).size < 300_000));

  test(`${id}: compared with the project's files`, { skip: !tree || !existsSync(tree) }, () => {
    const list = join(tree, 'extensions/build_modules.py');
    if (existsSync(list)) {
      const block = readFileSync(list, 'utf8').match(/^FEATURES\s*=\s*[{([]([\s\S]*?)^[})\]]/m)[1];
      const ids = [...block.matchAll(/^ {4}["'](z72_\w+)["']/gm)].map(m => m[1]);
      assert.ok(ids.length > 60, 'FEATURES not read');
      assert.deepEqual(ids.filter(i => !texts.features[i] && !texts.parts?.[i]), [], 'features of the project without texts');
    }
    const files = readdirSync(tree, { recursive: true }).filter(f => /\.md$/.test(f) && !/^(\.git|node_modules)\//.test(f));
    // Letters and digits only: marks, line breaks and spaces do not matter.
    const bare = s => s.replace(/!\[[^\]]*\]\([^)]*\)|<[a-z/][^<>]*>/gi, '').replace(/\]\([^)]*\)/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const all = files.map(f => bare(readFileSync(join(tree, f), 'utf8'))).join('\n');
    const inside = s => all.includes(bare(s));
    // Paragraphs can be without a few sentences of the original, rows of option tables are put together from their cells.
    const found = s => inside(s) || (s.match(/.+?(?:[.!?](?=\s)|[。！？]|$)/g) ?? [])
      .every(x => inside(x) || x.split(/[:：;；,/／]/).every(y => inside(y.trim().replace(/^(default|默认|OFF|ON|\d\.\dx) /, ''))));
    const quoted = [];
    for (const [i, f] of features) for (const k of LANGS) {
      const own = t => f.translated?.includes(`${t}.${k}`) || (t === 'summary' && k === 'zh' && f.zhBy);
      for (const t of ['summary', 'stateNote', 'warnings', 'about']) if (!own(t)) quoted.push(...[f[t][k]].flat().map(x => [i, x?.t ?? x]));
    }
    const have = quoted.filter(q => q[1]).map(([i, s]) => [i, labels.reduce((a, l) => a.replace(l, ''), s)]);
    assert.ok(have.length > 100 && !found('This sentence is not in any of the projects.'));
    assert.deepEqual(have.filter(([, s]) => !found(s)).map(q => q.join(': ')), [], 'texts that are not in the project');
    for (const [i, f] of features) {
      const local = url => decodeURIComponent(url.split(commit + '/')[1].split('#')[0]);
      for (const url of [f.guide, ...f.images.map(x => x.url)].filter(Boolean)) assert.ok(existsSync(join(tree, local(url))), `${i}: ${local(url)} is not in the tree`);
    }
  });
}
