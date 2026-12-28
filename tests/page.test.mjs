// SPDX-License-Identifier: MIT
// The whole page in a real browser, with the made-up packs from tests/fixtures. Needs Playwright with Chromium:
//   npm install --no-save playwright && npx playwright install chromium
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from '../core/build.js';
import { all, always, untick } from '../core/select.js';

const root = fileURLToPath(new URL('..', import.meta.url));
let playwright;
try { playwright = createRequire(import.meta.url)('playwright'); } catch { if (process.env.NEED_BROWSER) throw new Error('Playwright is missing'); }
const skip = playwright ? false : 'Playwright is not installed';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let server, base, browser, tmp, broken = new Set(), packs = 'tests/fixtures';

before(async () => {
  if (skip) return;
  tmp = mkdtempSync(join(tmpdir(), 'page-'));
  server = createServer((q, a) => {
    const path = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html';
    try {
      if (broken.has(path) || path.includes('..')) throw 0;
      const data = readFileSync(join(root, path.startsWith('packs/') ? packs : '', path));
      a.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(data);
    } catch { a.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await playwright.chromium.launch();
});
after(async () => { await browser?.close(); server?.close(); if (tmp) rmSync(tmp, { recursive: true }); });

// Opens a page and collects errors and requests to other hosts. "goto" may be a file: address.
async function visit(path, options = {}, prepare) {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: 'en-GB', acceptDownloads: true, reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  page.problems = []; page.outside = [];
  page.on('pageerror', e => page.problems.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.problems.push(m.text()); });
  await context.route(u => !u.href.startsWith(base) && /^http/.test(u.protocol), r => {
    page.outside.push(r.request().url());
    return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>' });
  });
  if (prepare) await page.addInitScript(prepare);
  await page.goto(/^file:/.test(path) ? path : base + path);
  return page;
}
const box = (page, name) => page.getByRole('checkbox', { name, exact: true });
const pick = async (page, name) => { await page.getByRole('radio', { name }).check(); await page.locator('#work').waitFor(); };
const text = (page, id) => page.locator(id).innerText();
async function done(page) { await page.locator('#done').waitFor({ timeout: 15000 }); return text(page, '.id .mono'); }
async function download(page, act) {
  const [d] = await Promise.all([page.waitForEvent('download'), act()]);
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
}
async function finish(page) {
  assert.deepEqual(page.problems, []);
  assert.doesNotMatch(await page.locator('body').innerText(), /\b(false|undefined|null|NaN)\b|\[object/);
  await page.context().close();
}

test('choose a camera, untick, build, save', { skip }, async () => {
  const page = await visit('');
  await pick(page, /Demo One/);
  assert.equal(await text(page, '#count'), '6 of 7 features');
  assert.equal(await box(page, 'Day').isChecked(), false);
  assert.match(await page.locator('.feature', { hasText: 'Day for the demo' }).innerText(), /Not ticked at the start\. It replaces Night\./);
  assert.ok(await box(page, 'Clock').isDisabled());
  assert.match(await page.locator('.feature', { hasText: 'Clock for the demo' }).innerText(), /Always included\. The other parts read the time/);
  assert.match(await text(page, '#result'), /own release files, unchanged/);

  await box(page, 'Grid').uncheck();
  assert.equal(await box(page, 'Zoom').isChecked(), false);
  assert.match(await text(page, '.note'), /Also unticked:\s*Zoom: needs Grid/);
  assert.equal(await text(page, '#count'), '4 of 7 features');
  assert.equal(new URL(page.url()).hash, '#demo-link=demo_grid.demo_zoom');
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await text(page, '#count'), '6 of 7 features');
  await box(page, 'Grid').uncheck();
  await box(page, 'Zoom').check();
  assert.match(await text(page, '.note'), /Also ticked:\s*Grid: needed by Zoom/);
  await box(page, 'Blue').uncheck();
  assert.match(await text(page, '.note'), /Red: belongs together with Blue/);
  await box(page, 'Day').check();
  assert.match(await text(page, '.note'), /Night: cannot be combined with Day/);
  assert.equal(await box(page, 'Night').isChecked(), false);

  await page.getByRole('button', { name: 'Build', exact: true }).click();
  const id = await done(page);
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.match(await text(page, '#result'), /Your own selection, 4 of 7 features/);
  assert.match(await text(page, '#result'), /assigned to a camera button/);
  assert.match(await text(page, '#result'), /take the battery out/);
  assert.equal(await page.getByRole('button', { name: 'Save to card' }).count(), 1, 'Chromium can write to folders');
  const main = await download(page, () => page.getByRole('button', { name: 'Save DEMOMAIN.BIN' }).click());
  assert.equal(main.name, 'DEMOMAIN.BIN');
  assert.ok(main.data.toString('latin1').startsWith('DEMO') && main.data.toString('latin1').includes(id));
  const got = [];
  page.on('download', d => got.push(d.suggestedFilename()));
  await page.getByRole('button', { name: 'Save 2 files' }).click();
  await page.waitForTimeout(1800);
  assert.deepEqual(got, ['DEMOMAIN.BIN', 'DEMO.WAV']);
  const z = await download(page, () => page.getByRole('button', { name: 'Save as ZIP' }).click());
  assert.equal(z.name, `demo-link-${id}.zip`);
  assert.ok(z.data.includes('CUSTOM-BUILDER-INFO/BUILD.TXT') && z.data.includes('CUSTOM-BUILDER-INFO/LICENCE.TXT') && z.data.includes(`${base}#demo-link=`));

  await box(page, 'Blue').check();
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await done(page);
  assert.match(await text(page, '#result'), /Extras, only if you want them[\s\S]*RED\.WAV\s+10 B, into the folder SOUNDS/);
  await box(page, 'Blue').uncheck();   // an old result must not stay next to a new selection
  assert.match(await text(page, '#result'), /selection has changed/);
  await page.reload();
  await page.locator('#work').waitFor();
  assert.equal(await box(page, 'Night').isChecked(), false);
  assert.deepEqual(page.outside, []);
  await finish(page);
});

test('groups, search, all and none', { skip }, async () => {
  const page = await visit('#demo-link');
  await page.locator('#work').waitFor();
  await page.getByRole('button', { name: 'Select none in Display' }).click();
  assert.equal(await text(page, '#count'), '4 of 7 features');
  await page.getByRole('button', { name: 'Select all in Display' }).click();
  assert.equal(await text(page, '#count'), '6 of 7 features');
  await page.locator('#none').click();
  assert.equal(await text(page, '#count'), '1 of 7 features');
  await page.locator('#all').click();
  assert.equal(await text(page, '#count'), '6 of 7 features');
  await page.getByRole('searchbox').fill('four BY four');
  assert.equal(await page.locator('.feature:visible').count(), 1);
  assert.equal(await page.locator('#none').isVisible(), false);
  await page.getByRole('searchbox').fill('nothing like this');
  assert.ok(await page.getByText('No feature matches').isVisible());
  await finish(page);
});

test('pictures are only loaded after "More", and vanish when they fail', { skip }, async () => {
  const page = await visit('#demo-link');
  await page.locator('#work').waitFor();
  await page.waitForTimeout(300);
  assert.deepEqual(page.outside, []);
  const more = page.getByRole('button', { name: 'More about Grid' });
  await more.press('Enter');
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  await page.locator('.more img').waitFor();
  assert.equal(page.outside.length, 1);
  assert.ok(page.outside[0].startsWith('https://raw.githubusercontent.com/'));
  assert.match(await text(page, '.more:visible'), /Lines are not in the picture[\s\S]*Three by three[\s\S]*Needed by: Zoom/);
  await page.locator('.more img').evaluate(i => i.dispatchEvent(new Event('error')));
  assert.equal(await page.locator('.more figure').count(), 0);
  await finish(page);
});

test('links: unknown ids, unknown camera, Chinese', { skip }, async () => {
  let page = await visit('#demo-link=demo_grid.demo_gone', { locale: 'zh-CN' });
  await page.locator('#work').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-Hans');
  const note = await text(page, '#msg-top');
  assert.ok(note.includes('demo_gone') && note.includes('已忽略') && note.includes('放大'));
  assert.equal(await box(page, '网格').isChecked(), false);
  await page.getByRole('button', { name: 'English' }).click();
  assert.match(await text(page, '#msg-top'), /ignored: demo_gone/);
  assert.equal(await box(page, 'Grid').isChecked(), false);
  await finish(page);
  page = await visit('#other-camera=a.b');
  await page.getByText('“other-camera”').waitFor();
  await finish(page);
});

test('missing files are reported, trying again works', { skip }, async () => {
  const page = await visit('#demo-ready=two_sound');
  await page.locator('#work').waitFor();
  broken.add('packs/demo-ready/variants/01.bin.gz');
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await page.getByText('could not be loaded').waitFor();
  broken.clear();
  await page.getByRole('button', { name: 'Try again' }).click();
  await done(page);
  const f = await download(page, () => page.getByRole('button', { name: 'Save DEMOAPP.BIN' }).click());
  assert.ok(f.data.toString().startsWith('ready made 01'));
  await finish(page);
});

test('works without a worker', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', {}, () => { delete globalThis.showDirectoryPicker; globalThis.Worker = class { constructor() { setTimeout(() => this.onerror({ preventDefault() {} })); } terminate() {} }; });
  await page.locator('#work').waitFor();
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  assert.match(await done(page), /^[0-9a-f]{8}$/);
  assert.equal(await page.getByRole('button', { name: 'Save to card' }).count(), 0);
  await finish(page);
});

test('save to card: backup, write, compare', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', {}, () => { globalThis.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await page.locator('#work').waitFor();
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await done(page);
  await page.getByRole('button', { name: 'Save to card' }).click();
  await page.getByText('has no DCIM folder').waitFor();
  await page.evaluate(async () => {
    const d = await navigator.storage.getDirectory();
    await d.getDirectoryHandle('DCIM', { create: true });
    const w = await (await d.getFileHandle('DEMOMAIN.BIN', { create: true })).createWritable();
    await w.write('old'); await w.close();
  });
  await page.getByRole('button', { name: 'Choose another folder' }).click();
  await page.getByText('all files are correct').waitFor();
  assert.ok(await page.locator('#to-card').isEnabled() && await page.locator('#build').isEnabled());
  await page.locator('#result summary').click();   // the licences can be reached without the ZIP
  assert.equal(await page.getByRole('button', { name: 'Save CUSTOM-BUILDER-INFO/LICENCE.TXT' }).isVisible(), true);
  const all = await page.evaluate(async () => {
    const out = {}, walk = async (d, at) => { for await (const [n, h] of d) h.kind === 'directory' ? await walk(h, at + n + '/') : out[at + n] = Array.from(new Uint8Array(await (await h.getFile()).arrayBuffer())); };
    await walk(await navigator.storage.getDirectory(), '');
    return out;
  });
  const names = Object.keys(all), old = names.find(n => /^CUSTOM-BUILDER-BACKUP-\d{4}-\d\d-\d\d-\d{6}\/DEMOMAIN\.BIN$/.test(n));
  assert.equal(Buffer.from(all[old]).toString(), 'old');
  for (const l of Buffer.from(all['CUSTOM-BUILDER-INFO/SHA256SUMS']).toString().trim().split('\n')) {
    const [sum, name] = l.split('  ');
    assert.equal(createHash('sha256').update(Buffer.from(all[name])).digest('hex'), sum);
  }
  await finish(page);
});

