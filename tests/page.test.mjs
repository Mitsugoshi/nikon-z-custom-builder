// SPDX-License-Identifier: MIT
// The whole page in a real browser, with the made-up packs from tests/fixtures. Needs Playwright with Chromium:
//   npm install --no-save playwright && npx playwright install chromium
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from '../core/build.js';
import { all, always, untick } from '../core/select.js';
import { HOST } from '../text.js';
import { madeUp } from './made-up-z7.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
let playwright;
try { playwright = createRequire(import.meta.url)('playwright'); } catch { if (process.env.NEED_BROWSER) throw new Error('Playwright is missing'); }
const skip = playwright ? false : 'Playwright is not installed';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2' };
let server, base, browser, tmp, broken = new Set(), packs = 'tests/fixtures';
let instead = {}, slow = null;   // answers in place of files: {path: [type, body]}; a promise that packs wait for

before(async () => {
  if (skip) return;
  tmp = mkdtempSync(join(tmpdir(), 'page-'));
  server = createServer(async (q, a) => {
    const path = new URL(q.url, 'http://x').pathname.slice(1) || 'index.html';
    if (path.startsWith('packs/')) await slow;
    try {
      if (instead[path]) return a.writeHead(200, { 'content-type': instead[path][0] }).end(instead[path][1]);
      if (broken.has(path) || path.includes('..')) throw 0;
      const data = readFileSync(join(root, path.startsWith('packs/') ? packs : '', path));
      a.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(data);
    } catch { a.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await playwright.chromium.launch();
});
beforeEach(() => { broken.clear(); instead = {}; slow = null; packs = 'tests/fixtures'; });   // one test that fails must not spoil the next ones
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
const flip = (page, name) => page.locator('#features > .group > ul > .feature > .switch').and(page.getByRole('switch', { name, exact: true }));   // the one in the list
const more = (page, name) => page.getByRole('button', { name: `More about ${name}` });
const pick = async (page, name) => {
  if (await page.locator('#choice').isHidden()) await page.locator('#change').click();
  await page.getByRole('radio', { name }).click();
  await opened(page);
};
const opened = page => page.locator('.feature').first().waitFor();
const text = (page, id) => page.locator(id).innerText();
async function done(page) { await page.locator('#done').waitFor({ timeout: 15000 }); return (await page.locator('.id .mono').allInnerTexts())[0]; }   // the project's own files have no build id
async function download(page, act) {
  const [d] = await Promise.all([page.waitForEvent('download'), act()]);
  return { name: d.suggestedFilename(), data: readFileSync(await d.path()) };
}
const focused = (page, id) => page.locator(id).first().evaluate(e => e === document.activeElement);
const chinese = page => page.getByRole('switch', { name: '中文 (Chinese)', exact: true });
const pc = { viewport: { width: 1440, height: 900 } };
// Runs with the packs of the site in place of the made-up ones.
const site = { skip: skip || !existsSync(join(root, 'packs/index.json')) };
async function onSite(go) { packs = ''; try { await go(); } finally { packs = 'tests/fixtures'; } }
async function finish(page) {
  assert.deepEqual(page.problems, []);
  assert.doesNotMatch(await page.locator('body').innerText(), /\b(false|undefined|null|NaN)\b|\[object/);
  await page.context().close();
}

test('choose a camera, switch off, build, save', { skip }, async () => {
  const page = await visit('');
  await pick(page, /Demo One/);
  assert.equal(await text(page, '#count'), '6 of 7 features');
  assert.equal(await flip(page, 'Day').isChecked(), false);
  assert.match(await page.locator('.feature', { hasText: 'Day for the demo' }).innerText(), /Off at the start\. It replaces Night\./);
  assert.ok(await flip(page, 'Clock').isDisabled());
  assert.match(await page.locator('.feature', { hasText: 'Clock for the demo' }).innerText(), /Always included\. The other parts read the time/);
  assert.match(await text(page, '#hint'), /Everything except Day is on at the start/);
  assert.match(await text(page, '#result'), /own release files, unchanged/);

  await flip(page, 'Grid').uncheck();
  assert.equal(await flip(page, 'Zoom').isChecked(), false);
  assert.match(await text(page, '.note'), /Also switched off:\s*Zoom: needs Grid/);
  assert.equal(await text(page, '#count'), '4 of 7 features');
  assert.equal(new URL(page.url()).hash, '#demo-link=demo_grid.demo_zoom');
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await text(page, '#count'), '6 of 7 features');
  await flip(page, 'Grid').uncheck();
  await flip(page, 'Zoom').check();
  assert.match(await text(page, '.note'), /Also switched on:\s*Grid: needed by Zoom/);
  await flip(page, 'Blue').uncheck();
  assert.match(await text(page, '.note'), /Red: belongs together with Blue/);
  await flip(page, 'Day').check();
  assert.match(await text(page, '.note'), /Night: cannot be combined with Day/);
  assert.equal(await flip(page, 'Night').isChecked(), false);

  await page.getByRole('button', { name: 'Build', exact: true }).click();
  const id = await done(page);
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.match(await text(page, '#result'), /Your own selection, 4 of 7 features/);
  assert.match(await text(page, '#result'), /Left out:? *\s*Red, Blue, Night/);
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

  await flip(page, 'Blue').check();
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await done(page);
  assert.match(await text(page, '#result'), /Extras, only if you want them[\s\S]*RED\.WAV\s+10 B, into the folder SOUNDS/);
  await flip(page, 'Blue').uncheck();   // an old result must not stay next to a new selection
  assert.match(await text(page, '#result'), /selection has changed/);
  await page.reload();
  await opened(page);
  assert.equal(await flip(page, 'Night').isChecked(), false);
  assert.deepEqual(page.outside, []);
  await finish(page);
});

test('groups, search, all and none', { skip }, async () => {
  const page = await visit('#demo-link');
  await opened(page);
  await page.getByRole('button', { name: 'All off: Display' }).click();
  assert.equal(await text(page, '#count'), '4 of 7 features');
  await page.getByRole('button', { name: 'All on: Display' }).click();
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
  await opened(page);
  await page.waitForTimeout(300);
  assert.deepEqual(page.outside, []);
  await more(page, 'Grid').press('Enter');
  assert.equal(await more(page, 'Grid').getAttribute('aria-expanded'), 'true');
  await page.locator('.more img').waitFor();
  assert.equal(page.outside.length, 1);
  assert.ok(page.outside[0].startsWith('https://raw.githubusercontent.com/'));
  assert.match(await text(page, '.more:visible'), /Lines are not in the picture[\s\S]*Three by three[\s\S]*Needed by: Zoom/);
  await page.locator('.more img').evaluate(i => i.dispatchEvent(new Event('error')));
  assert.equal(await page.locator('.more figure').count(), 0);
  await finish(page);
});

test('ON and OFF by mouse and keyboard, in the list and beside the title', { skip }, async () => {
  const page = await visit('#demo-link', { viewport: { width: 1440, height: 900 } });
  await opened(page);
  assert.equal(await page.locator('input[type=checkbox]').count(), 0);
  const grid = flip(page, 'Grid'), zoom = flip(page, 'Zoom'), clock = flip(page, 'Clock');
  assert.deepEqual([await grid.innerText(), await flip(page, 'Day').innerText()], ['ON', 'OFF']);
  assert.match(await clock.innerText(), /^ON\s+always in$/);
  assert.ok(await clock.isDisabled() && await clock.isChecked());
  const fill = l => l.locator('span:visible').evaluate(e => getComputedStyle(e).backgroundColor), none = 'rgba(0, 0, 0, 0)';
  assert.ok(await fill(clock) === none && await fill(grid) !== none, 'does not look as if it could be pressed');
  assert.notEqual(await fill(grid), await fill(flip(page, 'Day')));
  const widths = await page.locator('.feature > .switch').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return `${r.left} ${r.width}`; }));
  assert.equal(new Set(widths).size, 1, 'one column');

  await zoom.click();
  assert.equal(await zoom.innerText(), 'OFF');
  assert.equal(await page.locator('#view-feature').isVisible(), false, 'the switch does not open the feature');
  await zoom.press('Space');
  assert.equal(await zoom.getAttribute('aria-checked'), 'true');
  await zoom.press('Enter');
  assert.equal(await zoom.getAttribute('aria-checked'), 'false');
  await zoom.press('ArrowUp');
  assert.ok(await grid.evaluate(e => e === document.activeElement));
  await grid.press('ArrowDown'); await page.keyboard.press('ArrowDown');   // over Clock, which cannot be switched
  assert.ok(await flip(page, 'Red').evaluate(e => e === document.activeElement));

  // equal boxes, each on the line of its name, and the whole cell can be pressed
  const boxes = await page.locator('.feature').evaluateAll(l => l.map(e => {
    const s = [...e.querySelectorAll('.switch > span')].find(x => x.offsetWidth).getBoundingClientRect(), n = e.querySelector('.name span').getBoundingClientRect(), cell = e.querySelector('.switch').getBoundingClientRect(), row = e.getBoundingClientRect();
    return [Math.round(s.width), Math.round(s.height), Math.abs((s.top + s.bottom) / 2 - (n.top + 10)) <= 1, cell.height >= row.height - 1];
  }));
  assert.deepEqual([...new Set(boxes.map(String))], [String([72, 30, true, true])]);

  await more(page, 'Zoom').click();   // the name opens and changes nothing
  const big = page.locator('#view-feature .switch');
  assert.equal(await big.getAttribute('aria-checked'), 'false');
  assert.equal(await big.getAttribute('aria-label'), 'Zoom');
  assert.equal(await big.innerText(), 'ON\nOFF');
  const blue = await page.locator('#build').evaluate(e => getComputedStyle(e).backgroundColor), halves = () => big.locator('span').evaluateAll(l => l.map(e => getComputedStyle(e).backgroundColor));
  assert.ok(!(await halves()).includes(blue), 'only ON is light');
  await big.click();
  assert.deepEqual([await big.getAttribute('aria-checked'), await zoom.innerText(), await text(page, '#count')], ['true', 'ON', '6 of 7 features']);
  assert.equal((await halves())[0], blue);
  await big.press('Enter'); await big.press('Space'); await big.press('Enter');
  assert.deepEqual([await big.getAttribute('aria-checked'), await zoom.innerText(), await text(page, '#count')], ['false', 'OFF', '5 of 7 features']);
  await grid.click();
  await more(page, 'Zoom').press('ArrowDown');
  assert.equal(await text(page, '#view-feature h3'), 'Clock', 'the arrow keys open the next feature');
  assert.ok(await page.locator('#view-feature .switch').isDisabled());
  await page.keyboard.press('Enter');
  assert.ok(await page.locator('#view-feature h3').evaluate(e => e === document.activeElement));
  await page.keyboard.press('Escape');
  assert.ok(await more(page, 'Clock').evaluate(e => e === document.activeElement));
  await finish(page);
});

