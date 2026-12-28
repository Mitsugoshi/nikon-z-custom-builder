// SPDX-License-Identifier: MIT
// Writes a build to a folder the person has chosen (File System Access API), keeps the old files and checks the new ones.
import { sha256 } from './sha256.js';

const missing = e => e?.name === 'NotFoundError' || e?.name === 'TypeMismatchError';

async function place(dir, path, create) {
  const parts = path.split('/'), name = parts.pop();
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return dir.getFileHandle(name, { create });
}

async function readFile(dir, path) {
  try {
    return new Uint8Array(await (await (await place(dir, path, false)).getFile()).arrayBuffer());
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

async function writeFile(dir, path, data) {
  const out = await (await place(dir, path, true)).createWritable();
  await out.write(data);
  await out.close();
}

// A card that was in a camera has a DCIM folder.
export async function looksLikeCard(dir) {
  try { await dir.getDirectoryHandle('DCIM'); return true; } catch (e) { if (missing(e)) return false; throw e; }
}

export const backupName = (d = new Date()) => {
  const n = x => String(x).padStart(2, '0');
  return `CUSTOM-BUILDER-BACKUP-${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())}-${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}`;
};

// What has been done for one build and one card. A second try goes on with the same job, so the backup only gets the old files.
export const newJob = () => ({ backup: backupName(), kept: [], skipped: [], seen: new Set() });

// step(name, done, total): "backup" | "write" | "compare". Returns { backup: folder name or null, skipped: [names] }.
// The start file, which the camera looks for, goes away first and comes back last: a half-written card starts nothing.
// An optional file does not replace one that is already there. Every error has the name of the backup folder, if there is one.
export async function saveToCard(dir, files, step = () => {}, job = newJob()) {
  const backup = () => job.kept.length ? job.backup : null;
  try {
    for (const [i, f] of files.entries()) {
      step('backup', i, files.length);
      if (job.seen.has(f.name)) continue;
      const old = await readFile(dir, f.name);
      if (old && f.optional) job.skipped.push(f.name);
      else if (old) {
        await writeFile(dir, `${job.backup}/${f.name}`, old);
        const copy = await readFile(dir, `${job.backup}/${f.name}`);
        if (!copy || await sha256(copy) !== await sha256(old)) throw Object.assign(new Error(f.name), { code: 'backup' });
        job.kept.push(f.name);
      }
      job.seen.add(f.name);
    }
    const todo = files.filter(f => !job.skipped.includes(f.name)).sort((a, b) => !!a.start - !!b.start);
    for (const f of todo) if (f.start) await dir.removeEntry(f.name).catch(e => { if (!missing(e)) throw e; });
    for (const [i, f] of todo.entries()) {
      step('write', i, todo.length);
      await writeFile(dir, f.name, f.data);
    }
    for (const [i, f] of todo.entries()) {
      step('compare', i, todo.length);
      const now = await readFile(dir, f.name);
      if (!now || await sha256(now) !== f.sha256) throw Object.assign(new Error(f.name), { code: 'compare' });
    }
    return { backup: backup(), skipped: job.skipped };
  } catch (e) {
    throw Object.assign(new Error(e.message), { name: e.name, code: e.code, backup: backup() });
  }
}