test('save to card: a change of language or selection meanwhile loses nothing', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', {}, () => {
    const real = () => navigator.storage.getDirectory(), slow = FileSystemFileHandle.prototype.createWritable;
    globalThis.showDirectoryPicker = real;
    globalThis.fail = true;
    FileSystemFileHandle.prototype.createWritable = async function () {
      await new Promise(ok => setTimeout(ok, 150));
      if (globalThis.fail && this.name === 'DEMO.WAV') { globalThis.fail = false; throw new Error('no space'); }
      return slow.call(this);
    };
  });
  await page.locator('#work').waitFor();
  await page.evaluate(async () => {
    const d = await navigator.storage.getDirectory();
    await d.getDirectoryHandle('DCIM', { create: true });
    await d.getFileHandle('DEMOMAIN.BIN', { create: true });
  });
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await done(page);
  await page.locator('#to-card').click();
  assert.ok(await page.locator('#to-card').isDisabled() && await page.locator('#build').isDisabled());
  await page.getByText(/no space.*The old files are in the folder CUSTOM-BUILDER-BACKUP/s).waitFor();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: '中文' }).click();
  await page.locator('#features input:enabled').first().click();
  await page.getByText('所有文件均正确').waitFor();
  assert.match(await text(page, '#result'), /选择已更改/);
  const left = await page.evaluate(async () => { const out = []; for await (const n of (await navigator.storage.getDirectory()).keys()) out.push(n); return out; });
  assert.equal(left.filter(n => n.startsWith('CUSTOM-BUILDER-BACKUP')).length, 1);
  await finish(page);
});

