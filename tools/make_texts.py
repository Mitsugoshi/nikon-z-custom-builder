#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Collect names, descriptions, guides, limits and pictures of a camera project for packs/<id>/texts.json.

    make_texts.py SOURCE_TREE --map tools/feature_map/z7ii.json [--map more.json]
                  --commit <40 hex> --repo owner/name --out packs/<id>/texts.json [--strict]

All texts are copied from the project's own documents. The map only points at them: a README row, a guide, a
heading, or a search string that must still exist. A later --map changes or adds entries of the earlier ones.

Exit code 0: written (read the report). 1: written, but texts were lost and --strict was given.
2: nothing written, the documents no longer have the expected form.

Map, top level
    docs      folder of the guides ("docs")
    ids       "path.py:NAME" of a dict or list with all feature ids, or absent: the map's own features
    tables    one feature table per language: file, section, columns, minimum number of rows
    groups    README category -> group id
    groupList groups in the wanted order, for projects without feature tables: {id, en, zh}
    langs     languages of the guides ["en", "zh"], also possible per feature
    core      README rows that are always built in and have no feature id
    parts     ids that are not features but shared parts, with a text of our own: {id: {name: {en, zh}, text: {en, zh}}}
    where     short names for menu places, {en, zh}
    drop      sentences that are not for camera owners, regular expressions per language
    headings  sections that are never used, regular expression
Map, per feature ("..." = search string for whole sentences; "A >> B" = sentence with B in the paragraph with A;
"=..." = exactly these words, "Label: =..." with own words before them)
    row       title of the README row                name     {en, zh} when no row gives it
    summary   [file, "en", "zh", more of these three] instead of the row
    zh        own short translation of the summary
    guide     guide file, or "file#anchor"           sec      {en: [heading], zh: [heading]} parts to use
    tables    true: option tables become list items  max      {en, zh} characters
    cut       ["..."] paragraphs to leave out        skip     ["..."] sentences to leave out
    about     [[file, "en", "zh"]] chosen sentences instead of the guide's parts, or false
    warn      [[file, "en", "zh"]]                   state    [state, file, "en", "zh", more of these three]
    where     key or {en, zh}, or [key or {en, zh}, file, "proof"]
    images    ["name.jpg" or ["name.jpg", "alt"]], the whole path for a picture that no guide shows
    group     group id when no row gives it
