#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Makes packs/z7-tylermcm: every allowed selection for the Nikon Z 7, compiled once.

    python3 tools/make_pack_z7.py SOURCE_TREE --work FOLDER [--zig ZIG] [--jobs 2] [--repeat 6]

SOURCE_TREE  tylermcm/nikon-z7-extensions at COMMIT. It is copied, never changed.
FOLDER       copy of the sources and finished modules. A second run goes on where the first one stopped.
ZIG          Zig 0.15.2 (python package "ziglang"), the compiler the project uses.

The card module of the Z 7 is one C file made of layers, so the page cannot link it. The patches in tools/patches/z7 give
each optional feature a switch and let the numbers of the Custom Settings close up when a row is left out. With nothing
left out the module must be the project's own file (OFFICIAL).
"""
import argparse, gzip, hashlib, itertools, json, os, shutil, struct, subprocess, sys, zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PACK = REPO / 'packs/z7-tylermcm'
PATCHES = REPO / 'tools/patches/z7'
PROJECT = 'tylermcm/nikon-z7-extensions'
COMMIT = '510c6a56f134f5fe7e524d4eed0c5f38fc2696b0'
VERSION = '2026-12-13'
OFFICIAL = 'a70f79f5522b11cb76237072895cec143c0b7a5d932e04172b62c50fa0c68904'   # their --photo-zebras, see their release notes
ZIG_VERSION = '0.15.2'
MODULE = 'lcd_photo_highlights_checkpoint.c'
DEFINES = ['Z7_GRID_2X2', 'Z7_BATTERY_RED', 'Z7_HISTOGRAM_CLEAR']   # as tools/build_z7_lcd_volatile.py sets them
BLOB = f'https://github.com/{PROJECT}/blob/{COMMIT}/'

ONE_FILE = {'en': 'Built into the base of the card module, which the other features stand on. It stays off until you switch it on in the camera.',
            'zh': '此功能属于存储卡模块的基础部分，其他功能都要以这一部分为基础。在相机中开启之前，它一直处于关闭状态。'}
SHOWN = {'en': 'Part of the custom shooting display that the other display settings use. The screens look like Nikon\'s until you change them.',
         'zh': '属于自定义拍摄画面，其他显示设定要用到它。在您更改之前，画面与尼康原厂相同。'}
CLICK = {'en': 'The start-up splash and pixel shift use its sound engine. Without a sound file on the card nothing plays.',
         'zh': '开机画面和像素变化拍摄要用到它的声音播放部分。存储卡上没有声音文件时不会发声。'}
UPSIDE = {'en': 'Its code also tells trap focus and the screenshots about each new photo. It only changes photos taken with the camera upside down.',
          'zh': '陷阱对焦和屏幕截图也靠这部分代码得知有新照片。它只改动相机倒置时拍摄的照片。'}

# id, -D switch or reason why it is always in, text that is in the module only with it, more
FEATURES = [
    ('z7_starlight', ONE_FILE, 'Starlight view (photo Lv)', {'settings': ['Z7SLV.DAT']}),
    ('z7_pixel_shift', ONE_FILE, 'Pixel shift shooting', {'settings': ['Z7PXL.DAT', 'Z7PSM.DAT']}),
    ('z7_trap_focus', ONE_FILE, 'Trap focus', {}),
    ('z7_shutter_sound', CLICK, 'SHUTTER1.WAV', {'settings': ['Z7SND.DAT'],
        'ownFiles': ['SHUTTER1.WAV'] + [f'SHUTTER/SOUND{n:02}.WAV' for n in range(1, 11)]}),
    ('z7_upside_down', UPSIDE, 'Z7INV.DAT', {'settings': ['Z7INV.DAT']}),
    ('z7_grids', SHOWN, 'Golden ratio', {'settings': ['Z7DSP0.DAT', 'Z7DSP1.DAT']}),
    ('z7_battery', SHOWN, 'Battery percentage', {'settings': ['Z7DSP0.DAT', 'Z7DSP1.DAT']}),
    ('z7_disp', SHOWN, 'Custom monitor shooting display', {'settings': ['Z7DSP0.DAT', 'Z7DSP1.DAT']}),
    ('z7_focal_display', SHOWN, 'Focal length display', {'settings': ['Z7FLD.DAT']}),
    ('z7_horizon', SHOWN, 'Virtual horizon type', {'settings': ['Z7DSTY.DAT']}),
    ('z7_histogram', SHOWN, 'Histogram size', {'settings': ['Z7DSTY.DAT']}),
    ('z7_wide_af_detect', 'WIDE_AF_DETECT', 'Wide-area AF detection', {'settings': ['Z7WAD.DAT']}),
    ('z7_subject_track', 'SUBJECT_TRACK', 'Subject tracking', {'needs': ['z7_wide_af_detect'], 'settings': ['Z7STK.DAT']}),
    ('z7_comp_ref', 'COMP_REF', 'Composition reference', {'settings': ['Z7CRM.DAT'], 'ownFiles': ['Z7REF1.RFG']}),
    ('z7_af_area_roles', 'AF_AREA_ROLES', 'Z7AFR.DAT', {'settings': ['Z7AFR.DAT']}),
    ('z7_iso_double_press', 'ISO_DOUBLE_PRESS', 'Auto ISO double-press', {'settings': ['Z7ISO.DAT']}),
    ('z7_af_on_function', 'AF_ON_FUNCTION', 'Custom AF-ON function', {'settings': ['Z7AFO.DAT']}),
    ('z7_subselector_nav', 'SUBSELECTOR_NAV', 'Sub-selector navigation', {'settings': ['Z7SSN.DAT']}),
    ('z7_raw_video', 'RAW_VIDEO', 'RAW movie recording', {'settings': ['Z7RAW.ON']}),
    ('z7_screenshot', 'SCREENSHOT', 'Z7SHOT.ON', {'ownFiles': ['Z7SHOT.ON']}),
    ('z7_splash', 'SPLASH', 'Z7SPLASH.RFG', {'ownFiles': ['Z7SPLASH.RFG', 'Z7SPLASH.CLP', 'Z7SPLASH.WAV']}),
    ('z7_photo_zebras', 'PHOTO_ZEBRAS', 'Z7ZBR.DAT', {'default': False, 'settings': ['Z7ZBR.DAT']}),
]
# Joined to keep the number of files small: 3 * 2^6 = 192 instead of 3 * 2^9 = 1536.
TOGETHER = [
    ['z7_af_area_roles', 'z7_af_on_function'],       # what buttons do for autofocus: f2 and f9
    ['z7_iso_double_press', 'z7_subselector_nav'],   # other button shortcuts: f8 and f10
    ['z7_screenshot', 'z7_splash'],                  # both only act when their own file is on the card
]
# Custom Settings in menu order. after n: a row of its own behind Nikon's item n of the stock list, item n: inside Nikon's item n.
# Number of an own row = n + the own rows of its group up to and with it, of Nikon's item n = n + the own rows before it.
MENU = [{'feature': i, 'group': g, how: n} for i, g, how, n in (
    ('z7_trap_focus', 'a', 'after', 13), ('z7_wide_af_detect', 'a', 'after', 13), ('z7_subject_track', 'a', 'after', 13),   # a14 to a16
    ('z7_starlight', 'd', 'after', 8), ('z7_grids', 'd', 'item', 9),   # d9, d10
    ('z7_focal_display', 'd', 'after', 11), ('z7_horizon', 'd', 'after', 11), ('z7_histogram', 'd', 'after', 11),   # d13 to d15
    ('z7_battery', 'd', 'after', 11), ('z7_disp', 'd', 'after', 11), ('z7_comp_ref', 'd', 'after', 11),   # d16 to d18
    ('z7_photo_zebras', 'd', 'after', 11), ('z7_photo_zebras', 'd', 'after', 11),   # d19, d20
    ('z7_af_area_roles', 'f', 'item', 2),   # f2
    ('z7_iso_double_press', 'f', 'after', 7), ('z7_af_on_function', 'f', 'after', 7), ('z7_subselector_nav', 'f', 'after', 7))]   # f8 to f10
MENU_ITEMS = {'a': 13, 'd': 11, 'f': 7}   # how many items Nikon has in these groups
HOST = {
    'needs': {'en': 'C 3.80 card module host (API 44). Photo zebras: the host of 13 December 2026 (API 72)',
              'zh': 'C 3.80 存储卡模块宿主（API 44）。照片斑马纹需要 2026 年 12 月 13 日的宿主（API 72）。'},
    'page': 'z7-host.html',   # of this site: makes the host from the person's own update file
    'guide': 'https://github.com/tylermcm/nikon-z7-extensions/blob/main/INSTALL.md',   # the newest, it is not about one version of the features
    'text': {
        'en': 'The camera host is a small loader that you install once, with a normal firmware update. Without it the camera does not load the features made here. '
              'You make it from your own copy of Nikon\'s update file. It is only for the original Z 7 with firmware C 3.80. '
              'A failed update can make the camera unusable, and no way to recover it is known. '
              'This host (API 44) is enough for everything except photo zebras. With photo zebras nothing starts on it: they need the host of 13 December 2026 (API 72). '
              'Do not install that one: the author runs it on one camera, but their notes still say "do not flash", and the zebra stripes do not appear yet.',
        'zh': '宿主固件是一个小型加载程序，通过普通的固件升级装入相机，只需安装一次。没有它，相机不会载入此处生成的功能。'
              '宿主固件由您用自己下载的尼康升级文件生成，仅适用于固件版本为 C 3.80 的初代 Z 7。升级失败可能使相机无法使用，目前没有已知的恢复方法。'
              '此宿主（API 44）可用于除照片斑马纹以外的所有功能。开启照片斑马纹后，所有功能都无法在它上面启动，因为斑马纹需要 2026 年 12 月 13 日的宿主（API 72）。'
              '请不要安装 API 72 宿主：作者只在一台相机上运行它，其说明仍写着「不要刷入」，而且斑马纹还不能显示。'}}
INSTALL = {
    'en': ['Use this only on an original Nikon Z 7 with firmware C 3.80 that already has the camera host. Not for the Z 7II or the Z 6, and not for a Z 7 with the paid RAW video upgrade.',
           'Switch the camera off, wait until the card light is out, take the card out and copy your photos and the old Z7APP.BIN to the computer.',
           'Copy Z7APP.BIN to the top folder of the card, next to DCIM, and eject the card properly.',
           'If you use them, put your own files next to it: SHUTTER1.WAV, Z7REF1.RFG, Z7SPLASH.RFG, Z7SHOT.ON.',
           'Put the card in and switch the camera on. The new settings are in Nikon\'s own menus and nearly all start off. The shutter sound plays as soon as its sound file is on the card.',
           'Take Z7APP.BIN off the card before every Nikon firmware update. To go back, delete it or put the old one back.'],
    'zh': ['仅用于已安装宿主固件、固件版本为 C 3.80 的初代尼康 Z 7。不适用于 Z 7II、Z 6，也不适用于做过付费 RAW 视频升级的 Z 7。',
           '关闭相机，等存储卡指示灯熄灭后取出存储卡，把照片和旧的 Z7APP.BIN 复制到电脑。',
           '把 Z7APP.BIN 复制到存储卡根目录（与 DCIM 并列），然后安全弹出存储卡。',
           '如果要用到以下自备文件，请一并放在存储卡根目录：SHUTTER1.WAV、Z7REF1.RFG、Z7SPLASH.RFG、Z7SHOT.ON。',
           '装回存储卡并开机。新设定位于尼康原厂菜单中，几乎都默认关闭。只要存储卡上有声音文件，快门声就会播放。',
           '每次升级尼康固件之前，先从存储卡删除 Z7APP.BIN。要恢复原状，删除它或换回旧文件即可。']}
SWITCH = {f[0]: f[1] for f in FEATURES if isinstance(f[1], str)}   # feature id -> -DZ7_NO_...
NEEDS = {f[0]: f[3].get('needs', []) for f in FEATURES}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def selections():
    for bits in itertools.product((1, 0), repeat=len(SWITCH)):
        on = dict(zip(SWITCH, bits))
        if all(len({on[i] for i in group}) == 1 for group in TOGETHER) and all(on[n] for i in on if on[i] for n in NEEDS[i]):
            yield ''.join(map(str, bits)), [i for i in on if not on[i]]


def check(raw, missing):
    """The host's own checks (z7-native-modules/host/module.c), then: is exactly the wanted text in the module?"""
    w = lambda at: struct.unpack_from('<I', raw, at)[0]
    image, bss, entry, count = (w(at) for at in (16, 20, 24, 28))
    assert (w(0), w(4), w(8), w(12)) == (0x314d375a, 1, 0x03800007, len(raw)) and not any(raw[36:64]), 'header'
    assert image and image % 64 == 0 and image + bss <= 4 << 20 and len(raw) <= 1 << 20, 'size'
    assert entry % 2 == 0 and entry < image and len(raw) == 64 + image + 4 * count, 'entry or length'
    assert zlib.crc32(raw[:32] + bytes(4) + raw[36:]) == w(32), 'crc'
    last = -4
    for at in range(64 + image, len(raw), 4):
        off = w(at)
        assert off % 4 == 0 and last < off <= image - 4 and w(64 + off) < image + bss, 'relocation'
        last = off
    for name, _, text, _ in FEATURES:
        assert (text.encode() in raw) == (name not in missing), f'{name}: "{text}" {"missing" if name not in missing else "still there"}'


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('source', type=Path)
    p.add_argument('--work', type=Path, required=True)
    p.add_argument('--zig', default=shutil.which('zig'))
    p.add_argument('--jobs', type=int, default=2)
    p.add_argument('--repeat', type=int, default=6, help='compile this many selections a second time and compare')
    a = p.parse_args()
    os.nice(10)
    if not a.zig or subprocess.run([a.zig, 'version'], capture_output=True, text=True).stdout.strip() != ZIG_VERSION:
        sys.exit(f'Zig {ZIG_VERSION} is needed (--zig)')

    # fresh copy with the patches; finished modules stay valid while sources, patches and defines stay the same
    work = a.work.resolve(); tree = work / 'tree'; done = work / 'modules'
    shutil.rmtree(tree, ignore_errors=True)
    shutil.copytree(a.source, tree, ignore=shutil.ignore_patterns('.git', '.private', '__pycache__'))
    for patch in sorted(PATCHES.glob('*.patch')):
        subprocess.run(['patch', '-s', '-p1', '-d', tree, '-i', patch], check=True)
    inputs = hashlib.sha256(' '.join(DEFINES).encode())
    for f in sorted([*tree.glob('z7-native-modules/**/*.[ch]'), tree / 'z7-native-modules/sdk/module.ld', tree / 'tools/build_z7_module.py']):
        inputs.update(f'{f.relative_to(tree)} {sha(f.read_bytes())}\n'.encode())
    stamp = done / 'inputs.txt'
    if not stamp.is_file() or stamp.read_text() != inputs.hexdigest():
        shutil.rmtree(done, ignore_errors=True)
        done.mkdir(parents=True)
        stamp.write_text(inputs.hexdigest())
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(tree / 'tools'))
    from build_z7_module import build   # the project's own compiler call and packer

    def compiled(missing):
        defines = DEFINES + ['Z7_NO_' + SWITCH[i] for i in missing]
        return build(tree / 'z7-native-modules/plugins' / MODULE, zig=a.zig, defines=tuple(defines), scratch=work / 'scratch')[0]

    def module(key, missing):
        path = done / (key + '.bin')
        if not path.is_file():
            part = path.with_suffix('.part')
            part.write_bytes(compiled(missing))
            part.rename(path)
        raw = path.read_bytes()
        try:
            check(raw, missing)
        except AssertionError as e:
            sys.exit(f'{key}: {e}')
        return raw

    full = '1' * len(SWITCH)
    if sha(module(full, [])) != OFFICIAL:
        sys.exit('With nothing left out the module is not the project\'s own file: wrong sources, patches or compiler')
    jobs = dict(selections())
    # also each feature alone, for its size: a selection the page does not offer
    alone = {''.join('0' if i == j else '1' for j in SWITCH): [i] for i in SWITCH if i != 'z7_wide_af_detect'}
    with ThreadPoolExecutor(a.jobs) as pool:
        raws = {}
        for n, (key, raw) in enumerate(zip([*jobs, *alone], pool.map(module, [*jobs, *alone], [*jobs.values(), *alone.values()])), 1):
            raws[key] = raw
            if n % 16 == 0: print(f'{n} of {len(jobs) + len(alone)}', flush=True)
        sample = list(jobs)[::max(1, len(jobs) // a.repeat)][:a.repeat] if a.repeat else []
        for key, again in zip(sample, pool.map(compiled, [jobs[k] for k in sample])):
            assert again == raws[key], f'{key} is not repeatable'
    assert len({sha(raws[k]) for k in jobs}) == len(jobs), 'two selections gave the same module'

    # the pack
    for folder in ('variants', 'official', 'files'):
        shutil.rmtree(PACK / folder, ignore_errors=True)
        (PACK / folder).mkdir(parents=True)
    files = {}
    for key in jobs:
        raw = raws[key]
        name = 'official/Z7APP.BIN.gz' if key == full else f'variants/{key}.bin.gz'
        (PACK / name).write_bytes(gzip.compress(raw, 9, mtime=0))
        files[key] = {'file': name, 'sha256': sha(raw), 'bytes': len(raw), **({'official': True} if key == full else {})}
    (PACK / 'files/LICENCES.TXT').write_text(licences(tree), encoding='utf-8')
    size = {i: len(raws[full]) - len(raws[k]) for k, (i,) in alone.items()}
    both = next(k for k, m in jobs.items() if set(m) == {'z7_wide_af_detect', 'z7_subject_track'})
    size['z7_wide_af_detect'] = len(raws[full]) - len(raws[both]) - size['z7_subject_track']
    features = [{'id': i, **({'size': size[i]} if i in size else {'fixed': how}), **more} for i, how, _, more in FEATURES]
    # No top-level "official": the page would give it out for the normal selection, which has no zebras (default: false).
    pack = {
        'format': 1, 'id': PACK.name, 'camera': 'Nikon Z 7', 'firmware': 'C 3.80', 'kind': 'prebuilt',
        'source': {'name': PROJECT, 'url': f'https://github.com/{PROJECT}/tree/{COMMIT}', 'version': VERSION, 'commit': COMMIT,
                   'licence': 'MIT', 'author': 'tylermcm'},
        'host': HOST, 'install': INSTALL, 'features': features, 'menu': MENU, 'menuItems': MENU_ITEMS,
        'together': TOGETHER, 'conflicts': [], 'start': 'Z7APP.BIN',
        'card': [{'name': 'LICENCES.TXT', 'file': 'files/LICENCES.TXT', 'sha256': sha((PACK / 'files/LICENCES.TXT').read_bytes()), 'info': True}],
        'prebuilt': {'name': 'Z7APP.BIN', 'switches': list(SWITCH), 'files': files}}
    (PACK / 'pack.json').write_text(dump(pack), encoding='utf-8')
    total = sum(f.stat().st_size for f in PACK.rglob('*') if f.is_file())
    print(f'{len(jobs)} modules, {total / 1e6:.1f} MB in {PACK}, {len(sample)} compiled twice')


def licences(tree):
    m = tree / 'z7-native-modules'
    return f'''Z7APP.BIN: licences and credits

Compiled from {PROJECT}, commit {COMMIT},
https://github.com/{PROJECT}
Changes: only switches that leave features out, and menu numbers that close up then (tools/patches/z7 of the custom
builder). With nothing left out the file is byte-identical to the project's own build. It holds no Nikon code or firmware.
Not an official release of Nikon, tylermcm, JKWTCN or WonderLantern. No warranty. Read the project's risk notice:
{BLOB}RISK_NOTICE.md

Everything in the file is under the MIT licence:
- Copyright (c) 2026 JKWTCN (JKWTCN/z7ii-extensions: module format, custom DISP pages, histogram and battery drawing,
  photo highlights, designs of pixel shift, composition reference and more)
- Copyright (c) 2026 WonderLantern (WonderLantern/wonder-lantern-z7: Wide-area AF detection, Focal length display,
  Auto ISO double-press, Custom AF-ON function, Sub-selector navigation, Type A horizon, compact histogram, red battery)
- Copyright (c) 2026 Nikon Z7 Extensions contributors, formerly WonderLanternZ7 contributors
Details: {BLOB}CREDITS.md
         {BLOB}z7-native-modules/NOTICE.md

z7-native-modules/LICENSE
-------------------------
{(m / 'LICENSE').read_text(encoding='utf-8').strip()}

z7-native-modules/plugins/iso_double_press.LICENSE
--------------------------------------------------
{(m / 'plugins/iso_double_press.LICENSE').read_text(encoding='utf-8').strip()}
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