test('PC: the bar at the left with counts, jumps and what is left out; the search over the list', { skip }, async () => {
  const page = await visit('#demo-link', { viewport: { width: 1440, height: 420 } });
  await opened(page);
  const bar = page.locator('#side'), go = n => page.locator('#jump button', { hasText: n }), where = l => l.evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom].map(Math.round); });
  const count = async n => (await go(n).innerText()).replace(/\s+/g, ' ');
  assert.deepEqual([await count('Display'), await count('Colours')], ['Display 3', 'Colours 3 of 4']);
  assert.match(await text(page, '#left'), /^Left out\s+1\s+Day\s*$/);
  await flip(page, 'Grid').click();
  assert.deepEqual([await count('Display'), await text(page, '#left .n')], ['Display 1 of 3', '3']);
  assert.deepEqual(await page.locator('#left li').allInnerTexts(), ['Grid', 'Zoom', 'Day']);

  const sticks = async () => {
    const [left, , top, bottom] = await where(bar), find = await where(page.locator('#search')), list = await where(page.locator('#features')), note = await where(page.locator('#unofficial'));
    assert.ok(left === 0 && top <= 52 && bottom >= 420 - 60, `the bar stays: ${top} ${bottom}`);
    assert.ok(find[2] >= 0 && find[3] <= 52 && find[0] === list[0] && find[1] === list[1], `the search is over the list: ${find} ${list}`);
    assert.ok(note[2] >= 0 && note[3] <= 420, 'the notice is in sight');
  };
  await sticks();
  await go('Colours').click();
  assert.equal(await go('Colours').getAttribute('aria-current'), 'true');
  assert.equal(await page.locator('#jump [aria-current]').count(), 1);
  const head = await where(page.getByRole('heading', { name: /^Colours/ }));
  assert.ok(head[2] > 52 && head[3] < 360, `the group is in sight: ${head}`);
  await sticks();
  await page.mouse.move(600, 250); await page.mouse.wheel(0, -5000);
  await page.waitForFunction(() => document.querySelector('#jump button').hasAttribute('aria-current'));

  await page.locator('#left li button', { hasText: 'Day' }).click();
  assert.equal(await text(page, '#view-feature h3'), 'Day');
  assert.ok(await more(page, 'Day').evaluate(e => e === document.activeElement));
  const day = await where(more(page, 'Day'));
  assert.ok(day[2] > 85 && day[3] < 360, `the feature is in sight: ${day}`);
  await page.locator('#search').fill('grid');
  assert.deepEqual([await go('Colours').isDisabled(), await page.locator('#all').isVisible()], [true, false]);
  await page.locator('#left li button', { hasText: 'Day' }).click();   // also when the search hides it
  assert.equal(await page.locator('#search').inputValue(), '');
  assert.ok(await more(page, 'Day').isVisible());
  await page.locator('#all').click();
  await flip(page, 'Day').click();
  assert.deepEqual(await page.locator('#left li').allInnerTexts(), ['Night']);

  await page.locator('#copy').click();
  await page.locator('#copy-note', { hasText: /Link copied|#demo-link=demo_night\.\+demo_day/ }).waitFor();
  await finish(page);
});

