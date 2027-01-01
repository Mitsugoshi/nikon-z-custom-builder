#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Packs a page, its code, the texts and its data into ONE html file that needs no network.

    python3 tools/make_single.py -o nikon-z-custom-builder.html [--home https://example.org/] [--packs z7ii-upstream,z7]
    python3 tools/make_single.py --page z7-host -o nikon-z-custom-builder-z7-host.html [--home https://example.org/]

--page   "index" with the packs, or "z7-host", which makes the camera host for the Z 7
--home   address of the published pages; "Copy link", BUILD.TXT and the links from one page to the other then point there
--packs  only these cameras, for a smaller file (index)
--data   folder that holds packs/ (default: this repository)
"""
import argparse, base64, gzip, json, posixpath, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POLICY = ("default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; "
          "font-src data:; img-src data:; base-uri 'none'; form-action 'none'")
BOOT = '''
const NCB_DATA = new Map([...document.querySelectorAll('script[data-path]')].map(s => [s.dataset.path, s]));
globalThis.NCB_SINGLE = {
  home: %s,
  async read(path) {
    const s = NCB_DATA.get(path);
    if (!s) throw Object.assign(new Error(path), { code: 'load', detail: path });
    if (s.type === 'application/json') return new TextEncoder().encode(s.textContent);
    const text = atob(s.textContent), out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
    return out;
  },
  worker() {
    const code = ['ncb-core', 'ncb-worker'].map(id => document.getElementById(id).textContent).join('\\n');
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), w = new Worker(url);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return w;
  },
};
'''


def ident(path):
    return 'm_' + re.sub(r'\W', '_', path)


def convert(path, seen, out):
    """Turns one ES module and what it imports into plain functions, in the order they are needed."""
    if path in seen:
        return
    seen.add(path)
    code, names = (ROOT / path).read_text('utf-8'), []

    def importing(m):
        other = posixpath.normpath(posixpath.join(posixpath.dirname(path), m[2]))
        convert(other, seen, out)
        wanted = re.sub(r'(\w+)\s+as\s+(\w+)', r'\1: \2', m[1])
        return f'const {{{wanted}}} = {ident(other)};'

    def exporting(m):
        names.append(m[2])
        return m[1] + m[2]

    def listed(m):
        names.extend(re.sub(r'(\w+)\s+as\s+(\w+)', r'\2: \1', x.strip()) for x in m[1].split(',') if x.strip())
        return ''
    code = re.sub(r"^import\s*\{([^}]*)\}\s*from\s*['\"]([^'\"]+)['\"];?", importing, code, flags=re.M)
    code = re.sub(r'^export\s*\{([^}]*)\};?', listed, code, flags=re.M)
    code = re.sub(r'^export\s+((?:async\s+)?(?:function\*?|class|const|let)\s+)(\w+)', exporting, code, flags=re.M)
    left = re.search(r'^\s*(import|export)\b(?!\s*\().*', code, re.M)
    if left:
        sys.exit(f'{path}: cannot pack this line: {left[0].strip()}')
    out.append(f"const {ident(path)} = (() => {{\n'use strict';\n{code}\nreturn {{ {', '.join(names)} }};\n}})();")


def script(text, **attrs):
    text = re.sub(r'</(script)', r'<\\/\1', text, flags=re.I).replace('<!--', '<\\!--')
    return '<script{}>{}</script>'.format(''.join(f' {k.replace("_", "-")}="{v}"' for k, v in attrs.items()), text)


def pack_files(pack):
    for f in pack.get('official', {}).values():
        yield f['file']
    for f in pack.get('card', []):
        yield f['file']
    if pack.get('prebuilt'):
        yield from (f['file'] for f in pack['prebuilt']['files'].values())
    if pack.get('link'):
        yield pack['link']['objects']


def as_json(path, value):
    text = json.dumps(value, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
    return f'<script type="application/json" data-path="{path}">{text}</script>'


def packs(root, only):
    index = json.loads((root / 'packs/index.json').read_text('utf-8'))
    if only:
        unknown = set(only) - {p['id'] for p in index['packs']}
        if unknown:
            sys.exit('no such pack: ' + ', '.join(sorted(unknown)))
        index['packs'] = [p for p in index['packs'] if p['id'] in only]
    yield as_json('packs/index.json', index)
    for p in index['packs']:
        pack = json.loads((root / p['path'] / 'pack.json').read_text('utf-8'))
        yield as_json(p['path'] + 'pack.json', pack)
        yield as_json(p['path'] + 'texts.json', json.loads((root / p['path'] / 'texts.json').read_text('utf-8')))
        for name in dict.fromkeys(pack_files(pack)):
            raw = (root / p['path'] / name).read_bytes()
            small = raw if raw[:2] == b'\x1f\x8b' else gzip.compress(raw, 9, mtime=0)   # the page looks at the data, not at the name
            if len(raw) < len(small):
                small = raw
            yield f'<script type="text/plain" data-path="{p["path"]}{name}">{base64.b64encode(small).decode()}</script>'


def make(root, home, only, page='index'):
    seen, core, code, worker, file = set(), [], [], [], page + '.html'
    if page == 'index':
        for path in ('core/build.js', 'core/card.js', 'core/zip.js'):
            convert(path, seen, core)
        convert('core/worker.js', set(seen), worker)
        main, data = 'app.js', packs(root, only)
    else:
        recipe = 'packs/z7-tylermcm/host.json'
        main, data = page + '.js', [as_json(recipe, json.loads((root / recipe).read_text('utf-8')))]
    convert(main, seen, code)
    html = (ROOT / file).read_text('utf-8')

    def swap(pattern, new):
        nonlocal html
        html, n = re.subn(pattern, lambda m: new, html, count=1)
        if n != 1:
            sys.exit(f'{file} has changed, not found: {pattern}')
    swap(r'(?<=http-equiv="Content-Security-Policy" content=")[^"]*', POLICY)
    style = re.sub(r'url\((fonts/[\w.-]+)\)', lambda m: 'url(data:font/woff2;base64,' + base64.b64encode((ROOT / m[1]).read_bytes()).decode() + ')',
                   (ROOT / 'style.css').read_text('utf-8'))
    swap(r'<link rel="stylesheet"[^>]*>', '<style>\n' + style + '</style>')
    swap(f'<script type="module" src="{main}"></script>\n', '')
    scripts = [*data, script('\n'.join(core), id='ncb-core'), script('\n'.join(worker), id='ncb-worker', type='text/plain'),
               script(BOOT % json.dumps(home or None)), script('\n'.join(code))]
    swap(r'</body>', '\n'.join(scripts) + '\n</body>')
    return html


if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('-o', '--output', default='nikon-z-custom-builder.html')
    a.add_argument('--page', choices=['index', 'z7-host'], default='index')
    a.add_argument('--home', default='')
    a.add_argument('--packs', default='')
    a.add_argument('--data', type=Path, default=ROOT)
    o = a.parse_args()
    text = make(o.data, o.home, [x for x in o.packs.split(',') if x], o.page)
    Path(o.output).write_text(text, 'utf-8')
    print(f'{o.output}: {len(text.encode()) / 1e6:.1f} MB')
