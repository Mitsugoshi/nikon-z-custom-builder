#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Makes packs/z6ii-cinematic: every allowed selection for the Nikon Z 6II, compiled once.

    python3 tools/make_pack_z6ii.py SOURCE_TREE --work FOLDER [--clang clang-19] [--jobs 3] [--repeat 6]

SOURCE_TREE  xioi/z6ii-cinematic at COMMIT. It is copied, never changed.
FOLDER       copy of the sources and finished modules. A second run goes on where the first one stopped.
CLANG        clang 19 with ARM support. arm-none-eabi-ld (GNU binutils) must be in the PATH.

The sources are not changed. Each selection is one call of the project's own build script with its own switches. With
everything of the project's release file on, the page gives out that file itself (release/Z62APP.BIN of the commit). The same
selection compiled here must have the same switches, the same names inside and nearly the same size; it cannot be the same
byte for byte, because the project used Apple's clang 17, which is not to be had here.
"""
import argparse, gzip, hashlib, itertools, json, os, shutil, struct, subprocess, sys, zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

REPO = Path(__file__).resolve().parents[1]
PACK = REPO / 'packs/z6ii-cinematic'
PROJECT = 'xioi/z6ii-cinematic'
COMMIT = '0ca27cdc689d5875c5521f77e4b9cd2845a3da51'
VERSION = '2026-12-30'      # day of the release file; newer than the tag v0.9.0
OFFICIAL = '98296a163f6f9918ce3323c46d6354d518a2e87dcd677c5a53e385604697f142'   # release/Z62APP.BIN
CLANG_VERSION = '19.'
BLOB = f'https://github.com/{PROJECT}/blob/{COMMIT}/'

# The RAW switches and values of the project's profile "release" (feature_table.py), without the features around them.
RAW = ('--raw12-video --raw12-video-source-trace --raw12-video-queue-trace --raw12-video-direct-write --raw12-video-advance2 '
       '--raw12-video-direct-source --raw12-video-uhd-9mb --raw12-video-mxic-window --raw12-video-mxic-test '
       '--raw12-hook-priority 8 --raw12-hook-core 1 --raw12-card-priority 10 --raw12-card-core 2').split()
CFG = {'settings': ['Z62MOD.CFG']}
NOT_IN_FILE = {'default': False}
# What depends on the other picked features, found by reading the code. The project's own warnings are in texts.json.
RAW_NOTE = {'en': '4K RAW video is not supported yet, the author says. Do not record in 4K while RAW video is switched on. Without Longer movie recording, RAW clips also stop after 29 min 59 s. If you leave RAW video out, the Setup Menu shows “Module config: ready” in its place. That row does nothing.',
            'zh': '据作者说明，目前尚不支持 4K RAW 视频。开启 RAW 视频时，请勿使用 4K 录制。未选入「解除录像时长限制」时，RAW 视频同样会在 29 分 59 秒停止。不选 RAW 视频时，设定菜单中的对应位置显示“Module config: ready”，该行没有作用。'}
FOCAL_NOTE = {'en': 'With OpenGate video: switch Focal length on before you select an OpenGate mode. If no reading appears, turn the camera off and on.',
              'zh': '与 OpenGate 视频同时使用时：请先开启 Focal length，再选择 OpenGate 档位。如果没有显示焦距，请关机后重新开机。'}

# id, switches of build.py, text that is in the module only with it, more
FEATURES = [
    ('z62_portrait', ['--portrait', '--portrait-live-invalidate-probe-hook'], None, CFG),
    ('z62_movie_limit', ['--movie'], None, {}),
    ('z62_video_rotation', ['--video-rotation'], None, {}),
    ('z62_raw_video', RAW, 'RAW video recording', {**CFG, 'note': RAW_NOTE}),
    ('z62_exposure_index', [], 'Exposure index', CFG),
    ('z62_opengate', ['--opengate', '--opengate-mov'], 'OpenGate 24p', {**CFG, 'needs': ['z62_raw_video']}),
    ('z62_waveform', ['--waveform'], 'Histogram display', CFG),
    ('z62_framing_guide', [], 'Framing guide', CFG),
    ('z62_grid', ['--grid'], 'Golden ratio', CFG),
    ('z62_battery', ['--battery-percent'], 'Battery percent', {**CFG, 'needs': ['z62_portrait']}),
    ('z62_focal_length', ['--focal-length'], 'Focal length', {**CFG, **NOT_IN_FILE, 'needs': ['z62_portrait'], 'note': FOCAL_NOTE}),
    ('z62_menu_locale', ['--menu-locale'], None, {**NOT_IN_FILE,
        'needsOne': ['z62_grid', 'z62_battery', 'z62_focal_length', 'z62_raw_video', 'z62_waveform']}),
]
# One switch of the project turns on both.
TOGETHER = [['z62_raw_video', 'z62_exposure_index'], ['z62_waveform', 'z62_framing_guide']]
IDS = [f[0] for f in FEATURES]
SWITCHES = {f[0]: f[1] for f in FEATURES}
MORE = {f[0]: f[3] for f in FEATURES}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def allowed(on):
    return (all(len({on[i] for i in group}) == 1 for group in TOGETHER)
            and all(on[n] for i in IDS if on[i] for n in MORE[i].get('needs', []))
            and all(any(on[n] for n in MORE[i]['needsOne']) for i in IDS if on[i] and 'needsOne' in MORE[i]))


def selections():
    for bits in itertools.product((1, 0), repeat=len(IDS)):
        on = dict(zip(IDS, bits))
        if allowed(on):
            yield ''.join(map(str, bits)), [i for i in IDS if on[i]]


def texts(raw):
    """What the module says, in the two ways it is written down: ASCII, and UTF-16 with the translated menus."""
    return lambda text: text.encode() in raw or text.encode('utf-16le') in raw


def check(raw, picked):
    """The loader's own checks (z62_extensions/host/host.c), then: is exactly the wanted text in the module?"""
    w = lambda at: struct.unpack_from('<I', raw, at)[0]
    image, bss, entry, count = (w(at) for at in (16, 20, 24, 28))
    assert (raw[:4], w(4), w(8), w(12)) == (b'Z62M', 1, 0x01700062, len(raw)) and not any(raw[36:64]), 'header'
    assert image and image % 64 == 0 and image + bss <= 4 << 20 and len(raw) <= 1 << 20, 'size'
    assert entry % 2 == 0 and entry < image and len(raw) == 64 + image + 4 * count, 'entry or length'
    assert zlib.crc32(raw[:32] + bytes(4) + raw[36:]) == w(32), 'crc'
    last = -4
    for at in range(64 + image, len(raw), 4):
        off = w(at)
        assert off % 4 == 0 and last < off <= image - 4 and w(64 + off) < image + bss, 'relocation'
        last = off
    there = texts(raw)
    for name, _, text, _ in FEATURES:
        assert not text or there(text) == (name in picked), f'{name}: "{text}" {"missing" if name in picked else "still there"}'


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', type=Path)
    p.add_argument('--work', type=Path, required=True)
    p.add_argument('--clang', default='clang-19')
    p.add_argument('--jobs', type=int, default=3)
    p.add_argument('--repeat', type=int, default=6, help='compile this many selections a second time and compare')
    a = p.parse_args()
    os.nice(10)
    version = subprocess.run([a.clang, '-dumpversion'], capture_output=True, text=True).stdout.strip()
    if not version.startswith(CLANG_VERSION):
        sys.exit(f'clang {CLANG_VERSION}x is needed (--clang), this is {version or "nothing"}')

    # fresh copy; finished modules stay valid while sources, switches and compiler stay the same
    work = a.work.resolve(); tree = work / 'tree'; done = work / 'modules'
    release = a.source / 'release/Z62APP.BIN'
    if sha(release.read_bytes()) != OFFICIAL:
        sys.exit('release/Z62APP.BIN is not the file of this commit')
    shutil.rmtree(tree, ignore_errors=True)
    shutil.copytree(a.source, tree, ignore=shutil.ignore_patterns('.git', '__pycache__'))
    inputs = hashlib.sha256(f'{version} {json.dumps(SWITCHES)}\n'.encode())
    for f in sorted(x for x in (tree / 'z62_extensions').rglob('*') if x.is_file()):
        inputs.update(f'{f.relative_to(tree)} {sha(f.read_bytes())}\n'.encode())
    stamp = done / 'inputs.txt'
    if not stamp.is_file() or stamp.read_text() != inputs.hexdigest():
        shutil.rmtree(done, ignore_errors=True)
        done.mkdir(parents=True)
        stamp.write_text(inputs.hexdigest())
    subprocess.run([sys.executable, '-B', 'z62_extensions/tools/feature_table.py', '--check'], cwd=tree, check=True, stdout=subprocess.DEVNULL)

    def compiled(picked, out):
        flags = [x for i in picked for x in SWITCHES[i]]
        r = subprocess.run([sys.executable, '-B', 'z62_extensions/tools/build.py', *flags, '--output', out, '--force'], cwd=tree,
                           env={**os.environ, 'CLANG': a.clang}, capture_output=True, text=True)
        if r.returncode:
            sys.exit(f'{" ".join(flags) or "no switches"}\n{r.stderr}')
        return out.read_bytes()

    def module(key, picked):
        path = done / f'{key}.bin'
        if not path.is_file():
            part = done / f'{key}.part'
            compiled(picked, part)
            (done / f'{key}.part.json').rename(done / f'{key}.json')
            part.rename(path)
        raw = path.read_bytes()
        try:
            check(raw, picked)
        except AssertionError as e:
            sys.exit(f'{key}: {e}')
        return raw

    jobs = dict(selections())
    # also each feature alone taken out or put in, for its size; a pair that goes together is measured as one
    base = [i for i in IDS if MORE[i].get('default') is not False]
    full = ''.join('1' if i in base else '0' for i in IDS)
    with ThreadPoolExecutor(a.jobs) as pool:
        raws = {}
        for n, (key, raw) in enumerate(zip(jobs, pool.map(module, jobs, jobs.values())), 1):
            raws[key] = raw
            if n % 32 == 0: print(f'{n} of {len(jobs)}', flush=True)
        sample = list(jobs)[::max(1, len(jobs) // a.repeat)][:a.repeat] if a.repeat else []
        for key, again in zip(sample, pool.map(lambda k: compiled(jobs[k], work / f'again-{k}.bin'), sample)):
            assert again == raws[key], f'{key} is not repeatable'
    assert len({sha(raws[k]) for k in jobs}) == len(jobs), 'two selections gave the same module'

    # Is the release file really made from these sources? Same switches, same names inside, nearly the same size.
    theirs, ours = json.loads((a.source / 'release/Z62APP.BIN.json').read_text()), json.loads((done / f'{full}.json').read_text())
    names = lambda r: {x for x in r['symbols'] if not x.startswith('.L')}
    same = lambda k: theirs[k] == ours[k]
    official = release.read_bytes()
    check(official, base)
    assert sorted(theirs['defines']) == sorted(ours['defines']) and names(theirs) == names(ours) and same('bss_bytes'), 'the release file has other switches or names'
    assert theirs['module_sha256'] == OFFICIAL and abs(len(official) - len(raws[full])) < 2048, 'the release file differs too much'

    # the pack
    for folder in ('variants', 'official', 'files'):
        shutil.rmtree(PACK / folder, ignore_errors=True)
        (PACK / folder).mkdir(parents=True)
    files = {}
    for key in jobs:
        raw = official if key == full else raws[key]
        name = 'official/Z62APP.BIN.gz' if key == full else f'variants/{key}.bin.gz'
        (PACK / name).write_bytes(gzip.compress(raw, 9, mtime=0))
        files[key] = {'file': name, 'sha256': sha(raw), 'bytes': len(raw)}
    (PACK / 'files/LICENCES.TXT').write_text(licences(tree), encoding='utf-8')
    (PACK / 'files/LICENSE-PolyForm.txt').write_bytes((tree / 'LICENSE').read_bytes())
    (PACK / 'files/LICENSE-MIT.txt').write_bytes((tree / 'z62_extensions/host/LICENSE.z7ii-extensions').read_bytes())
    flip = lambda key, ids: ''.join(str(1 - int(b)) if i in ids else b for i, b in zip(IDS, key))
    size = {}
    for i in IDS:
        group = next((g for g in TOGETHER if i in g), [i])
        if i != group[0]: continue
        if i in base:   # what the full build loses without it, and without what needs it
            users = [u for u in base if i in MORE[u].get('needs', [])]
            size[i] = len(raws[flip(full, users)]) - len(raws[flip(full, [*users, *group])])
        else:
            size[i] = len(raws[flip(full, group)]) - len(raws[full])
    features = [{'id': i, **({'size': size[i]} if size.get(i, 0) > 0 else {}), **MORE[i]} for i in IDS]
    info = [{'name': n, 'file': f'files/{n}', 'sha256': sha((PACK / 'files' / n).read_bytes()), 'info': True}
            for n in ('LICENCES.TXT', 'LICENSE-PolyForm.txt', 'LICENSE-MIT.txt')]
    pack = {
        'format': 1, 'id': PACK.name, 'camera': 'Nikon Z 6II', 'firmware': 'C 1.70', 'kind': 'prebuilt',
        'source': {'name': 'z6ii-cinematic by Yorei Puewwoc', 'url': f'https://github.com/{PROJECT}/tree/{COMMIT}', 'version': VERSION, 'commit': COMMIT,
                   'licence': 'PolyForm Noncommercial 1.0.0', 'author': 'Yorei Puewwoc', 'released': True},
        'host': HOST, 'install': INSTALL, 'hint': HINT, 'features': features, 'menu': [], 'menuItems': {},
        'together': TOGETHER, 'conflicts': [], 'start': 'Z62APP.BIN', 'card': info,
        'official': {'Z62APP.BIN': {'file': files[full]['file'], 'sha256': OFFICIAL}}, 'prebuilt': {'name': 'Z62APP.BIN', 'switches': IDS, 'files': files}}
    (PACK / 'pack.json').write_text(dump(pack), encoding='utf-8')
    total = sum(f.stat().st_size for f in PACK.rglob('*') if f.is_file())
    print(f'{len(jobs)} modules, {total / 1e6:.1f} MB in {PACK}, {len(sample)} compiled twice')
    print(f'release file {len(official)} bytes, compiled here {len(raws[full])}')


HOST = {
    'needs': {'en': 'SD module loader of z6ii-cinematic for C 1.70', 'zh': 'z6ii-cinematic 的 C 1.70 SD 模块加载器'},
    'guide': f'https://github.com/{PROJECT}/blob/master/README.en.md#installation-tutorial',   # the newest, it is not about one version of the features
    'guideZh': f'https://github.com/{PROJECT}/blob/master/README.md#{quote("安装教程")}',
    'text': {
        'en': 'The camera host of this project is called the loader. It is a small program that you install once, with a normal firmware update. Without it the camera does not load the features made here. '
              'You make it on a computer with the project\'s script, from your own copy of Nikon\'s update file Z6_2_0170.bin. This page does not offer it. '
              'It is only for the Z 6II with firmware C 1.70. A failed update can make the camera unusable.',
        'zh': '该项目的宿主固件称为“加载器”。它是一个小型程序，通过普通的固件升级装入相机，只需安装一次。没有它，相机不会载入此处生成的功能。'
              '加载器由您在电脑上用项目提供的脚本，从自己下载的尼康升级文件 Z6_2_0170.bin 生成，本网页不提供。'
              '仅适用于固件版本为 C 1.70 的 Z 6II。升级失败可能使相机无法使用。'}}
HINT = {'en': 'These features come from the source code of the project. Only the set that is on at the start is the author\'s own file. Other selections have not been tried on a camera.',
        'zh': '这些功能由项目源代码编译。只有初始选择的文件是作者自己发布的，其他组合尚未经过实机测试。'}
INSTALL = {
    'en': ['Use this only on a Nikon Z 6II with firmware C 1.70 that already has the project\'s loader. Not for the Z 6, the Z 7II or other cameras.',
           'Switch the camera off, wait until the card light is out, take the card out and copy your photos and the old Z62APP.BIN to the computer.',
           'Delete the old Z62APP.BIN from the card. Do not just copy over it.',
           'Copy the new Z62APP.BIN to the top folder of the card, next to DCIM, and eject the card properly.',
           'Put the card in, in either slot, and switch the camera on. If both cards hold a Z62APP.BIN, the camera takes the one on the SD card. The settings are in Nikon\'s own menus, most of them in the Setup Menu. Make a short test recording before you rely on it.',
           'If the camera does not start: switch it off, take the card out and start again. To go back, delete Z62APP.BIN from the card.'],
    'zh': ['仅用于已安装该项目加载器、固件版本为 C 1.70 的尼康 Z 6II。不适用于 Z 6、Z 7II 或其他相机。',
           '关闭相机，等存储卡指示灯熄灭后取出存储卡，把照片和旧的 Z62APP.BIN 复制到电脑。',
           '先删除存储卡上旧的 Z62APP.BIN，不要直接覆盖。',
           '把新的 Z62APP.BIN 复制到存储卡根目录（与 DCIM 并列），然后安全弹出存储卡。',
           '装回存储卡（任一插槽均可）并开机。如果两张卡上都有 Z62APP.BIN，相机使用 SD 卡上的那个。设置位于尼康原厂菜单中，大部分在设定菜单里。正式使用前请先试录一小段。',
           '如果相机无法启动，请关机、取出存储卡后再开机。要恢复原状，从存储卡删除 Z62APP.BIN 即可。']}


def licences(tree):
    required = [x.strip() for x in (tree / 'LICENSE').read_text(encoding='utf-8').splitlines() if x.startswith('Required Notice:')]
    assert required, 'the Required Notice line of the licence is gone'
    return f'''Z62APP.BIN: licences and credits

The features for the Nikon Z 6II are the work of Yorei Puewwoc and the contributors of z6ii-cinematic:
https://github.com/{PROJECT}
Commit {COMMIT}

{chr(10).join(required)}

PolyForm Noncommercial License 1.0.0
https://polyformproject.org/licenses/noncommercial/1.0.0
The full text is in LICENSE-PolyForm.txt. Noncommercial use only: you may not sell this file or use it commercially.

Parts ported from JKWTCN/z7ii-extensions are under the MIT licence, Copyright (c) 2026 JKWTCN. The text is in LICENSE-MIT.txt.

With all features of the project's release on, Z62APP.BIN is the author's own file, unchanged. Every other selection was
compiled for the Nikon Z custom builder from the same, unchanged source code with the switches of the project's build script.
Such a file is not an official release of the project and was not tried on a camera. Please do not report problems with it
to the author before you have seen them with the author's own file.

It holds no Nikon firmware. Not made, checked or supported by Nikon. No warranty. Read the project's disclaimer:
{BLOB}README.en.md#disclaimer
'''


def dump(x, depth=0):
    """JSON with short things on one line."""
    line = json.dumps(x, ensure_ascii=False)
    if len(line) + 2 * depth <= 150 or not isinstance(x, (dict, list)): return line
    pad = '\n' + '  ' * (depth + 1)
    items = [json.dumps(k) + ': ' + dump(v, depth + 1) for k, v in x.items()] if isinstance(x, dict) else [dump(v, depth + 1) for v in x]
    a, b = '{}' if isinstance(x, dict) else '[]'
    return a + pad + (',' + pad).join(items) + pad[:-2] + b


if __name__ == '__main__':
    main()
