// SPDX-License-Identifier: MIT
// Pack + selection -> the files for the memory card.
import { linkImage } from './link.js';
import { all, encode, resolve } from './select.js';
import { sha256 } from './sha256.js';

export const INFO = 'CUSTOM-BUILDER-INFO/';

export class BuildError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    Object.assign(this, { code, detail });
  }
}

// Some servers unpack .gz files on the way, so look at the data and not at the name.
export async function gunzip(data) {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return data;
  const out = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function buildId(pack, picked) {
  return (await sha256(new TextEncoder().encode([pack.id, pack.source.commit, ...[...picked].sort()].join('\n')))).slice(0, 8);
}

// read(path in the pack) -> Promise<Uint8Array>
// options.step(name, done, total): "check" | "load" | "join" | "verify"; options.names: {id: name}; options.page: address of the page
export async function build(pack, picked, read, { step = () => {}, names = {}, page = '' } = {}) {
  const say = async (...a) => { step(...a); await new Promise(r => setTimeout(r)); };   // lets the page draw
  await say('check', 0, 1);
  const chosen = resolve(pack, picked), base = all(pack);
  if (chosen.errors.length) throw new BuildError('selection', chosen.errors.map(e => e.unknown ?? e.conflict.join(' + ')).join(', '));
  picked = chosen.picked;
  const id = await buildId(pack, picked);
  // a ready-made file is always chosen by its key; the pack says which one is the release file
  const ready = pack.kind === 'prebuilt';
  let official = !ready && !!pack.official && picked.size === base.size && [...base].every(x => picked.has(x));

  // what has to be loaded
  const cards = (pack.card ?? []).filter(c => (!c.when || c.when.some(x => picked.has(x))) && !(official && pack.official[c.name]));
  let main = [];
  if (official) main = Object.entries(pack.official).map(([name, f]) => ({ name, ...f }));
  else if (ready) {
    const key = pack.prebuilt.switches.map(x => picked.has(x) ? '1' : '0').join('');
    const f = pack.prebuilt.files[key];
    if (!f) throw new BuildError('variant', key);
    main = [{ name: pack.prebuilt.name, file: f.file, sha256: f.sha256 }];
    official = !!f.official || f.sha256 === pack.official?.[pack.prebuilt.name]?.sha256;
  }
  const link = official || ready ? null : pack.link;
  const total = main.length + cards.length + (link ? 1 : 0);
  let loaded = 0;
  const load = async ({ file, sha256: sum }) => {
    await say('load', loaded++, total);
    const data = await gunzip(await read(file));
    if (sum && await sha256(data) !== sum) throw new BuildError('checksum', file);
    return data;
  };
  const files = [], put = (name, data, { info, optional } = {}) =>
    files.push({ name: info ? INFO + name : name, data, ...(name === pack.start && { start: true }),
      ...(info && { info: true }), ...(optional && { optional: true }) });
  for (const f of main) put(f.name, await load(f));
  const parts = link && await load({ file: link.objects, sha256: link.sha256 });
  const extra = [];
  for (const c of cards) extra.push([c, await load(c)]);

  if (link) {
    const objects = link.index.map(([at, size]) => parts.subarray(at, at + size));
    const images = Object.entries(link.images);
    for (const [i, [name, image]] of images.entries()) {
      await say('join', i, images.length);
      put(name, linkImage(image, objects, picked, { marker: { ...link.marker, value: id } }));
    }
  }
  for (const [c, data] of extra) put(c.name, data, c);

  await say('verify', 0, 1);
  for (const f of files) f.sha256 = await sha256(f.data);
  const enc = new TextEncoder();
  const note = async (name, text) => {
    const data = enc.encode(text);
    files.push({ name: INFO + name, data, info: true, sha256: await sha256(data) });
  };
  await note('BUILD.TXT', describe(pack, picked, { id, official, names, page }));
  await note('SHA256SUMS', files.map(f => `${f.sha256}  ${f.name}\n`).join(''));
  return { official, released: official && !!pack.source.released, buildId: id, files };
}

function describe(pack, picked, { id, official, names, page }) {
  const s = pack.source, line = (k, v) => v ? `${k.padEnd(12)}${v}` : null;
  const list = features => features.map(f => `  ${f.id}${names[f.id] ? '  ' + names[f.id] : ''}`);
  const inside = pack.features.filter(f => picked.has(f.id)), left = pack.features.filter(f => !picked.has(f.id));
  return [
    'Nikon Z custom builder (unofficial, not from Nikon)', '',
    line('Camera', `${pack.camera}, firmware ${pack.firmware}`),
    line('Project', `${s.name} ${s.version}`),
    line('Commit', s.commit),
    line('Source', s.url),
    line('Licence', s.licence),
    line('Camera host', pack.host?.needs),
    line('Build id', id),
    line('Files', official ? (s.released ? "the project's own release files, unchanged" : "the full build of this version, made from the project's source code") : `custom selection, ${inside.length} of ${pack.features.length} features`),
    line('Selection', `${page}#${pack.id}=${encode(pack, picked)}`), '',
    'The files of one build belong together. Do not mix them with files of another build.',
    `To check them, open the root of the card and run: sha256sum -c ${INFO}SHA256SUMS`, '',
    `Features in this build (${inside.length})`, ...list(inside), '',
    `Left out (${left.length})`, ...(left.length ? list(left) : ['  none']), '',
  ].filter(x => x !== null).join('\n');
}
