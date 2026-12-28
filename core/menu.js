// SPDX-License-Identifier: MIT
// Numbers in the camera's Custom Settings (a13, d17 ...). They close up when a feature is left out, as the camera draws them.
//
// pack.menu, in the order of the camera's list:
//   { feature, group, after }  a row of its own behind Nikon's item number "after" of that group
//   { feature, group, item }   settings inside Nikon's own item number "item"
// pack.menuItems: how many items Nikon has in a group, { "d": 14 }

const own = (pack, picked, group) => (pack.menu ?? []).filter(r => r.group === group && r.after !== undefined && picked.has(r.feature));
const moved = (rows, item) => item + rows.filter(r => r.after < item).length;

// Map: feature id -> ["d17"]; only features that are in the selection. A feature with two rows has two numbers.
export function codes(pack, picked) {
  const out = new Map();
  for (const row of pack.menu ?? []) {
    if (!picked.has(row.feature)) continue;
    const rows = own(pack, picked, row.group);
    const n = row.item !== undefined ? moved(rows, row.item) : row.after + 1 + rows.indexOf(row);
    out.set(row.feature, [...out.get(row.feature) ?? [], row.group + n]);
  }
  return out;
}

// Nikon's own items that have another number than in Nikon's manual: [{ from: ["d3", "d14"], to: ["d4", "d15"] }]
export function shifted(pack, picked) {
  const out = [];
  for (const [group, last] of Object.entries(pack.menuItems ?? {})) {
    const rows = own(pack, picked, group);
    let run = null;
    for (let n = 1; n <= last; n++) {
      const by = moved(rows, n) - n;
      if (run && run.by === by) { run.from[1] = group + n; run.to[1] = group + (n + by); }
      else if (by) out.push(run = { by, from: [group + n, group + n], to: [group + (n + by), group + (n + by)] });
      else run = null;
    }
  }
  return out.map(({ from, to }) => ({ from, to }));
}

// "Custom Settings {id}[ and {other}]" -> "Custom Settings d17". {id:2} is the second row of a feature. A number that does
// not exist in the selection goes away with the space before it, a part in [ ] goes away with its number.
export function place(text, numbers) {
  const put = (part, whole) => {
    let gone = false;
    const s = part.replace(/ ?\{(\w+)(?::(\d))?\}/g, (m, id, i) => {
      const code = numbers.get(id)?.[(i ?? 1) - 1];
      gone ||= !code;
      return code ? m.replace(/\{.*\}/, code) : '';
    });
    return whole && gone ? '' : s;
  };
  return text.split(/(\[[^\]]*\])/).map(p => p.startsWith('[') ? put(p.slice(1, -1), true) : put(p, false)).join('');
}