test('the table of cameras is folded once one is chosen', { skip }, async () => {
  const page = await visit('', { viewport: { width: 1440, height: 900 } });
  assert.equal(await text(page, '#model'), 'Choose your camera');
  assert.deepEqual([await page.locator('#side').isVisible(), await page.locator('#search').isVisible(), await page.locator('#unofficial').isVisible()], [false, false, true]);
  await page.getByText('Demo One').click();
  await opened(page);
  assert.equal(await page.locator('#choice').isVisible(), false);
  const change = page.getByRole('button', { name: 'Change camera' });
  assert.equal(await change.getAttribute('aria-expanded'), 'false');
  await change.press('Enter');
  await page.locator('#cameras input:checked').press('ArrowDown');   // the arrow keys pass over cameras, so it stays open
  await page.waitForFunction(() => /Two/.test(document.querySelector('#model').textContent));
  await opened(page);
  assert.ok(await page.locator('#choice').isVisible());
  await change.press('Enter');
  assert.equal(await page.locator('#choice').isVisible(), false);
  await finish(page);
});

for (const width of [768, 360]) test(`${width} px: the search stays at the top, the bar is a block above the list`, { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', { viewport: { width, height: 740 } });
  await opened(page);
  const top = l => l.evaluate(e => e.getBoundingClientRect().top);
  for (const id of ['#all', '#none', '#jump button', '#copy', '#left-fold']) assert.ok(await page.locator(id).first().isVisible(), id);
  assert.ok(await top(page.locator('#side')) < await top(page.locator('#list')));
  await page.locator('#jump button', { hasText: 'Colours' }).click();
  assert.ok(await top(page.locator('#search')) < 20);
  const head = await top(page.getByRole('heading', { name: /^Colours/ }));
  assert.ok(head > 60 && head < 400, `the group is below the search: ${head}`);
  await page.locator('#left-fold').click();
  await page.locator('#left li button', { hasText: 'Zoom' }).click();
  assert.equal(await more(page, 'Zoom').getAttribute('aria-expanded'), 'true');
  const zoom = await top(more(page, 'Zoom'));
  assert.ok(zoom > 60 && zoom < 600, `the feature is in sight: ${zoom}`);
  await page.locator('#search').fill('red');
  assert.equal(await page.locator('.feature:visible').count(), 1);
  const hit = await top(more(page, 'Red'));
  assert.ok(hit > 60 && hit < 600, `the hit is in sight: ${hit}`);
  await finish(page);
});

test('links: unknown ids, unknown camera, Chinese', { skip }, async () => {
  let page = await visit('#demo-link=demo_grid.demo_gone', { locale: 'zh-CN' });
  await opened(page);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-Hans');
  const note = await text(page, '#msg-top');
  assert.ok(note.includes('demo_gone') && note.includes('已忽略') && note.includes('放大'));
  assert.equal(await flip(page, '网格').isChecked(), false);
  await chinese(page).click();
  assert.match(await text(page, '#msg-top'), /ignored: demo_gone/);
  assert.equal(await flip(page, 'Grid').isChecked(), false);
  await finish(page);
  page = await visit('#other-camera=a.b');
  await page.getByText('“other-camera”').waitFor();
  const at = id => page.locator(id).evaluate(e => e.getBoundingClientRect().top);
  assert.ok(await at('#model') < await at('#cover-note') && await at('#cover-note') < await at('#cameras'), 'above the cameras');
  await page.waitForFunction(() => /does not have/.test(document.querySelector('#live').textContent));
  await pick(page, /Demo One/);
  assert.equal(await text(page, '#cover-note'), '');
  await page.evaluate(() => { location.hash = '#gone-camera=demo_grid'; });   // the same link in a page that is already open
  await page.getByText('“gone-camera”').waitFor();
  assert.ok(await page.locator('#cameras').isVisible());
  assert.equal(new URL(page.url()).hash, '#demo-link=', 'the address names the camera that is shown');
  await finish(page);
});

test('the language button: one switch, nothing is lost', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', pc), lang = chinese(page);
  await opened(page);
  assert.equal(await page.locator('.bar button').count(), 1);
  assert.deepEqual([await lang.innerText(), await lang.getAttribute('aria-checked')], ['EN\n中文', 'false']);
  await more(page, 'Red').click();
  await page.locator('#build').click();
  const id = await done(page);
  await page.locator('#search').fill('re');
  const count = await page.locator('.feature:visible').count();
  for (const press of [() => lang.locator('span').first().click(), () => lang.press('Space'), () => lang.press('Enter')]) {   // also a press on the word that is true
    const was = await lang.getAttribute('aria-checked');
    await press();
    const now = await lang.getAttribute('aria-checked');
    assert.notEqual(now, was);
    assert.equal(await page.evaluate(() => document.documentElement.lang), now === 'true' ? 'zh-Hans' : 'en');
  }
  assert.equal(await lang.getAttribute('aria-checked'), 'true');
  assert.equal(await text(page, '.id .mono'), id);
  assert.deepEqual([await page.locator('#search').inputValue(), new URL(page.url()).hash], ['re', '#demo-link=demo_grid.demo_zoom']);
  assert.ok(await page.locator('.feature:visible').count() === count && count > 0);
  await page.locator('[data-view=feature]').click();
  assert.equal(await text(page, '#view-feature h3'), '红色');
  const thumb = () => page.locator('#lang').evaluate(e => { const s = getComputedStyle(e, '::after'); return [s.backgroundColor, new DOMMatrix(s.transform).e > 20, s.transitionDuration]; });
  assert.deepEqual(await thumb(), [await page.locator('#view-feature .switch span').first().evaluate(e => getComputedStyle(e).backgroundColor), true, '0s'], 'the blue of ON, at the right, no movement when that is not wanted');
  await finish(page);
});

test('a camera that does not load: its name stands there, trying again works', { skip }, async () => {
  const page = await visit('#demo-link', pc);
  await opened(page);
  let go;
  slow = new Promise(r => { go = r; });
  await page.locator('#change').click();
  await page.locator('#cameras').getByText('Demo Two').click();
  await page.getByText('Loading').waitFor();
  assert.deepEqual([await text(page, '#model'), await page.locator('#change').isVisible()], ['Demo\u00a0Two', true]);
  broken.add('packs/demo-ready/texts.json');   // without the texts there are no warnings, so there is no list either
  go(); slow = null;
  await page.getByText('could not be loaded').waitFor();
  assert.deepEqual([await text(page, '#model'), await page.locator('#cameras').isVisible(), await page.locator('.feature:visible').count()], ['Demo\u00a0Two', true, 0]);
  assert.ok(await page.locator('#cameras input').nth(1).isChecked());
  broken.clear();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('#features', { hasText: 'two_sound' }).waitFor();
  assert.equal(await page.getByText('could not be loaded').count(), 0);
  await finish(page);
});