"""
import argparse, ast, difflib, json, os, re, sys
from pathlib import Path
from urllib.parse import quote as urlquote

LANGS = ('en', 'zh')
LIMIT = {'en': 850, 'zh': 440}   # characters of "about", whole paragraphs
SUMMARY = {'en': 175, 'zh': 90}   # longer summaries keep their first sentences
IMAGES = 4
STATES = ('camera', 'partly', 'offline', 'unknown')

CJK = r'\u3000-\u303f\u3400-\u9fff\uff00-\uffef'
IMAGE = re.compile(r'!\[([^\]]*)\]\(([^)\s]+)\)|<img\b[^>]*?>')
LINK = re.compile(r'\[([^\]]*)\]\([^)]*\)')
# links after the end of the last sentence: "See more. [Guide](x) · [Photos](y)"
TAIL = re.compile(r'(?<=[.!?。！？])\s*(?:[·•|]?\s*\[[^\]]*\]\([^)]*\)[\s·•|]*[.。]?)+\s*$')
SPLIT = {'en': re.compile(r'(?<=[.!?])["”)]?\s+(?=[A-Z0-9“"(*])'), 'zh': re.compile(r'(?<=[。！？])\s*')}


class Shape(Exception):
    """The documents no longer have the expected form."""


def slug(heading):
    h = re.sub(r'[*`]', '', LINK.sub(r'\1', heading)).strip().lower()
    return re.sub(r'[^\w\- ]', '', h).replace(' ', '-')


def plain(text):
    """Markdown -> plain text on one line."""
    t = LINK.sub(r'\1', IMAGE.sub('', text))
    t = re.sub(r'<br\s*/?>', ' ', t)
    t = re.sub(r'</?[a-zA-Z][^<>]*>', '', t)
    t = t.replace('**', '').replace('`', '').replace('~~', '').replace('\\|', '|')
    t = re.sub(r'(?<!\w)\*(\S[^*]*?)\*(?!\w)', r'\1', t)
    t = re.sub(r'\s+', ' ', t).strip()
    return re.sub(rf'(?<=[{CJK}]) (?=[{CJK}])', '', t)


def language(text):
    """'en', 'zh', or 'both' for a paragraph with sentences in both languages."""
    t = re.sub(r'`[^`]*`|\]\([^)]*\)', '', text)
    chinese = len(re.findall(rf'[{CJK}]', t))
    words = len(re.findall(r'[A-Za-z]{2,}', t))
    if not chinese:
        return 'en'
    if re.search(r'[。；，]', t) or chinese >= words:
        return 'both' if words > 6 and re.search(r'[。！？] +(?=[A-Z][a-z]+ )', t) else 'zh'
    return 'en'


def sentences(text, lang):
    cut = [0] + [m.end() for m in SPLIT[lang].finditer(text)] + [len(text)]
    return [text[a:b].strip() for a, b in zip(cut, cut[1:]) if text[a:b].strip()]


def join(parts, lang):
    return ('' if lang == 'zh' else ' ').join(parts)


class Doc:
    """A Markdown file as paragraphs, list items and tables, each with its headings."""

    def __init__(self, path):
        self.text = path.read_text(encoding='utf-8')
        self.lines = self.text.splitlines()
        self.blocks, self.headings, self.images = [], [], []
        path_now, buf, kind, start, fence = [], [], 'p', 0, False

        def flush():
            if buf:
                t = '\n'.join(buf).strip()
                self.blocks.append({'line': start, 'kind': kind, 'path': [h for _, h in path_now], 'text': t,
                                    'lang': language(IMAGE.sub('', t))})
                buf.clear()
        for n, line in enumerate(self.lines, 1):
            if line.lstrip().startswith('```'):
                flush()
                fence = not fence
                continue
            if fence:
                continue
            head = re.match(r'^(#{1,6}) +(.*?)\s*$', line)
            if head:
                flush()
                depth = len(head[1])
                path_now[:] = [p for p in path_now if p[0] < depth] + [(depth, head[2])]
                self.headings.append(head[2])
                continue
            for m in IMAGE.finditer(line):
                tag = m[0]
                src = m[2] or (re.search(r'src="([^"]+)"', tag) or [None, None])[1]
                alt = m[1] or (re.search(r'alt="([^"]*)"', tag) or [None, ''])[1]
                if src:
                    self.images.append((src, alt.strip(), [h for _, h in path_now]))
            if not line.strip():
                flush()
                continue
            k = 'table' if line.startswith('|') else 'li' if re.match(r'^\s*([-*]|\d+\.) ', line) else 'p'
            if k == 'p' and line.startswith('>'):
                line = line.lstrip('> ')
            if buf and kind == 'li' and k == 'p':
                buf.append(line)
                continue
            if buf and (k != kind or k == 'li'):
                flush()
            if not buf:
                start, kind = n, k
            buf.append(line)
        flush()


def cells(row):
    return [c.strip() for c in re.split(r'(?<!\\)\|', row.strip().strip('|'))]


def half(text, lang):
    """The part in one language of a table cell like "Off / 关闭"."""
    parts = re.split(r'\s[/·]\s', text)
    langs = [language(p) for p in parts]
    return ' / '.join(p for p, k in zip(parts, langs) if k == lang) if len(set(langs)) > 1 else text


def option(head, row, lang):
    """A row of an option table as one line: "Volume: 1–5; default 5"."""
    out = []
    for h, c in zip(head[1:], row[1:]):
        if not c:
            continue
        if h.lower().startswith('default') or h.startswith('默认'):
            out.append(f'default {c}' if lang == 'en' else f'默认 {c}')
        else:
            out.append(f'{h} {c}' if len(head) > 2 and h.isascii() and len(h) < 5 else c)
    return f"{row[0]}: {('; ' if lang == 'en' else '；').join(out)}"


def merge(maps):
    """Later maps change single keys of a feature; "skip" and the "drop" lists are added up."""
    out = {}
    for m in maps:
        for k, v in m.items():
            if k == 'features':
                have = out.setdefault(k, {})
                for i, f in v.items():
                    old = have.get(i, {})
                    have[i] = {**old, **f}
                    if 'skip' in old and 'skip' in f:
                        have[i]['skip'] = old['skip'] + f['skip']
            elif isinstance(v, dict) and isinstance(out.get(k), dict):
                out[k] = {**out[k], **{a: (out[k][a] + b if isinstance(b, list) and isinstance(out[k].get(a), list) else b)
                                       for a, b in v.items()}}
            else:
                out[k] = v
    return out


class Texts:
    def __init__(self, root, conf, repo, commit):
        self.root, self.conf, self.repo, self.commit = root, conf, repo, commit
        self.docs, self.lost, self.notes, self.guessed = {}, [], [], set()
        self.dropped = {k: [re.compile(x) for x in conf.get('drop', {}).get(k, [])] for k in LANGS}
        self.no_heading = re.compile(conf.get('headings', '(?!)'), re.I)
        self.rows, self.groups = [], []
        self.words = json.loads((Path(__file__).resolve().parent / 'translations.json').read_text(encoding='utf-8'))
        self.read_tables()

    # --- files
    def path(self, name):
        inner = f"{self.conf.get('docs', 'docs')}/{name}"
        return inner if (self.root / inner).exists() else name

    def doc(self, name):
        p = self.path(name)
        if p not in self.docs:
            f = self.root / p
            if not f.is_file():
                self.lose(f'file missing: {name}')
            self.docs[p] = Doc(f) if f.is_file() else None
        return self.docs[p]

    def lose(self, text):
        if text not in self.lost:
            self.lost.append(text)

    # --- README tables
    def table(self, spec):
        doc = self.doc(spec['file'])
        if not doc:
            raise Shape(f"{spec['file']} is missing")
        rows, section, group, head, seen = [], None, None, None, 0
        for n, line in enumerate(doc.lines, 1):
            h = re.match(r'^(#{2,3}) +(.*?)\s*$', line)
            if h:
                section, group, head = (h[2], None, None) if len(h[1]) == 2 else (section, h[2], None)
            if section != spec['section'] or not line.startswith('|') or not group:
                continue
            c = cells(line)
            if head is None:
                head = [plain(x) for x in c]
                if head != spec['columns']:
                    raise Shape(f"{spec['file']}:{n}: table columns are {head}, expected {spec['columns']}")
                seen += 1
                continue
            if re.fullmatch(r'[\s:|-]+', line):
                continue
            if len(c) != len(head):
                raise Shape(f"{spec['file']}:{n}: {len(c)} cells, expected {len(head)}")
            link = LINK.search(c[0])
            url = re.search(r'\]\(([^)]*)\)', c[0])
            rows.append({'title': plain(link[1] if link else c[0]), 'link': url[1] if url else None,
                         'text': plain(TAIL.sub('', c[1])), 'group': group, 'line': n})
        if len(rows) < spec['rows']:
            raise Shape(f"{spec['file']}: {len(rows)} feature rows in \"{spec['section']}\", expected at least {spec['rows']}")
        return rows

    def read_tables(self):
        spec = {t['lang']: t for t in self.conf.get('tables', [])}
        for g in self.conf.get('groupList', []):
            self.groups.append({'id': g['id'], 'name': {k: g[k] for k in LANGS if g.get(k)}})
        if not spec:
            return
        t = {k: self.table(s) for k, s in spec.items()}
        ids = self.conf.get('groups', {})
        for e, z in self.pairs(t, spec):
            gid = ids.get(e['group']) or slug(e['group'])
            if e['group'] not in ids:
                self.notes.append(f"new README category: {e['group']}")
                ids[e['group']] = gid
            if gid not in [g['id'] for g in self.groups]:
                self.groups.append({'id': gid, 'name': {'en': e['group'], 'zh': z['group']}})
            self.rows.append({'en': e, 'zh': z, 'group': gid})

    def pairs(self, t, spec):
        """English and Chinese rows with the same links. A row that only one README has is reported and not used."""
        links = {k: [(r['link'] or '').split('#')[0] for r in t[k]] for k in LANGS}
        for kind, a, b, c, d in difflib.SequenceMatcher(None, links['en'], links['zh'], False).get_opcodes():
            if kind == 'replace':
                raise Shape(f"README rows do not line up: {spec['en']['file']}:{t['en'][a]['line']} and {spec['zh']['file']}:{t['zh'][c]['line']}")
            for k, r in [('en', r) for r in t['en'][a:b]] + [('zh', r) for r in t['zh'][c:d]] if kind != 'equal' else []:
                self.notes.append(f"README row only in {spec[k]['file']}: {r['title']}")
            if kind == 'equal':
                yield from zip(t['en'][a:b], t['zh'][c:d])

    def row(self, title):
        return next((r for r in self.rows if r['en']['title'] == title), None)

    # --- searching
    def quote(self, name, find, lang, what):
        """The whole sentence(s) with the search string, as plain text. "README" is the README of that language."""
        if name == 'README':
            name = next(t['file'] for t in self.conf['tables'] if t['lang'] == lang)
        doc = self.doc(name)
        exact = re.match(r'(.* )?=(?=\S)(.*)', find)
        label, find = (re.sub('： $', '：', exact[1] or ''), exact[2]) if exact else ('', find)
        near, _, want = find.rpartition(' >> ')
        for b in doc.blocks if doc else []:
            whole = self.tidy(b)
            if near and near not in whole:
                continue
            rows = [whole]
            if b['kind'] == 'table':
                rows = [' '.join(cells(r)[1:] or [r]) for r in whole.split('\n') if near in r]
            for t in rows:
                at = t.find(want, t.find(near) + len(near)) if near and near in t else -1
                at = t.find(want) if at < 0 else at
                if at < 0:
                    continue
                if exact:
                    first = want[0] if label or want[1:2].isdigit() else want[0].upper()
                    return label + first + want[1:] + ('' if want[-1] in '.!?。！？' else '.' if lang == 'en' else '。')
                pos, out = 0, []
                for s in sentences(t, lang):
                    a = t.index(s, pos)
                    pos = a + len(s)
                    if a < at + len(want) and pos > at:
                        out.append(s)
                return join(out, lang)
        self.lose(f'{what}: "{find[:70]}" not found in {name}')
        return None

    @staticmethod
    def tidy(block):
        if block['kind'] == 'table':
            return '\n'.join(plain(r) for r in block['text'].split('\n'))
        return re.sub(r'^([-*]|\d+\.) +', '', plain(TAIL.sub('', re.sub(r'\s*\n\s*', ' ', block['text']))))

    # --- parts of a feature
    def about(self, i, f, lang, used):
        """Paragraphs of the guide until the limit, without sentences that are shown elsewhere ("used")."""
        name, _, anchor = f['guide'].partition('#')
        doc = self.doc(name)
        if not doc:
            return []
        whole = plain(doc.text.replace('\n', ' '))
        for x in f.get('skip', []):
            if x not in whole:
                note = f'{i}: "{x}" is left out by the map but no longer in {name}'
                self.notes.append(note) if note not in self.notes else None
        want = f.get('sec', {}).get(lang) or []
        for h in want:
            if not any(x.startswith(h) for x in doc.headings):
                self.lose(f'{i}: heading "{h}" not found in {name}')
        if not want and lang == 'en' and 'English' in doc.headings:
            want = ['English']
        limit = f.get('max', {}).get(lang) or LIMIT[lang]
        out, size, last = [], 0, None
        for b in doc.blocks:
            path = b['path']
            inside = [n for n, h in enumerate(path) if any(h.startswith(w) for w in want)]
            if b['lang'] != lang and b['kind'] != 'table' or want and not inside:
                continue
            # a section named in the map is used even if its heading is on the "never" list
            if any(self.no_heading.search(h) and not any(h.startswith(w) for w in f.get('sec', {}).get(lang) or []) for h in path):
                continue
            if b['kind'] == 'table':
                if not f.get('tables'):
                    continue
                rows = [[plain(half(c, lang)) for c in cells(r)] for r in b['text'].split('\n')]
                if len(set(rows[0]) - {''}) < 2 or language(' '.join(rows[0])) != lang:
                    continue
                parts = [('li', option(rows[0], r, lang)) for r in rows[2:] if any(r[1:])]
            else:
                parts = [(b['kind'], self.tidy(b))]
            for kind, text in parts:
                if any(c in text for c in f.get('cut', [])):
                    continue
                keep = [s for s in sentences(text, lang) if not any(r.search(s) for r in self.dropped[lang])
                        and not any(x in s for x in f.get('skip', [])) and not any(s in u for u in used)]
                text = join(keep, lang)
                if len(text) < (12 if lang == 'en' else 5) or not re.search(r'[.。!！:：;；)）]', text):
                    continue
                if size and size + len(text) > limit:
                    return out
                head = path[-1] if path and len(path) > (inside[0] + 1 if inside else 1) else None
                if head and head != last and language(head) == lang and out:
                    out.append({'k': 'h', 't': plain(head)})
                last = head
                out.append({'k': kind, 't': text})
                size += len(text)
        return out

    def pictures(self, i, f, title):
        if f.get('images') == []:
            return []
        name = f.get('guide', '').partition('#')[0]
        chosen = f.get('images')
        out, found = [], []
        for g in [name] + f.get('imagesFrom', []):
            doc = self.doc(g) if g else None
            base = os.path.dirname(self.path(g)) if g else ''
            for src, alt, path in doc.images if doc else []:
                if src.startswith('http'):
                    continue
                if not chosen and any(self.no_heading.search(h) for h in path):
                    continue
                found.append((os.path.normpath(os.path.join(base, src)), alt))
        for want in chosen or found:
            file, alt = want if isinstance(want, (list, tuple)) else (want, None)
            hit = next(((p, a) for p, a in found if p == file or p.endswith('/' + file)), None)
            if not hit and '/' in file and (self.root / file).is_file():
                hit = file, ''
            if not hit:
                self.lose(f'{i}: picture {file} not in {name}')
                continue
            p, alt = hit[0], alt or hit[1]
            if not (self.root / p).is_file():
                self.notes.append(f'{i}: the guide shows {p}, but the project has no such file')
                continue
            parts = [x.strip() for x in re.split(r'\s/\s', alt or '') if x.strip()]
            alt = plain(next((x for x in parts if language(x) == 'en'), parts[0] if parts else title))
            url = f'https://raw.githubusercontent.com/{self.repo}/{self.commit}/{urlquote(p)}'
            if url not in [x['url'] for x in out]:
                out.append({'url': url, 'alt': alt})
        if not chosen and len(out) > IMAGES:
            self.notes.append(f'{i}: {len(out)} pictures in the guide, first {IMAGES} used')
        return out[:IMAGES]

    def place(self, i, f):
        w = f['where']
        proof = None
        if isinstance(w, list):
            w, *proof = w
        if isinstance(w, str):
            if w not in self.conf.get('where', {}):
                self.lose(f'{i}: place "{w}" is not in the map')
                return None
            w = self.conf['where'][w]
        if proof:
            t = self.doc(proof[0]) if proof[0].endswith('.md') else None
            text = t.text if t else (self.root / proof[0]).read_text(encoding='utf-8') if (self.root / proof[0]).is_file() else ''
            if proof[1] not in text:
                self.lose(f'{i}: menu place, "{proof[1]}" not found in {proof[0]}')
                return None
        return {k: w[k] for k in LANGS if w.get(k)}

    def shorten(self, text, lang):
        parts = sentences(text, lang)
        parts = [s for s in parts if not any(r.search(s) for r in self.dropped[lang])] or parts
        while len(parts) > 1 and len(join(parts, lang)) > SUMMARY[lang]:
            parts.pop()
        return join(parts, lang)

    def guess(self, i):
        """README row and guide for an id the map does not know."""
        words = i.split('_', 1)[-1].split('_')
        used = {f.get('row') for f in self.conf['features'].values()} | self.guessed
        best = (0, None)
        for r in self.rows:
            e = r['en']
            if e['title'] in used:
                continue
            have = set(re.findall(r'[a-z0-9]+', f"{e['title']} {Path((e['link'] or '').split('#')[0]).stem}".lower()))
            score = len(set(words) & have) / len(words)
            best = max(best, (score, e['title']), key=lambda x: x[0])
        f = {'group': 'new'}
        if best[0] >= 0.6:
            f['row'] = best[1]
            link = (self.row(best[1])['en']['link'] or '').split('#')[0]
            if link.startswith(self.conf.get('docs', 'docs') + '/'):
                f['guide'] = link.split('/', 1)[1]
        return f

    def feature(self, i):
        f = self.conf['features'].get(i)
        if f is None:
            f = self.guess(i)
            self.guessed.add(f.get('row'))
            self.notes.append(f"new feature {i}: {'README row ' + repr(f['row']) if 'row' in f else 'no README row found'}")
            if not any(g['id'] == 'new' for g in self.groups):
                self.groups.append({'id': 'new', 'name': {'en': 'New', 'zh': '新增'}})
        r = self.row(f['row']) if f.get('row') else None
        if f.get('row') and not r:
            self.lose(f'{i}: README row "{f["row"]}" not found')
        out = {'group': f.get('group') or (r['group'] if r else 'new')}
        name = f.get('name') or (r and {k: r[k]['title'] for k in LANGS}) or {'en': i.split('_', 1)[-1].replace('_', ' ').capitalize()}
        out['name'] = {k: name[k] for k in LANGS if name.get(k)}
        summary = {}
        if f.get('summary'):
            for n in range(0, len(f['summary']), 3):
                for k, s in zip(LANGS, f['summary'][n + 1:n + 3]):
                    if s:
                        summary[k] = self.quote(f['summary'][n], s, k, f'{i}: summary')
        elif r:
            summary = {k: r[k]['text'] for k in LANGS}
        if f.get('zh'):
            summary['zh'] = f['zh']
        out['summary'] = {k: self.shorten(v, k) for k, v in summary.items() if v}
        if f.get('zh') or f.get('zhBy'):
            out['zhBy'] = 'builder'
        out['about'] = {}
        out['warnings'] = {k: [] for k in LANGS}
        for file, *finds in f.get('warn', []):
            for k, s in zip(LANGS, finds):
                q = s and self.quote(file, s, k, f'{i}: warning')
                if q:
                    out['warnings'][k].append(q)
        state, *src = f.get('state', ['unknown'])
        if state not in STATES:
            raise Shape(f'{i}: state {state}')
        out['state'], out['stateNote'] = state, {}
        for n in range(0, len(src), 3):
            for k, s in zip(LANGS, src[n + 1:n + 3]):
                q = s and self.quote(src[n], s, k, f'{i}: state')
                if q:
                    old = out['stateNote'].get(k)
                    end = '' if not old or old[-1] in '.。' else '.' if k == 'en' else '。'
                    out['stateNote'][k] = join([old + end, q], k) if old else q
        if src and not out['stateNote']:
            out['state'] = 'unknown'   # the words that proved it are gone
        for k in LANGS:
            used = [out['summary'].get(k, ''), out['stateNote'].get(k, '')] + out['warnings'][k]
            chosen, n = f.get('about', True), LANGS.index(k)
            if isinstance(chosen, list):
                found = [self.quote(file, s[n], k, f'{i}: about') for file, *s in chosen if s[n:] and s[n]]
                out['about'][k] = [{'k': 'p', 't': q} for q in found if q]
            else:
                out['about'][k] = self.about(i, f, k, used) if f.get('guide') and chosen else []
        if f.get('where'):
            w = self.place(i, f)
            if w:
                out['where'] = w
        if f.get('guide'):
            file, _, anchor = f['guide'].partition('#')
            if self.doc(file):
                url = f'https://github.com/{self.repo}/blob/{self.commit}/{urlquote(self.path(file))}'
                heads = [slug(h) for h in self.doc(file).headings]
                if anchor and anchor not in heads:
                    self.lose(f'{i}: heading #{anchor} not in {file}')
                    anchor = ''
                anchor = anchor or ('english' if 'english' in heads else '')
                out['guide'] = url + ('#' + anchor if anchor else '')
                if anchor == 'english':
                    out['guideZh'] = url
        out['images'] = self.pictures(i, f, out['name']['en'])
        self.translate(i, out)
        for k in LANGS:
            if not out['summary'].get(k):
                self.lose(f'{i}: no summary in "{k}"')
            if f.get('guide') and f.get('about', True) and not out['about'][k] and k in f.get('langs', self.conf.get('langs', LANGS)):
                self.lose(f'{i}: nothing left of the guide in "{k}"')
        return out

    def translate(self, i, out):
        """Texts that the project has in one language only, from tools/translations.json: {"zh": {English: Chinese}, "en": {Chinese: English}}."""
        own = []
        for to, frm in (('zh', 'en'), ('en', 'zh')):
            for key in ('summary', 'stateNote', 'about', 'warnings'):
                src = out[key].get(frm)
                if not src or out[key].get(to):
                    continue
                items = [src] if isinstance(src, str) else [x['t'] if key == 'about' else x for x in src]
                new = [self.words.get(to, {}).get(t) for t in items]
                if None in new:   # all or nothing: half a text in the other language helps nobody
                    self.notes.append(f'{i}: {key} is not in "{to}": ' + items[new.index(None)][:60])
                    continue
                out[key][to] = new[0] if isinstance(src, str) else [{**x, 't': t} for x, t in zip(src, new)] if key == 'about' else new
                own.append(f'{key}.{to}')
        for x in out['images']:
            zh = self.words.get('zh', {}).get(x['alt'])
            if zh:
                x['alt'] = {'en': x['alt'], 'zh': zh}
            elif language(x['alt']) == 'en':
                self.notes.append(f"{i}: caption is not in \"zh\": {x['alt'][:60]}")
        if own:
            out['translated'] = own

    def ids(self):
        src = self.conf.get('ids')
        if not src:
            return list(self.conf['features'])
        file, _, var = src.partition(':')
        for n in ast.parse((self.root / file).read_text(encoding='utf-8')).body:
            if isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == var:
                return list(ast.literal_eval(n.value))
        raise Shape(f'{var} not found in {file}')

    def build(self):
        parts = self.conf.get('parts', {})
        ids = self.ids()
        for i in parts:
            if i not in ids:
                self.lose(f'{i}: in the parts of the map but no longer in the project')
        ids = [i for i in ids if i not in parts]
        features = {i: self.feature(i) for i in ids}
        for i in self.conf['features']:
            if i not in features:
                self.lose(f'{i}: in the map but no longer in the project')
        used = {f.get('row') for f in self.conf['features'].values()} | set(self.conf.get('core', [])) | self.guessed
        used |= {t for f in self.conf['features'].values() for t in f.get('rows', [])}
        for r in self.rows:
            if r['en']['title'] not in used:
                self.notes.append(f"README row without a feature: {r['en']['title']}")
        for t in self.conf.get('core', []):
            if self.rows and not self.row(t):
                self.lose(f'README row "{t}" (built in) not found')
        have = {f['group'] for f in features.values()}
        return {'format': 1, 'groups': [g for g in self.groups if g['id'] in have], 'features': features, **({'parts': parts} if parts else {})}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('tree', type=Path)
    ap.add_argument('--map', action='append', required=True, type=Path)
    ap.add_argument('--commit', required=True)
    ap.add_argument('--repo', required=True)
    ap.add_argument('--out', required=True, type=Path)
    ap.add_argument('--strict', action='store_true', help='exit code 1 when texts were lost')
    a = ap.parse_args()
    if not re.fullmatch(r'[0-9a-f]{40}', a.commit) or not re.fullmatch(r'[\w.-]+/[\w.-]+', a.repo):
        ap.error('--commit needs 40 hex digits and --repo owner/name')
    try:
        t = Texts(a.tree, merge([json.loads(m.read_text(encoding='utf-8')) for m in a.map]), a.repo, a.commit)
        data = t.build()
    except Shape as e:
        print(f'ERROR: {e}\nNothing written. Compare the document with the map.', file=sys.stderr)
        return 2
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    f = data['features'].values()
    print(f"{a.out}: {len(f)} features, {len(data['groups'])} groups, {sum(len(x['images']) for x in f)} pictures, "
          f"{a.out.stat().st_size} bytes; states " + ', '.join(f"{s} {sum(x['state'] == s for x in f)}" for s in STATES))
    for n in t.notes:
        print('NOTE:', n)
    for n in t.lost:
        print('LOST:', n)
    print(f'{len(t.lost)} lost, {len(t.notes)} notes')
    return 1 if t.lost and a.strict else 0


if __name__ == '__main__':
    sys.exit(main())
