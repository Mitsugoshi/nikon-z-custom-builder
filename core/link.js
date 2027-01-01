// SPDX-License-Identifier: MIT
// Joins ready-made ARM object files to a card module, byte for byte like "ld.lld -O0" with the project's module.ld.
// File: 64 byte header, image, then the image offsets of all absolute pointers (the camera adds the load address).

const HEADER = 64, FORMAT = 1;
const FUNCTION = 2, WEAK = 2, ALLOCATED = 2, NOBITS = 8;                   // ELF
const ABS32 = 2, REL32 = 3, THM_CALL = 10, THM_JUMP24 = 30;
const ORDER = ['.z72_peer', '.text', '.rodata', '.data'];                  // output sections in the image
const IGNORED = ['.ARM.exidx', '.ARM.extab'];

const table = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
export function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

// Reads one ELF32 ARM object: { sections, symbols, defined: Map(name -> symbol), missing: [names] }
export function parseObject(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u32 = at => view.getUint32(at, true), u16 = at => view.getUint16(at, true);
  if (bytes.length < 52 || u32(0) !== 0x464c457f || u32(4) !== 0x00010101 || u16(18) !== 40) throw new Error('not an ARM object file');
  const text = at => {
    let end = at;
    while (bytes[end]) end++;
    return String.fromCharCode(...bytes.subarray(at, end));
  };
  const sections = [], start = u32(32);
  for (let i = 0; i < u16(48); i++) {
    const at = start + 40 * i;
    sections.push({ name: u32(at), type: u32(at + 4), flags: u32(at + 8), offset: u32(at + 16), size: u32(at + 20),
      link: u32(at + 24), info: u32(at + 28), align: u32(at + 32) || 1, relocations: [] });
  }
  const names = sections[u16(50)].offset;
  for (const s of sections) s.name = text(names + s.name);
  const symbols = [], defined = new Map(), missing = [];
  for (const s of sections) {
    if (s.type === 2) for (let at = s.offset; at < s.offset + s.size; at += 16) {
      const symbol = { name: text(sections[s.link].offset + u32(at)), value: u32(at + 4), bind: bytes[at + 12] >> 4,
        type: bytes[at + 12] & 15, section: u16(at + 14) };
      symbols.push(symbol);
      if (symbol.bind && symbol.section >= 0xff00) throw new Error(`symbol ${symbol.name} has no section`);
      if (symbol.bind) symbol.section ? defined.set(symbol.name, symbol) : missing.push(symbol.name);
    }
    if (s.type === 9) for (let at = s.offset; at < s.offset + s.size; at += 8) {
      sections[s.info].relocations.push({ at: u32(at), kind: u32(at + 4) & 255, symbol: u32(at + 4) >>> 8 });
    }
    if (s.type === 4) throw new Error('relocations with addend are not supported');
  }
  return { bytes, sections, symbols, defined, missing };
}

const parsed = new WeakMap();
function parse(objects, number, name) {
  const bytes = objects[number];
  if (!bytes) throw new Error(`${name}: object ${number} is not in the pack`);
  if (!parsed.has(bytes)) parsed.set(bytes, parseObject(bytes));
  return parsed.get(bytes);
}

// The picked features with the shared parts they use in this image.
export function withServices(image, picked) {
  const users = Object.entries(image.services ?? {});
  return new Set([...picked, ...users.filter(([, ids]) => ids.some(id => picked.has(id))).map(([id]) => id)]);
}

// What the selection means for one image.
function selection(image, picked) {
  const out = ids => new Set(ids.filter(id => !picked.has(id)));
  return {
    on: name => {
      const ids = image.defines?.[name];
      if (!ids) throw new Error(`the pack does not say when ${name} is on`);
      return ids.every(id => picked.has(id));
    },
    empty: image.empty ? out(Object.keys(image.features)) : new Set(),                      // records without content
    zero: new Set([...out(Object.keys(image.zero ?? {}))].map(id => image.zero[id])),       // pointers that become null
  };
}
const SPECIAL = ['__module_base', '__image_end', '__memory_end'];