test('search: hits are counted, every group stays in the bar, the keys lead to the list', { skip }, async () => {
  const page = await visit('#demo-link', pc), find = page.locator('#search');
  await opened(page);
  const bar = () => page.locator('#jump button').evaluateAll(l => l.map(e => [e.querySelector('.n').textContent, e.disabled, e.getBoundingClientRect().top]));
  const before = await bar(), copy = await page.locator('#copy').evaluate(e => e.getBoundingClientRect().top);
  await find.fill('lines');   // only in the text of Grid
  const after = await bar();
  assert.deepEqual(after.map(x => x.slice(0, 2)), [['1', false], ['0', true]]);
  assert.deepEqual(after.map(x => x[2]), before.map(x => x[2]));
  assert.equal(await page.locator('#copy').evaluate(e => e.getBoundingClientRect().top), copy);
  assert.deepEqual([await text(page, '#found'), await text(page, '.group:visible h3 .n')], ['1 feature found', '1 found']);
  assert.match(await page.locator('.feature:visible .info').innerText(), /\(found in the text\)$/);
  await page.waitForFunction(() => document.querySelector('#live').textContent === '1 feature found');
  await find.fill('网格');
  assert.match(await page.locator('.feature:visible .info').innerText(), /\(found in the Chinese text\)$/);
  for (const words of ['grid menu', 'MENU\u00a0 GRID', 'camera gri']) {
    await find.fill(words);
    assert.equal(await page.locator('.feature:visible').count(), 1, words);
    assert.ok(await more(page, 'Grid').isVisible());
  }
  assert.equal(await page.locator('.hit:visible').count(), 0, 'the words are in the row');
  await find.fill('demo');
  for (const key of ['ArrowDown', 'Enter']) {
    await find.press(key);
    assert.ok(await more(page, 'Grid').evaluate(e => e === document.activeElement), key);
  }
  await find.fill('');
  assert.equal(await page.locator('#found').isVisible(), false);
  await page.reload();
  await opened(page);
  await page.keyboard.press('Tab');
  assert.ok(await focused(page, '#skip'));
  await page.keyboard.press('Enter');
  assert.ok(await more(page, 'Grid').evaluate(e => e === document.activeElement));
  await finish(page);
});

test('All on never switches anything off; every change can be undone and is announced', { skip }, async () => {
  const page = await visit('#demo-link', pc);
  await opened(page);
  const says = t => page.waitForFunction(t => document.querySelector('#live').textContent.includes(t), t);
  const undo = page.getByRole('button', { name: 'Undo' });
  await flip(page, 'Day').click();   // takes Night out
  await page.locator('#all').click();
  assert.deepEqual([await flip(page, 'Day').isChecked(), await flip(page, 'Night').isChecked()], [true, false]);
  assert.match(await text(page, '#said .note'), /^Everything is on except Night\. Use the ON\/OFF/);
  assert.equal(await undo.count(), 0, 'nothing has changed');
  await page.locator('#none').click();
  assert.match(await text(page, '#said .note'), /^Everything is off except what is always in\./);
  await says('1 of 7 features');
  await undo.press('Enter');
  assert.deepEqual([await flip(page, 'Day').isChecked(), await text(page, '#count')], [true, '6 of 7 features']);
  assert.ok(await focused(page, '#none'), 'the focus is back');
  await says('6 of 7 features');

  await page.getByRole('button', { name: 'All off: Colours' }).click();
  assert.match(await text(page, '#said .note'), /^This group is off\.\s+Undo\s+Close$/);
  await undo.press('Enter');
  assert.ok(await page.getByRole('button', { name: 'All off: Colours' }).evaluate(e => e === document.activeElement));
  await page.getByRole('button', { name: 'All off: Display' }).click();
  await page.getByRole('button', { name: 'All on: Display' }).click();
  assert.match(await text(page, '#said .note'), /^This group is on\.\s+Undo\s+Close$/);
  await flip(page, 'Grid').click();
  await says('Zoom: needs Grid');
  await undo.press('Enter');
  assert.ok(await flip(page, 'Grid').evaluate(e => e === document.activeElement));
  await says('6 of 7 features');
  await flip(page, 'Zoom').click();   // no message, but it is still announced
  await says('5 of 7 features');
  await finish(page);
});

test('missing files are reported, trying again works', { skip }, async () => {
  const page = await visit('#demo-ready=two_sound');
  await opened(page);
  broken.add('packs/demo-ready/variants/01.bin.gz');
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await page.getByText('could not be loaded').waitFor();
  assert.ok(await focused(page, '#result button'), 'the focus is on "Try again"');
  await chinese(page).click();
  await page.getByText('无法载入').waitFor();
  await chinese(page).click();
  broken.clear();
  instead['packs/demo-ready/variants/01.bin.gz'] = ['text/html', '<html>please log in</html>'];   // a proxy or the network of a hotel
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('could not be loaded').waitFor();
  instead = {};
  await page.getByRole('button', { name: 'Try again' }).click();
  await done(page);
  const f = await download(page, () => page.getByRole('button', { name: 'Save DEMOAPP.BIN' }).click());
  assert.ok(f.data.toString().startsWith('ready made 01'));
  await finish(page);
});

test('works without a worker', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', {}, () => { delete globalThis.showDirectoryPicker; globalThis.Worker = class { constructor() { setTimeout(() => this.onerror({ preventDefault() {} })); } terminate() {} }; });
  await opened(page);
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  assert.match(await done(page), /^[0-9a-f]{8}$/);
  assert.equal(await page.getByRole('button', { name: 'Save to card' }).count(), 0);
  await page.locator('#result summary').click();
  assert.doesNotMatch(await text(page, '#result'), /Save to card/);
  await finish(page);
});

