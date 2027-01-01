// SPDX-License-Identifier: MIT
// Pack + selection -> the files for the memory card.
import { linkImage } from './link.js';
import { codes, shifted } from './menu.js';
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
// options.step(name, done, total): "check" | "load" | "join" | "verify"; options.page: address of the page;
// options.names: {id: name} and options.lang ("en" or "zh") for BUILD.TXT
export async function build(pack, picked, read, { step = () => {}, names = {}, page = '', lang = 'en' } = {}) {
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
    if (await sha256(data) !== sum) throw new BuildError('checksum', file);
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
  await note('BUILD.TXT', describe(pack, picked, { id, official, names, page, lang, words: WORDS[lang] ?? WORDS.en }));
  await note('SHA256SUMS', files.map(f => `${f.sha256}  ${f.name}\n`).join(''));
  return { official, released: official && !!pack.source.released, buildId: id, files };
}

const span = ([a, b], to) => a === b ? a : `${a}${to}${b}`;
const WORDS = {
  en: {
    title: 'Nikon Z custom builder (unofficial, not from Nikon)',
    camera: 'Camera', project: 'Project', commit: 'Commit', source: 'Source', licence: 'Licence', host: 'Camera host', id: 'Build id', files: 'Files', selection: 'Selection',
    line: (k, v) => k.padEnd(12) + v,
    model: p => `${p.camera}, firmware ${p.firmware}`,
    released: "the project's own release files, unchanged",
    full: "the full build of this version, made from the project's source code",
    custom: (n, of) => `custom selection, ${n} of ${of} features`,
    together: 'The files of one build belong together. Do not mix them with files of another build.',
    check: command => `To check them, open the root of the card and run: ${command}`,
    inside: n => `Features in this build (${n})`, left: n => `Left out (${n})`, none: 'none', shared: 'Parts that several features share, in by themselves',
    numbers: 'Numbers in Custom Settings',
    moved: ({ from, to }) => `Nikon's own ${span(from, ' to ')} ${from[0] === from[1] ? 'is' : 'are'} ${span(to, ' to ')} in this build.`,
    guide: 'They close up when a feature is left out, so a guide can show other numbers.',
  },
  zh: {
    title: 'Nikon Z 功能定制（非官方，与尼康无关）',
    camera: '相机', project: '项目', commit: '提交', source: '来源', licence: '许可证', host: '相机宿主固件', id: '生成编号', files: '文件', selection: '功能选择',
    line: (k, v) => `${k}：${v}`,
    model: p => `${p.camera}，固件 ${p.firmware}`,
    released: '项目发布的原文件，未作改动',
    full: '该版本的完整构建，由项目源代码编译',
    custom: (n, of) => `自选功能，${of} 项中的 ${n} 项`,
    together: '同一次生成的文件必须成套使用，请勿与其他版本或另一次生成的文件混用。',
    check: command => `如需校验，请在存储卡根目录运行：${command}`,
    inside: n => `包含的功能（${n}）`, left: n => `未选的功能（${n}）`, none: '无', shared: '多项功能共用的部分，自动加入',
    numbers: '自定义设定中的编号',
    moved: ({ from, to }) => `原厂的 ${span(from, ' 至 ')} 在此版本中为 ${span(to, ' 至 ')}。`,
    guide: '去掉某项功能后，后面的编号会依次前移，因此可能与说明文档中的编号不同。',
  },
};

function describe(pack, picked, { id, official, names, page, words: w, lang }) {
  const s = pack.source, line = (k, v) => v ? w.line(w[k], v) : null;
  const list = features => features.map(f => `  ${f.id}${names[f.id] ? '  ' + names[f.id] : ''}`);
  const inside = pack.features.filter(f => picked.has(f.id)), left = pack.features.filter(f => !picked.has(f.id));
  const shared = Object.entries(pack.parts ?? {}).filter(([, x]) => Object.keys(x.for).some(id => picked.has(id))).map(([id]) => ({ id }));
  return [
    w.title, '',
    line('camera', w.model(pack)),
    line('project', `${s.name} ${s.version}`),
    line('commit', s.commit),
    line('source', s.url),
    line('licence', s.licence),
    line('host', pack.host?.needs?.[lang] ?? pack.host?.needs?.en ?? pack.host?.needs),
    line('id', id),
    line('files', official ? (s.released ? w.released : w.full) : w.custom(inside.length, pack.features.length)),
    line('selection', `${page}#${pack.id}=${encode(pack, picked)}`), '',
    w.together,
    w.check(`sha256sum -c ${INFO}SHA256SUMS`), '',
    w.inside(inside.length), ...list(inside), '',
    ...numbers(pack, picked, names, w),
    w.left(left.length), ...(left.length ? list(left) : ['  ' + w.none]), '',
    ...(shared.length ? [w.shared, ...list(shared), ''] : []),
  ].filter(x => x !== null).join('\n');
}

// The rows of the camera's Custom Settings that this build adds or moves.
function numbers(pack, picked, names, w) {
  const rows = [...codes(pack, picked)].map(([id, list]) => [list.join(', '), names[id] ?? id]);
  if (!rows.length) return [];
  rows.sort(([a], [b]) => a[0].localeCompare(b[0]) || parseInt(a.slice(1)) - parseInt(b.slice(1)));
  return [w.numbers, ...rows.map(([code, name]) => `  ${code.padEnd(4)} ${name}`), ...shifted(pack, picked).map(x => '  ' + w.moved(x)), '  ' + w.guide, ''];
}
