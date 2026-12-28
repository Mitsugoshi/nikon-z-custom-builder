// SPDX-License-Identifier: MIT
// Runs core/build.js away from the page. The page does the reading, so this also works in the one-file version.
import { build } from './build.js';

const waiting = new Map();
let count = 0;

const read = path => new Promise((done, fail) => {
  waiting.set(++count, { done, fail });
  postMessage({ read: path, id: count });
});

onmessage = async ({ data: m }) => {
  if (!m.pack) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? w.fail(Object.assign(new Error(m.error), { code: m.code, detail: m.detail })) : w.done(m.data);
    return;
  }
  try {
    const result = await build(m.pack, new Set(m.picked), read, { ...m.options, step: (...a) => postMessage({ step: a }) });
    postMessage({ result }, [...new Set(result.files.map(f => f.data.buffer))]);
  } catch (e) {
    postMessage({ error: String(e?.message ?? e), code: e?.code, detail: e?.detail });
  }
};
postMessage({ ready: true });