test('the view of the files: what is said fits the selection', { skip }, async () => {
  let go;
  const page = await visit('#demo-link=+demo_day', pc), build = page.locator('#build');
  await opened(page);
  assert.match(await text(page, '#size'), /^together about 9 KB$/);
  assert.match(await page.locator('#result').textContent(), /Day: It replaces Night\./, 'why it was off, before the build');
  slow = new Promise(r => { go = r; });
  await build.click();
  assert.deepEqual([await build.innerText(), await build.isDisabled()], ['Building …', true]);
  await chinese(page).click();
  assert.match(await build.innerText() + await text(page, '.steps'), /正在生成……[^]*载入部件/);
  await chinese(page).click();
  go(); slow = null;
  await done(page);
  assert.match(await text(page, '#size'), /^files \d/);
  assert.match(await text(page, '#result'), /probably not been on a camera yet\.\s+Day: It replaces Night\.\s+Save to card/);
  const id = await text(page, '.id .mono');
  await flip(page, 'Red').click();
  assert.match(await text(page, '#result'), /selection has changed/);
  await flip(page, 'Red').click();   // the same selection again, so the files are there again
  assert.equal(await text(page, '.id .mono'), id);
  assert.equal(await build.innerText(), 'Build again');

  await page.locator('#none').click();
  await page.locator('[data-view=files]').click();
  await build.click();
  await done(page);
  assert.match(await text(page, '.id'), /Left out:? *\s*Grid, Zoom, Red, Blue and 2 more, listed at the left/);
  await flip(page, 'Day').click();
  await page.locator('#all').click();
  await flip(page, 'Night').click();   // everything on: the files of the release, which hold no build id
  await build.click();
  await page.locator('#done').waitFor();
  assert.match(await text(page, '.id'), /release files, unchanged\s+Version:? *\s*v1\.0\s+Left out:? *\s*Day$/);
  await page.locator('#change').click();
  await page.locator('#cameras').getByText('Demo Two').click();
  await page.locator('#features', { hasText: 'two_sound' }).waitFor();
  assert.equal(await text(page, '#size'), 'files 700 B', 'known before the build');
  await flip(page, 'two_sound').click();
  await build.click();
  await done(page);
  assert.match(await text(page, '#result'), /in BUILD\.TXT[^]*A name like/);
  assert.doesNotMatch(await text(page, '#result'), /several downloads/);
  await finish(page);
});