// The units a selection takes, in link order: [{ name, number (of the object file), object }]
export function chooseUnits(image, objects, picked) {
  picked = withServices(image, picked);
  const { on, empty, zero } = selection(image, picked);
  const owner = new Map(Object.entries(image.features ?? {}).flatMap(([id, units]) => units.map(n => [n, id])));
  const answers = new Map(Object.entries(image.absent ?? {}).map(([id, n]) => [n, id]));
  const wanted = new Set([...image.core, ...[...owner].filter(([, id]) => picked.has(id)).map(([n]) => n)]);

  // Everything this selection may use. As for every linker, a weak definition gives way to a normal one.
  const units = new Map(), definitions = new Map();
  for (const [n, unit] of image.units.entries()) {
    if (!wanted.has(n) && (owner.has(n) || picked.has(answers.get(n)))) continue;
    const number = unit.by ? unit.objs[unit.by.map(name => on(name) ? 1 : 0).join('')] : unit.obj;
    if (number === undefined) {
      if (wanted.has(n)) throw new Error(`${unit.name}: the pack has no object for this selection`);
      continue;
    }
    units.set(n, { name: unit.name, number, object: parse(objects, number, unit.name) });
    for (const [name, symbol] of units.get(n).object.defined) {
      const known = definitions.get(name), weak = symbol.bind === WEAK;
      if (known && !known.weak && !weak) throw new Error(`${name} is defined twice: ${units.get(known.n).name} and ${unit.name}`);
      if (!known || (known.weak && !weak)) definitions.set(name, { n, weak });
    }
  }
  const todo = [...wanted];
  while (todo.length) {
    const user = units.get(todo.pop());
    for (const name of user.object.missing) {
      if (empty.has(name) || zero.has(name) || SPECIAL.includes(name)) continue;
      const found = definitions.get(name);
      if (!found) throw new Error(`${user.name} needs ${name}, which nothing in this selection has`);
      if (wanted.has(found.n)) continue;
      wanted.add(found.n);
      todo.push(found.n);
    }
  }
  return [...units].filter(([n]) => wanted.has(n)).map(([, unit]) => unit);
}

const up = (value, step) => Math.ceil(value / step) * step;

// Gives every section its address. The order and the alignments are those of extensions/sdk/module.ld.
function layout(units, emptySize) {
  const groups = Object.fromEntries([...ORDER, '.bss'].map(name => [name, []]));
  for (const { name, object } of units) for (const section of object.sections) {
    if (!(section.flags & ALLOCATED) || IGNORED.some(p => section.name.startsWith(p))) continue;
    const group = Object.keys(groups).find(g => section.name === g || section.name.startsWith(g + '.'));
    if (!group && !section.size) continue;   // an empty section still counts for the alignment
    if (!group || (section.type === NOBITS) !== (group === '.bss')) throw new Error(`${name}: no place for section ${section.name}`);
    groups[group].push(section);
  }
  const address = new Map(), ranges = {};
  let end = 0, record = 0;
  const place = name => {
    end = up(end, Math.max(1, ...groups[name].map(s => s.align)));
    const start = end;
    for (const s of groups[name]) {
      end = up(end, s.align);
      address.set(s, end);
      end += s.size;
    }
    ranges[name] = [start, end];
  };
  for (const name of ORDER) {
    place(name);
    if (name === '.rodata' && emptySize) {
      record = up(end, 4);
      end = record + emptySize;
    }
  }
  const imageSize = end = up(end, 64);
  place('.bss');
  return { address, code: ranges['.text'], record, imageSize, memorySize: up(end, 4) };
}

// A Thumb BL or B.W: reads the distance in the instruction, or writes a new one.
function branch(view, at, target) {
  const a = view.getUint16(at, true), b = view.getUint16(at + 2, true);
  const s = a >> 10 & 1, i1 = (b >> 13 & 1) ^ s ^ 1, i2 = (b >> 11 & 1) ^ s ^ 1;
  const distance = target - at + ((s ? -(1 << 24) : 0) | i1 << 23 | i2 << 22 | (a & 0x3ff) << 12 | (b & 0x7ff) << 1);
  if (!(distance >= -(1 << 24) && distance < 1 << 24)) return false;
  const sign = distance < 0 ? 1 : 0, j1 = (distance >> 23 & 1) ^ sign ^ 1, j2 = (distance >> 22 & 1) ^ sign ^ 1;
  view.setUint16(at, a & 0xf800 | sign << 10 | distance >> 12 & 0x3ff, true);
  view.setUint16(at + 2, b & 0xd000 | j1 << 13 | j2 << 11 | distance >> 1 & 0x7ff, true);
  return true;
}

// Writes the build id over its placeholder and fills the rest with zeros. Returns how often it was there.
function stamp(bytes, { text, encodings, value }) {
  if (value.length > text.length || /[^\x20-\x7e]/.test(value)) throw new Error(`the build id ${value} does not fit`);
  let count = 0;
  for (const encoding of encodings) {
    const step = { ascii: 1, utf16le: 2 }[encoding];
    if (!step) throw new Error(`unknown text encoding ${encoding}`);
    const encode = t => Uint8Array.from({ length: text.length * step }, (_, i) => i % step ? 0 : t.charCodeAt(i / step) || 0);
    const old = encode(text), now = encode(value);
    for (let at = bytes.indexOf(old[0]); at >= 0; at = bytes.indexOf(old[0], at + 1)) {
      if (!old.every((x, i) => bytes[at + i] === x)) continue;
      bytes.set(now, at);
      count++;
    }
  }
  return count;
}