test('360 px: nothing sticks out, targets are large enough, text is large enough', { skip }, async () => {
  for (const [hash, locale] of [['#demo-link=demo_grid', 'en-GB'], ['#demo-link=demo_grid', 'zh-CN']]) {
    const page = await visit(hash, { locale });
    await page.locator('#work').waitFor();
    await page.locator('.foot button').first().click();
    await page.locator('#build').click();
    await done(page);
    const bad = await page.evaluate(() => {
      const out = [], seen = e => e.checkVisibility() && !e.closest('.sr');
      if (document.documentElement.scrollWidth > innerWidth) out.push('page is wider than the screen');
      for (const e of document.querySelectorAll('button, summary, .pick, .camera, input[type=search]')) {
        const r = e.getBoundingClientRect();
        if (seen(e) && (r.height < 43.9 || r.width < 43.9)) out.push(`${e.outerHTML.slice(0, 80)} ${r.width}x${r.height}`);
        if (seen(e) && (r.left < -0.5 || r.right > innerWidth + 0.5)) out.push(`sticks out: ${e.outerHTML.slice(0, 80)}`);
      }
      for (const e of document.querySelectorAll('body *')) if (seen(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14) out.push('small text: ' + e.textContent.slice(0, 40));
      return out;
    });
    assert.deepEqual(bad, []);
    await finish(page);
  }
});

test('one-file version works from a file, without network', { skip }, async () => {
  const out = join(tmp, 'one.html');
  execFileSync('python3', ['-B', join(root, 'tools/make_single.py'), '--data', join(root, 'tests/fixtures'), '-o', out]);
  for (const noWorker of [false, true]) {
    const page = await visit(pathToFileURL(out).href, { offline: true }, noWorker ? () => { globalThis.Worker = class { constructor() { throw new Error('no worker'); } }; } : undefined);
    await pick(page, /Demo One/);
    await page.getByRole('button', { name: 'More about Grid' }).click();
    assert.equal(await page.locator('.more img').count(), 0);
    assert.equal(await page.locator('.more a[href^="https://raw."]').count(), 1);
    await box(page, 'Grid').uncheck();
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    const id = await done(page);
    const main = await download(page, () => page.getByRole('button', { name: 'Save DEMOMAIN.BIN' }).click());
    assert.ok(main.data.toString('latin1').includes(id));
    await pick(page, /Demo Two/);
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await done(page);
    assert.deepEqual(page.outside, []);
    await finish(page);
  }
});

test('published packs: a selection built in the page is the same as in Node', { skip: skip || !existsSync(join(root, 'packs/index.json')) }, async () => {
  packs = '';
  try {
    for (const { id, path } of JSON.parse(readFileSync(join(root, 'packs/index.json'))).packs) {
      const pack = JSON.parse(readFileSync(join(root, path, 'pack.json'))), first = pack.features.find(f => !always(pack).has(f.id));
      const want = await build(pack, untick(pack, all(pack), first.id).picked, async p => new Uint8Array(readFileSync(join(root, path, p))));
      const page = await visit(`#${id}=${first.id}`);
      await page.locator('#work').waitFor();
      await page.evaluate(() => { let last = performance.now(); globalThis.gap = 0; setInterval(() => { const t = performance.now(); gap = Math.max(gap, t - last); last = t; }, 10); });
      await page.getByRole('button', { name: 'Build', exact: true }).click();
      assert.equal(await done(page), want.buildId);
      assert.ok(await page.evaluate(() => gap) < 1000, 'the page stays usable');
      for (const f of want.files.filter(f => /\.BIN$/.test(f.name))) {
        const got = await download(page, () => page.getByRole('button', { name: `Save ${f.name}` }).click());
        assert.equal(createHash('sha256').update(got.data).digest('hex'), f.sha256, `${id} ${f.name}`);
      }
      assert.deepEqual(page.outside, []);
      await finish(page);
    }
  } finally { packs = 'tests/fixtures'; }
});