test('save to card: backup, write, compare', { skip }, async () => {
  const page = await visit('#demo-link=demo_grid', {}, () => { globalThis.showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await opened(page);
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
  assert.ok(await focused(page, '#card-slot .note'), 'the focus is on the question');
  await chinese(page).click();
  await page.getByRole('button', { name: '选择其他文件夹' }).waitFor();
  await flip(page, '网格').click();   // the question belongs to files that are not shown any more
  assert.equal(await page.locator('#card-slot').isVisible(), false);
  await page.getByRole('button', { name: '撤销' }).or(flip(page, '放大')).first().click();
  await page.evaluate(() => { location.hash = '#demo-link=demo_grid'; });
  await page.locator('#result', { hasText: '存储卡文件会显示在这里' }).waitFor();
  await chinese(page).click();
  await page.getByRole('button', { name: 'Build', exact: true }).click();
  await done(page);
  await page.getByRole('button', { name: 'Save to card' }).click();
  await page.getByText('all files are correct').waitFor();
  assert.ok(await focused(page, '#card-slot .note'));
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
  await opened(page);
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
  await chinese(page).click();
  await page.locator('#features .switch:enabled').first().click();
  await page.getByText('所有文件均正确').waitFor();
  assert.match(await text(page, '#result'), /选择已更改/);
  const left = await page.evaluate(async () => { const out = []; for await (const n of (await navigator.storage.getDirectory()).keys()) out.push(n); return out; });
  assert.equal(left.filter(n => n.startsWith('CUSTOM-BUILDER-BACKUP')).length, 1);
  await finish(page);
});

test('360 px: nothing sticks out, targets are large enough, text is large enough', { skip }, async () => {
  for (const [hash, locale] of [['#demo-link=demo_grid', 'en-GB'], ['#demo-link=demo_grid', 'zh-CN']]) {
    const page = await visit(hash, { locale });
    await opened(page);
    await page.locator('.feature .name').first().click();
    await page.locator('#build').click();
    await done(page);
    const bad = await page.evaluate(() => {
      const out = [], seen = e => e.checkVisibility() && !e.closest('.sr');
      if (document.documentElement.scrollWidth > innerWidth) out.push('page is wider than the screen');
      for (const e of document.querySelectorAll('button, summary, .camera, input[type=search]')) {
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
    await more(page, 'Grid').click();
    assert.equal(await page.locator('.more img').count(), 0);
    assert.match(await text(page, 'footer'), /pictures are only linked/);
    assert.equal(await page.locator('.more a[href^="https://raw."]').count(), 1);
    await flip(page, 'Grid').uncheck();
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

test('a switch does not move the page, and what else has changed can be closed', { skip }, async () => {
  for (const o of [playwright.devices['iPhone SE'], playwright.devices['Pixel 7'], { ...pc, hasTouch: true }]) for (const anchor of ['auto', 'none']) {   // Safari has no scroll anchoring
    const { defaultBrowserType: _, ...options } = o, page = await visit('#demo-link', options);
    await opened(page);
    await page.evaluate(a => { const c = new CSSStyleSheet(); c.replaceSync(`* { overflow-anchor: ${a} !important }`); document.adoptedStyleSheets = [c]; }, anchor);
    if (o !== pc && await page.locator('#left-fold').isVisible()) await page.locator('#left-fold').click();   // the list above the switches gets longer and shorter
    for (const name of ['Grid', 'Zoom', 'Red', 'Grid', 'Blue', 'Day']) {
      const one = flip(page, name);
      await one.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const tops = () => page.locator('.feature').evaluateAll(l => l.map(e => Math.round(e.getBoundingClientRect().top)));
      const before = await tops(), was = await one.getAttribute('aria-checked');
      await one.dispatchEvent('click');
      assert.notEqual(await one.getAttribute('aria-checked'), was);
      assert.deepEqual(await tops(), before, `${name} ${anchor}`);
      await page.waitForTimeout(50);
      assert.deepEqual(await tops(), before, `${name} ${anchor}, later`);
    }
    assert.match(await text(page, '#said'), /^Day is on\. Also switched off:\s+Night: cannot be combined with Day\s+Undo\s+Close$/);
    const [say, foot] = await Promise.all(['#said', '#dock'].map(x => page.locator(x).boundingBox()));
    assert.ok(Math.abs(say.y + say.height - foot.y) <= 1 && say.y > foot.y / 2, 'the message stands on the foot of the page');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await page.locator('#said .note').count(), 0);
    assert.ok(await flip(page, 'Day').evaluate(e => e === document.activeElement));
    assert.equal(await flip(page, 'Day').evaluate(e => getComputedStyle(e).webkitTapHighlightColor), 'rgba(0, 0, 0, 0)');
    const box = await flip(page, 'Day').boundingBox();
    if (options.isMobile) assert.ok(box.height >= 44 && box.width >= 44, 'large enough for a finger');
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
      await opened(page);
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

test('published packs: the menu numbers are those of the selection', site, () => onSite(async () => {
  const page = await visit('#z7ii-fork', pc);
  await opened(page);
  const menu = name => more(page, name).locator('xpath=..').locator('.where'), side = page.locator('#view-feature'), said = side.locator('.numbers');
  assert.equal(await menu('Focal length display').locator('.brief').innerText(), 'Custom Settings d18, d19');
  assert.deepEqual(await menu('Focal length display').locator('.brief b').allInnerTexts(), ['d18', 'd19']);
  assert.equal(await menu('Focal length display').getAttribute('title'), 'Custom Settings d18 (photo) and d19 (movie), Custom DISP');
  await more(page, 'Custom photo DISP').click();
  assert.equal(await side.locator('.menu-place').innerText(), 'Custom Settings d18');
  assert.equal(await said.innerText(), '');
  await flip(page, 'Pre-capture').click();   // d3
  assert.equal(await menu('Pre-capture').getAttribute('title'), 'Custom Settings');   // left out: no number
  assert.equal(await menu('Framing grid').getAttribute('title'), 'Custom Settings d12');   // Nikon's own item, was d13
  assert.equal(await menu('Trap focus').getAttribute('title'), 'Custom Settings a13');
  assert.equal(await side.locator('.menu-place').innerText(), 'Custom Settings d17');
  assert.match(await said.innerText(), /In your selection d18 is d17, d19 is d18\./);
  await flip(page, 'Custom movie DISP').click();
  assert.match(await said.innerText(), /In your selection d18 is d17, d19 is left out\./);   // also when its own number stays
  assert.equal(await menu('Focal length display').getAttribute('title'), 'Custom Settings d17 (photo), Custom DISP');
  await page.locator('#search').fill('d17');
  assert.ok(await flip(page, 'Custom photo DISP').isVisible());
  assert.ok(!await flip(page, 'Photo shooting highlights').isVisible());   // now d15
  await chinese(page).click();
  assert.match(await said.innerText(), /原 d18 变为 d17，原 d19 已关闭。/);
  assert.equal(await page.locator('#result', { hasText: 'BUILD.TXT' }).count(), 1);
  await finish(page);
}));

test('published packs: nothing on the page is in one language only', site, () => onSite(async () => {
  const page = await visit('', { ...pc, locale: 'zh-CN' });   // a Chinese browser starts in Chinese
  for (const { id } of JSON.parse(readFileSync(join(root, 'packs/index.json'))).packs) {
    await page.goto(`about:blank`);
    await page.goto(`${base}#${id}`);
    await opened(page);
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-Hans');
    for (const name of (await page.locator('.feature > .name').all()).filter((_, i) => i % 9 === 0)) {
      await name.click();
      assert.deepEqual(await page.locator('main [lang="en"]').allInnerTexts(), []);   // texts without a translation are marked so
      const text = (await page.locator('#view-feature').innerText()).split('\n').filter(t => t.length > 60 && !/\p{Script=Han}/u.test(t));
      assert.deepEqual(text, []);
    }
  }
  await finish(page);
}));

test('published packs: Z 7 zebras need another camera host, and "All on" leaves them as they are', site, () => onSite(async () => {
  const page = await visit('#z7-tylermcm=+z7_photo_zebras', pc), warning = /Photo highlights \(zebra stripes\): No stripes appear on the camera yet, and with zebras the whole module needs the camera host of 13 December 2026/;
  await opened(page);
  await page.locator('[data-view=files]').click();
  assert.match(await text(page, '#result'), warning);
  await page.locator('#all').click();
  assert.equal(await text(page, '#count'), '22 of 22 features');
  await page.locator('#build').click();
  await done(page);
  assert.match(await text(page, '#result'), warning);
  await flip(page, 'Composition reference').click();
  await more(page, 'Photo highlights (zebra stripes)').click();
  assert.match(await page.locator('#view-feature .numbers').innerText(), /In your selection d19 is d18, d20 is d19\./);
  await flip(page, 'Photo highlights (zebra stripes)').click();
  assert.doesNotMatch(await text(page, '#result'), warning);
  await page.locator('#all').click();
  assert.match(await text(page, '#said .note'), /^Everything is on except Photo highlights/);
  await finish(page);
}));

test('published packs: Z 6II starts with the author\'s own file, other selections say that no camera has run them', site, () => onSite(async () => {
  const page = await visit('#z6ii-xioi=', pc);
  await opened(page);
  assert.equal(new URL(page.url()).hash, '#z6ii-cinematic=');   // the older link still works
  assert.match(await text(page, '#chosen'), /z6ii-cinematic by Yorei Puewwoc/);
  assert.doesNotMatch(await page.locator('body').innerText(), /xioi/, 'the author does not want this name');
  assert.match(await text(page, '#hint'), /^Everything except Focal length display and Module menus in Chinese is on at the start\. .*Other selections have not been tried on a camera\.$/);
  await page.locator('#build').click();
  await done(page);
  assert.match(await text(page, '#result'), /The project’s own release files, unchanged/);
  await flip(page, 'OpenGate video').click();
  await page.locator('#build').click();
  await done(page);
  assert.doesNotMatch(await text(page, '#result'), /unchanged/);
  await flip(page, '12-bit RAW video').click();
  assert.equal(await flip(page, 'Exposure index (EI)').isChecked(), false);
  await chinese(page).click();
  assert.match(await text(page, '#hint'), /^除「焦距显示」和「模块菜单中文显示」外.*其他组合尚未经过实机测试。$/);
  await finish(page);
}));

test('published packs: the first view with visible scrollbars, as on Windows', site, () => onSite(async () => {
  const usual = browser;
  browser = await playwright.chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    for (const [width, height] of [[1024, 768], [1366, 768], [1700, 900], [1920, 1080]]) for (const locale of ['en-GB', 'zh-CN']) {
      const page = await visit('#z7ii-upstream', { viewport: { width, height }, locale }), at = `${width} ${locale}`;
      await opened(page);
      await page.evaluate(() => document.fonts.ready);
      const m = await page.evaluate(() => {
        const box = e => e.getBoundingClientRect(), h = document.querySelector('#model'), words = document.createRange();
        words.selectNodeContents(h);
        return { bar: innerWidth - document.documentElement.clientWidth, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, lines: Math.round(box(h).height / parseFloat(getComputedStyle(h).lineHeight)),
          gap: box(document.querySelector('#chosen .key')).left - box(words).right, first: box(document.querySelector('.feature')).bottom, dock: box(document.querySelector('#dock')).top };
      });
      assert.ok(m.bar > 10 && m.over === 0, at);
      assert.ok(m.lines === 1 && m.gap >= 16, `${at}: the name of the camera: ${JSON.stringify(m)}`);
      assert.ok(m.first < m.dock, `${at}: a feature is in the first view`);
      await page.locator('#none').click();   // a long list of what is left out gets a scrollbar of its own
      if (width >= 1180) await page.locator('.feature .name').first().click();
      const right = sel => page.locator(sel).evaluateAll(l => [...new Set(l.filter(e => e.checkVisibility()).map(e => Math.round(e.getBoundingClientRect().right)))]);
      assert.deepEqual(await right('#jump .n, #left .n, #none'), await right('#none'), `${at}: the counts stand at one edge`);
      if (width >= 1180) assert.deepEqual(await right('#tabs, #view-feature .switch, #build, #lang'), await right('#build'), `${at}: the right column ends at one edge`);
      else assert.equal((await right('#lang'))[0], (await right('.feature > .switch'))[0], at);
      await page.locator('#change').click();
      const out = await page.locator('.camera .about').evaluateAll(l => l.filter(e => e.getBoundingClientRect().right > e.closest('.camera').getBoundingClientRect().right + 0.5).length);
      assert.equal(out, 0, `${at}: the table of cameras ends with its lines`);
      await finish(page);
    }
  } finally { await browser.close(); browser = usual; }
}));

test('published packs: on a phone the search is in the first view, and what is folded can be opened', site, () => onSite(async () => {
  for (const id of ['z7ii-upstream', 'z7ii-fork', 'z7-tylermcm', 'z6ii-cinematic']) {
    const page = await visit(`#${id}`);
    await opened(page);
    const y = async s => page.locator(s).evaluate(e => e.getBoundingClientRect().bottom);
    assert.ok(await y('#search') < 740 - 62, id);
    assert.ok(await page.locator('#about-pack h3').isVisible() && !await page.getByText('Commit').isVisible());
    await page.getByText('Host, version and licence').click();
    assert.ok(await page.getByText('Commit').isVisible() && await page.locator('.about-note').isVisible());
    assert.equal(await page.locator('#about-pack a', { hasText: 'NOTICE' }).count(), id.startsWith('z7ii') ? 1 : 0);
    await chinese(page).click();
    assert.ok(await page.locator('.about-note').isVisible(), 'stays open');
    await finish(page);
  }
}));

/* z7-host.html, with a made-up update file and the recipe for it */
const z7 = madeUp(), RECIPE = 'packs/z7-tylermcm/host.json';
const recipe = change => { instead[RECIPE] = ['application/json', JSON.stringify({ ...z7.recipe, ...change })]; };
const nikonFile = () => { const path = join(tmp, 'Z_7_0380.bin'); if (!existsSync(path)) writeFileSync(path, z7.file); return path; };
const give = (page, name, data) => page.locator('#file').setInputFiles(data === undefined ? name : { name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
const trouble = async page => { await page.locator('#out [role=alert]').waitFor(); return text(page, '#out'); };
const ready = page => page.locator('#save').waitFor();

test('host page: Nikon\'s file goes in, the host comes out, after the person has confirmed', { skip }, async () => {
  recipe();
  const page = await visit('z7-host.html', pc, () => {
    globalThis.freed = [];
    const free = URL.revokeObjectURL;
    URL.revokeObjectURL = url => { freed.push(url); free.call(URL, url); };
    addEventListener('DOMContentLoaded', () => {   // what the person gets to see while it works
      globalThis.said = [];
      const look = () => { const now = document.querySelector('#out .now'); if (now) said.push(now.textContent); requestAnimationFrame(look); };
      look();
    });
  });
  assert.match(await text(page, '#plate'), /original Nikon Z\s7\. Not the Z\s7II, not the Z\s6[\s\S]*C\s3\.80[\s\S]*RAW video output upgrade[\s\S]*unusable/);
  assert.equal(await page.locator('#list a').first().getAttribute('href'), 'https://downloadcenter.nikonimglib.com/en/download/fw/558.html');
  assert.equal(await page.locator('#save').count(), 0);
  await page.locator('#pick').focus();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles(nikonFile());
  await ready(page);
  assert.deepEqual(await page.evaluate(() => [...new Set(said)]), Object.values(HOST.en.work), 'every step is seen');
  assert.match(await text(page, '#out'), /This is exactly the host that ran on the project’s Z\s7\./);
  assert.ok((await text(page, '#out')).includes(z7.recipe.output.sha256));
  assert.ok(await page.locator('#save').isDisabled());
  await page.getByRole('checkbox', { name: /a failed update can leave it unusable/ }).check();
  const save = () => download(page, () => page.getByRole('button', { name: 'Save EG161080.BIN' }).click()), made = await save();
  assert.equal(made.name, 'EG161080.BIN');
  assert.ok(made.data.equals(z7.want));
  assert.ok((await save()).data.equals(z7.want), 'saving twice works');

  await give(page, 'other.bin', 'x');   // the old result goes away and its memory is free
  await trouble(page);
  assert.equal(await page.locator('#save').count(), 0);
  assert.equal(await page.evaluate(() => freed.length), 1);
  await give(page, nikonFile());
  await ready(page);
  assert.ok(await page.locator('#save').isEnabled(), 'confirming once is enough');
  assert.ok((await save()).data.equals(z7.want));
  assert.deepEqual(page.outside, []);
  await finish(page);
});

test('host page: wrong files and failures say what to do, and there is no file to save', { skip }, async () => {
  recipe();
  const page = await visit('z7-host.html'), wrong = Buffer.from(z7.file), none = async () => assert.equal(await page.locator('#save').count(), 0);
  wrong[999999] ^= 1;
  writeFileSync(join(tmp, 'wrong.bin'), wrong);
  const end = Buffer.alloc(9000);
  end.write('koly', 9000 - 512);
  for (const [name, data, say] of [['Setup.exe', 'MZ1', /“Setup\.exe” is a Windows program.*Z_7_0380\.bin directly/], ['fw.zip', 'PK1', /is a packed file/], ['fw.bin', end, /is a disk image for the Mac/],
    ['Z7_2_0170.bin', 'x', /is for the Z\s7II.*must not go into another camera/], ['Z_7_0380.bin', 'x'.repeat(5000), /not complete\. It has 5,000 bytes and should have 16,842,784 bytes\. Download the file again/],
    ['empty.bin', '', /It has 0 bytes/], [`${'long'.repeat(40)}.bin`, 'x', /^“(long){15}…” is not/], [join(tmp, 'wrong.bin'), undefined, /“wrong\.bin” has the right size, but it is not Nikon’s original/]]) {
    await give(page, name, data);
    await page.waitForFunction(() => !document.querySelector('#out .steps'));
    assert.match(await trouble(page), say);
    await none();
  }
  await page.close();

  recipe({ output: { ...z7.recipe.output, sha256: '0'.repeat(64) } });
  const other = await visit('z7-host.html');
  await give(other, nikonFile());
  assert.match(await trouble(other), new RegExp(`nothing was made[\\s\\S]*z7-host result ${z7.recipe.output.sha256}`));
  assert.equal(await other.locator('#save').count(), 0);
  await finish(other);

  instead = {};   // the fixtures have no recipe
  const late = await visit('z7-host.html');
  await give(late, nikonFile());
  assert.match(await trouble(late), /could not be loaded\. Check the connection/);
  recipe();
  await give(late, nikonFile());
  await ready(late);
  await finish(late);

  let go;   // while the page is still at work with a wrong file, the right one is chosen, and the other way round
  for (const good of [true, false]) {
    slow = new Promise(r => { go = r; });
    const busy = await visit('z7-host.html'), files = [['Setup.exe', 'MZ1'], [nikonFile()]];
    if (!good) files.reverse();
    for (const f of files) await give(busy, ...f);
    go(); slow = null;
    if (good) { await ready(busy); assert.equal(await busy.locator('#out [role=alert]').count(), 0); }
    else { assert.match(await trouble(busy), /“Setup\.exe” is a Windows program/); assert.equal(await busy.locator('#save').count(), 0); }
    await finish(busy);
  }
});

test('host page: a file can be dropped, also beside the box', { skip }, async () => {
  recipe();
  instead['made-up.bin'] = ['application/octet-stream', z7.file];
  const page = await visit('z7-host.html', pc);
  const drop = (to, type, what) => page.evaluate(async ([to, type, what]) => {
    const data = new DataTransfer(), el = document.querySelector(to);
    what ? data.items.add(new File([await (await fetch('made-up.bin')).arrayBuffer()], what)) : data.setData('text/plain', 'words');
    const e = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return [e.defaultPrevented, document.querySelector('#drop').classList.contains('over')];
  }, [to, type, what]);
  assert.deepEqual(await drop('#drop', 'dragover', 'a.bin'), [true, true]);
  assert.deepEqual(await drop('footer', 'drop', 'a.bin'), [true, false]);
  await ready(page);
  assert.deepEqual(await drop('#drop', 'drop'), [false, false], 'words are not a file');
  await finish(page);
});

test('host page: Chinese, and the language is the same on both pages', { skip }, async () => {
  recipe();
  const page = await visit('z7-host.html', pc);
  await give(page, nikonFile());
  await ready(page);
  await page.locator('.agree input').check();
  await chinese(page).click();
  assert.equal(await page.title(), '尼康 Z 7 宿主固件');
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-Hans');
  assert.ok(await page.getByRole('button', { name: '保存 EG161080.BIN' }).isEnabled(), 'nothing is lost');
  const plain = async () => (await text(page, 'main')).split('\n').filter(t => /[a-z]{3}/i.test(t) && !/\p{Script=Han}/u.test(t) && !/^(EG161080\.BIN|SHA-256：\s*[0-9a-f]{64}|tylermcm\/nikon-z7-extensions)$/.test(t.trim()));
  assert.deepEqual(await plain(), []);
  await give(page, 'Setup.exe', 'MZ');
  assert.match(await trouble(page), /「Setup\.exe」是 Windows 程序/);
  assert.deepEqual(await plain(), []);
  await page.locator('#home').click();
  await page.locator('#cameras .camera').first().waitFor();
  assert.ok(await chinese(page).isChecked());
  await chinese(page).click();
  await page.goBack();
  assert.equal(await text(page, '#model'), 'Camera host for the Nikon Z\u00a07');
  await finish(page);
});

test('host page, 360 px: nothing sticks out, targets and text are large enough', { skip }, async () => {
  recipe();
  for (const locale of ['en-GB', 'zh-CN']) {
    const page = await visit('z7-host.html', { locale, hasTouch: true, isMobile: true });
    const look = async at => assert.deepEqual(await page.evaluate(() => {
      const out = [], seen = e => e.checkVisibility() && !e.closest('.sr');
      if (document.documentElement.scrollWidth > 360) out.push('page is wider than the screen');
      for (const e of document.querySelectorAll('button, .agree')) { const r = e.getBoundingClientRect(); if (seen(e) && (r.height < 43.9 || r.width < 43.9)) out.push(e.outerHTML.slice(0, 80)); }
      for (const e of document.querySelectorAll('body *')) {
        if (!seen(e)) continue;
        if (e.getBoundingClientRect().right > 360.5) out.push('sticks out: ' + e.outerHTML.slice(0, 80));
        if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14) out.push('small text: ' + e.textContent.slice(0, 40));
      }
      return out;
    }), [], `${locale} ${at}`);
    await look('start');
    await give(page, `${'long'.repeat(40)}.bin`, 'x');
    await trouble(page);
    await look('error');
    await give(page, nikonFile());
    await ready(page);
    await look('ready');
    await finish(page);
  }
});

test('host page as one file: works from a file, without network', { skip }, async () => {
  const data = join(tmp, 'data'), out = join(tmp, 'host.html'), HOME = 'https://example.org/b/';
  cpSync(join(root, 'tests/fixtures'), data, { recursive: true });
  mkdirSync(join(data, 'packs/z7-tylermcm'));
  writeFileSync(join(data, RECIPE), JSON.stringify(z7.recipe));
  const pack = JSON.parse(readFileSync(join(data, 'packs/demo-link/pack.json')));
  pack.host.page = 'z7-host.html';
  writeFileSync(join(data, 'packs/demo-link/pack.json'), JSON.stringify(pack));
  for (const home of ['', HOME]) {
    const single = (...more) => execFileSync('python3', ['-B', join(root, 'tools/make_single.py'), '--data', data, '-o', out, '--home', home, ...more]);
    single('--page', 'z7-host');
    const page = await visit(pathToFileURL(out).href, { offline: true });
    await give(page, nikonFile());
    await ready(page);
    await page.locator('.agree input').check();
    const made = await download(page, () => page.locator('#save').click());
    assert.equal(made.name, 'EG161080.BIN');
    assert.ok(made.data.equals(z7.want));
    assert.deepEqual([await page.locator('#home').getAttribute('href'), await page.locator('#features').getAttribute('href')], home ? [HOME, HOME + '#z7-tylermcm='] : [null, null]);
    assert.deepEqual(page.outside, []);
    await finish(page);

    single();   // the main page as one file: the link to the host page leads to the published one, or is not there
    const main = await visit(pathToFileURL(out).href, { offline: true });
    await pick(main, /Demo One/);
    assert.deepEqual(await main.locator('#about-pack .host a').evaluateAll(l => l.map(a => a.getAttribute('href')).filter(u => /z7-host/.test(u))), home ? [HOME + 'z7-host.html'] : []);
    await finish(main);
  }
});

test('published packs: the Z 7 page leads to the page that makes its host, other cameras have their guide', site, () => onSite(async () => {
  for (const { id } of JSON.parse(readFileSync(join(root, 'packs/index.json'))).packs) for (const size of [pc, {}]) {
    const page = await visit(`#${id}`, size);
    await opened(page);
    const links = await page.locator('#about-pack .host a').evaluateAll(l => l.map(a => a.getAttribute('href')));
    assert.equal(links.length, id === 'z7-tylermcm' ? 2 : 1, id);
    assert.match(links.at(-1), /^https:\/\/github\.com\//);
    if (id === 'z7-tylermcm') {
      assert.equal(links[0], 'z7-host.html');
      assert.doesNotMatch(await page.locator('body').innerText(), /never ask/);
      await page.locator('#about-pack .host a').first().click();
      await page.locator('#features').click();   // and back to the features, without zebras
      await opened(page);
      assert.equal(new URL(page.url()).hash, '#z7-tylermcm=');
      assert.equal(await flip(page, 'Photo highlights (zebra stripes)').isChecked(), false);
    }
    await finish(page);
  }
}));