const mib = bytes => `${(bytes / (1 << 20)).toFixed(2)} MiB`;

// image: pack.link.images[name]; objects: [Uint8Array], the parts of objects.bin; picked: Set of feature ids, complete
// (select.js); marker: { text, encodings, value }, value is the build id. Returns the card file.
export function linkImage(image, objects, picked, { marker } = {}) {
  picked = withServices(image, new Set(picked));
  const units = chooseUnits(image, objects, picked), { on, empty, zero } = selection(image, picked);
  const { address, code, record, imageSize, memorySize } = layout(units, empty.size ? image.empty.size : 0);
  const limit = image.limit;
  if (limit && memorySize > limit.memory) throw new Error(`too large: ${mib(memorySize)} of memory, ${mib(limit.memory)} allowed`);

  // Where every symbol is: { at, thumb }. The lowest bit of a function's value says that it is Thumb code.
  const place = (object, { section, type, value }) => {
    const thumb = type === FUNCTION ? value & 1 : 0;
    return { at: address.get(object.sections[section]) + value - thumb, thumb };
  };
  const known = new Map();
  for (const { object } of units) for (const [name, symbol] of object.defined) {
    if (!known.has(name) || symbol.bind !== WEAK) known.set(name, place(object, symbol));
  }
  for (const id of empty) known.set(id, { at: record });
  known.set('__module_base', { at: 0 }).set('__image_end', { at: imageSize }).set('__memory_end', { at: memorySize });

  const bytes = new Uint8Array(imageSize), view = new DataView(bytes.buffer), pointers = [];
  bytes.fill(0xd4, ...code);   // gaps between functions trap
  for (const { object } of units) for (const s of object.sections) {
    if (address.has(s) && s.type !== NOBITS) bytes.set(object.bytes.subarray(s.offset, s.offset + s.size), address.get(s));
  }
  for (const { name, object } of units) for (const s of object.sections) if (address.has(s)) for (const r of s.relocations) {
    const at = address.get(s) + r.at, symbol = object.symbols[r.symbol];
    const target = symbol.bind ? known.get(symbol.name) : place(object, symbol);
    const problem = text => new Error(`${name}, ${s.name}+${r.at}: ${text}`);
    if (r.at + 4 > s.size || s.type === NOBITS) throw problem('relocation outside the section');
    if (r.kind === ABS32) {
      if (at % 4) throw problem('pointer is not aligned');
      if (!target && zero.has(symbol.name)) {
        view.setUint32(at, 0, true);   // null, so the camera must not add the load address
        continue;
      }
      const value = target.at + view.getInt32(at, true);
      if (value < 0 || value >= memorySize) throw problem(`pointer to ${symbol.name} is outside the module`);
      view.setUint32(at, value | target.thumb, true);
      pointers.push(at);
    } else if (!target) throw problem(`${symbol.name} is left out`);
    else if (r.kind === REL32) view.setInt32(at, (target.at + view.getInt32(at, true) | target.thumb) - at, true);
    else if (r.kind === THM_CALL || r.kind === THM_JUMP24) {
      if (!branch(view, at, target.at)) throw problem(`${symbol.name} is too far away`);
    } else throw problem(`relocation type ${r.kind} is not supported`);
  }
  pointers.sort((a, b) => a - b);

  if (marker && !stamp(bytes, marker) && image.marked && !on('ALL')) throw new Error('the version string has no place for the build id');
  const entry = known.get(image.entry);
  if (!entry?.thumb || entry.at >= imageSize) throw new Error(`no entry ${image.entry}`);
  const file = new Uint8Array(HEADER + imageSize + 4 * pointers.length), out = new DataView(file.buffer);
  if (limit && file.length > limit.file) throw new Error(`too large: file of ${mib(file.length)}, ${mib(limit.file)} allowed`);
  if (limit?.staged && memorySize + up(file.length, 64) > limit.memory) {
    throw new Error(`too large: ${mib(memorySize + up(file.length, 64))} while loading, ${mib(limit.memory)} allowed`);
  }
  file.set([...image.magic].map(c => c.charCodeAt()));
  [FORMAT, image.target, file.length, imageSize, memorySize - imageSize, entry.at, pointers.length]
    .forEach((x, i) => out.setUint32(4 + 4 * i, x, true));
  file.set(bytes, HEADER);
  pointers.forEach((at, i) => out.setUint32(HEADER + imageSize + 4 * i, at, true));
  out.setUint32(32, crc32(file), true);
  return file;
}
