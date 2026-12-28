// SPDX-License-Identifier: MIT
// core/card.js against a card made of a Map.
import assert from 'node:assert/strict';
import test from 'node:test';
import { newJob, saveToCard } from '../core/card.js';
import { sha256 } from '../core/sha256.js';

const bytes = t => new TextEncoder().encode(t), gone = () => Object.assign(new Error('gone'), { name: 'NotFoundError' });

function card(start) {
  const files = new Map(Object.entries(start)), log = [], fault = { on: null };
  const folder = at => ({
    async getDirectoryHandle(name, { create } = {}) {
      if (!create && ![...files.keys()].some(k => k.startsWith(at + name + '/'))) throw gone();
      return folder(at + name + '/');
    },
    async getFileHandle(name, { create } = {}) {
      const key = at + name;
      if (!create && !files.has(key)) throw gone();
      return {
        getFile: async () => { if (!files.has(key)) throw gone(); return { arrayBuffer: async () => bytes(files.get(key)).buffer }; },
        async createWritable() {
          let text = '';
          return { write: async d => { text = new TextDecoder().decode(d); },
            close: async () => { if (fault.on === key) throw new Error('card is full'); log.push(key); files.set(key, text); } };
        },
      };
    },
    async removeEntry(name) { if (!files.delete(at + name)) throw gone(); log.push('-' + at + name); },
  });
  return { files, log, fault, dir: folder('') };
}
const build = list => Promise.all(Object.entries(list).map(async ([name, [text, more]]) => ({ name, data: bytes(text), sha256: await sha256(bytes(text)), ...more })));
const FILES = { 'APP.BIN': ['new app', { start: true }], 'MAIN.BIN': ['new main'], 'SLAVE.BIN': ['new slave'], 'TICK.WAV': ['sample', { optional: true }], 'INFO/BUILD.TXT': ['about', { info: true }] };

test('an empty card gets everything, the start file last', async () => {
  const c = card({});
  assert.deepEqual(await saveToCard(c.dir, await build(FILES)), { backup: null, skipped: [] });
  assert.deepEqual(c.log, ['MAIN.BIN', 'SLAVE.BIN', 'TICK.WAV', 'INFO/BUILD.TXT', 'APP.BIN']);
});

test('old files go to the backup, own sounds stay', async () => {
  const c = card({ 'APP.BIN': 'old app', 'MAIN.BIN': 'old main', 'TICK.WAV': 'my sound', 'DCIM/A.NEF': 'photo' }), job = newJob();
  assert.deepEqual(await saveToCard(c.dir, await build(FILES), undefined, job), { backup: job.backup, skipped: ['TICK.WAV'] });
  assert.equal(c.files.get('TICK.WAV'), 'my sound');
  assert.equal(c.files.get('DCIM/A.NEF'), 'photo');
  assert.equal(c.files.get('APP.BIN'), 'new app');
  assert.deepEqual([...c.files].filter(([k]) => k.startsWith(job.backup)), [[`${job.backup}/APP.BIN`, 'old app'], [`${job.backup}/MAIN.BIN`, 'old main']]);
  assert.ok(c.log.indexOf('-APP.BIN') > c.log.indexOf(`${job.backup}/MAIN.BIN`) && c.log.indexOf('-APP.BIN') < c.log.indexOf('MAIN.BIN'));
});

test('a failed try leaves no start file, names the backup, and the second try keeps the old files', async () => {
  const old = { 'APP.BIN': 'old app', 'MAIN.BIN': 'old main', 'SLAVE.BIN': 'old slave' }, c = card(old), job = newJob(), files = await build(FILES);
  c.fault.on = 'SLAVE.BIN';
  await assert.rejects(saveToCard(c.dir, files, undefined, job), { message: 'card is full', backup: job.backup });
  assert.equal(c.files.has('APP.BIN'), false);
  assert.equal(c.files.get('MAIN.BIN'), 'new main');
  c.fault.on = null;
  assert.equal((await saveToCard(c.dir, files, undefined, job)).backup, job.backup);
  for (const [name, text] of Object.entries(old)) assert.equal(c.files.get(`${job.backup}/${name}`), text);
  for (const f of files) assert.equal(c.files.get(f.name), new TextDecoder().decode(f.data));
});

test('a card that gives back something else is reported', async () => {
  const c = card({}), files = await build({ 'MAIN.BIN': ['new main'] });
  files[0].sha256 = '0'.repeat(64);
  await assert.rejects(saveToCard(c.dir, files), { code: 'compare', message: 'MAIN.BIN', backup: null });
});
