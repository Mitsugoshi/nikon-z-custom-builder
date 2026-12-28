#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Makes the two tiny made-up packs the tests use (needs clang). They run on no camera.

demo-link  one image joined from eight small objects, with needs, a pair, a conflict and a fixed feature
demo-ready ready-made files for two switches
"""
import gzip, hashlib, json, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'packs'
SOURCES = {
    'core.c': '''
extern const struct record { int size; int (*run)(int); } demo_grid, demo_zoom, demo_red, demo_blue, demo_night, demo_day, demo_clock;
static const struct record *const list[] = {&demo_grid, &demo_zoom, &demo_red, &demo_blue, &demo_night, &demo_day, &demo_clock};
const char demo_version[] = "DEMO 1.0 @@BUILD@@";
static int count;
int demo_main(int x) {
  count++;
  for (unsigned i = 0; i < sizeof(list) / sizeof(*list); i++) if (list[i]->run) x = list[i]->run(x);
  return x + demo_version[x & 7] + count;
}''',
    'grid.c': 'int demo_grid_size = 3; static int run(int x) { return x * demo_grid_size; } RECORD(demo_grid)',
    'zoom.c': 'extern int demo_grid_size; static int run(int x) { return x + demo_grid_size; } RECORD(demo_zoom)',
    'red.c': 'int demo_mix(int); static int run(int x) { return demo_mix(x) + 1; } RECORD(demo_red)',
    'blue.c': 'int demo_mix(int x) { return x ^ 0x55; } static int run(int x) { return x + 2; } RECORD(demo_blue)',
    'night.c': 'static char dark[40]; static int run(int x) { return dark[x & 31]++; } RECORD(demo_night)',
    'day.c': 'static int run(int x) { return x - 9; } RECORD(demo_day)',
    'clock.c': 'static int run(int x) { return x + 60; } RECORD(demo_clock)',
}
HIDDEN = '#pragma GCC visibility push(hidden)\n'
HEAD = '''struct record { int size; int (*run)(int); };
#define RECORD(name) extern const struct record name; const struct record name = {sizeof(struct record), run};
'''


def t(en, zh=None):
    return {'en': en, **({'zh': zh} if zh else {})}


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data if isinstance(data, bytes) else data.encode())


def dump(path, value):
    write(path, json.dumps(value, ensure_ascii=False, indent=1) + '\n')


def pack_gz(path, data):
    write(path, gzip.compress(data, 9, mtime=0))
    return hashlib.sha256(data).hexdigest()


def card_file(out, name, data, **more):
    file = 'files/' + name.split('/')[-1]
    write(out / file, data)
    return {'name': name, 'file': file, 'sha256': hashlib.sha256(data).hexdigest(), **more}


def link_pack(clang):
    out, blob, index = OUT / 'demo-link', b'', []
    with tempfile.TemporaryDirectory() as tmp:
        for name, code in SOURCES.items():
            src, obj = Path(tmp) / name, Path(tmp) / (name + '.o')
            src.write_text(HIDDEN + ('' if name == 'core.c' else HEAD) + code + '\n')
            subprocess.run([clang, '--target=arm-none-eabi', '-mcpu=cortex-a9', '-mthumb', '-mfloat-abi=soft', '-Os', '-fPIC',
                            '-fvisibility=hidden', '-ffreestanding', '-fno-builtin', '-fno-unwind-tables',
                            '-fno-asynchronous-unwind-tables', '-g0', '-c', name, '-o', str(obj)], check=True, cwd=tmp)
            data = obj.read_bytes()
            index.append([len(blob), len(data)])
            blob += data + bytes(-len(data) % 4)
    names = list(SOURCES)
    ids = ['demo_' + n[:-2] for n in names[1:]]
    extra = {'demo_zoom': {'needs': ['demo_grid'], 'settings': ['ZOOM.CFG']}, 'demo_day': {'default': False},
             'demo_clock': {'fixed': t('The other parts read the time from it.', '其他部分需要读取时间。')}}
    release = b'DEMO release file\n' * 9
    dump(out / 'pack.json', {
        'format': 1, 'id': 'demo-link', 'camera': 'Demo One', 'firmware': 'X 1.00', 'kind': 'link',
        'source': {'name': 'example/demo-one', 'url': 'https://github.com/example/demo-one', 'version': 'v1.0', 'commit': '1' * 40,
                   'licence': 'MIT', 'author': 'example', 'released': True},
        'host': {'needs': '1.00-r1', 'guide': 'https://github.com/example/demo-one/blob/main/guide.md',
                 'text': t('This camera needs the demo host once.', '此相机需要先安装一次演示宿主。')},
        'install': {'en': ['Turn the camera off and take the battery out.', 'Copy all files.', 'To go back, put the old files back.'],
                    'zh': ['关机并取出电池。', '复制所有文件。', '要恢复，请放回旧文件。']},
        'features': [{'id': i, 'needs': [], 'size': 1200 + 100 * n, 'settings': [], **extra.get(i, {})} for n, i in enumerate(ids)],
        'together': [['demo_red', 'demo_blue']], 'conflicts': [['demo_night', 'demo_day']],
        'start': 'DEMOMAIN.BIN',
        'card': [card_file(out, 'DEMO.WAV', b'demo sound\n', when=['demo_clock', 'demo_grid']),
                 card_file(out, 'SOUNDS/RED.WAV', b'red sound\n', when=['demo_red'], optional=True),
                 card_file(out, 'LICENCE.TXT', b'MIT, made up for the tests.\n', info=True)],
        'official': {'DEMOMAIN.BIN': {'file': 'official/DEMOMAIN.BIN.gz', 'sha256': pack_gz(out / 'official/DEMOMAIN.BIN.gz', release)}},
        'link': {'objects': 'objects.bin.gz', 'sha256': pack_gz(out / 'objects.bin.gz', blob), 'index': index,
                 'marker': {'text': '@@BUILD@@', 'encodings': ['ascii']},
                 'images': {'DEMOMAIN.BIN': {
                     'magic': 'DEMO', 'target': 24117362, 'entry': 'demo_main', 'marked': True, 'defines': {},
                     'units': [{'name': n, 'obj': i} for i, n in enumerate(names)], 'core': [0],
                     'features': {f: [i + 1] for i, f in enumerate(ids)}, 'absent': {}, 'empty': {'size': 8}, 'zero': {}}}}})
    pic = 'https://raw.githubusercontent.com/example/demo-one/' + '1' * 40 + '/grid.png'

    def text(group, name, zh, state, **more):
        return {'group': group, 'name': t(name, zh), 'summary': t(f'{name} for the demo camera', f'演示相机的{zh}'),
                'about': {'en': [], 'zh': []}, 'warnings': {'en': [], 'zh': []}, 'state': state, 'stateNote': {}, 'images': [], **more}
    dump(out / 'texts.json', {
        'format': 1, 'groups': [{'id': 'view', 'name': t('Display', '显示')}, {'id': 'look', 'name': t('Colours', '色彩')}],
        'features': {
            'demo_grid': text('view', 'Grid', '网格', 'camera', where=t('Setup Menu > Grid', '设定菜单 > 网格'),
                              about={'en': [{'k': 'p', 't': 'Shows lines.'}, {'k': 'li', 't': 'Three by three'}, {'k': 'li', 't': 'Four by four'}],
                                     'zh': [{'k': 'p', 't': '显示网格线。'}]},
                              warnings={'en': ['Lines are not in the picture.'], 'zh': ['照片中没有线条。']},
                              guide='https://github.com/example/demo-one/blob/main/grid.md', images=[{'url': pic, 'alt': 'Grid on the screen'}]),
            'demo_zoom': text('view', 'Zoom', '放大', 'partly', stateNote=t('Only tested in photo mode.', '仅在照片模式下测试。')),
            'demo_red': text('look', 'Red', '红色', 'offline'), 'demo_blue': text('look', 'Blue', '蓝色', 'offline'),
            'demo_night': text('look', 'Night', '夜间', 'camera'),
            'demo_day': text('look', 'Day', '日间', 'unknown', warnings={'en': ['It replaces Night.'], 'zh': ['它会取代夜间。']}),
            'demo_clock': text('view', 'Clock', '时钟', 'camera')}})


def ready_pack():
    out, files = OUT / 'demo-ready', {}
    for key in ('11', '10', '01', '00'):
        data = f'ready made {key}\n'.encode() * 50
        files[key] = {'file': f'variants/{key}.bin.gz', 'sha256': pack_gz(out / f'variants/{key}.bin.gz', data), 'bytes': len(data),
                      **({'official': True} if key == '11' else {})}
    dump(out / 'pack.json', {
        'format': 1, 'id': 'demo-ready', 'camera': 'Demo Two', 'firmware': 'X 2.00', 'kind': 'prebuilt',
        'source': {'name': 'example/demo-two', 'url': 'https://github.com/example/demo-two', 'version': 'v2.0', 'commit': '2' * 40,
                   'licence': 'MIT', 'author': 'example'},
        'host': {'guide': 'https://github.com/example/demo-two'}, 'install': {'en': ['Copy the file.']},
        'features': [{'id': 'two_base', 'needs': [], 'fixed': t('It is one block with the start code.')},
                     {'id': 'two_sound', 'needs': ['two_base'], 'size': 300}, {'id': 'two_light', 'needs': [], 'size': 500}],
        'together': [], 'conflicts': [], 'start': 'DEMOAPP.BIN', 'card': [],
        'prebuilt': {'name': 'DEMOAPP.BIN', 'switches': ['two_sound', 'two_light'], 'files': files}})
    dump(out / 'texts.json', {'format': 1, 'groups': [], 'features': {}})   # a page without words about a feature shows its id


if __name__ == '__main__':
    shutil.rmtree(OUT, ignore_errors=True)
    link_pack(sys.argv[1] if len(sys.argv) > 1 else 'clang')
    ready_pack()
    dump(OUT / 'index.json', {
        'format': 1, 'packs': [
            {'id': 'demo-link', 'camera': 'Demo One', 'firmware': 'X 1.00', 'title': t('Demo with parts', '部件演示'),
             'note': t('Made up for the tests.', '仅用于测试。'), 'path': 'packs/demo-link/'},
            {'id': 'demo-ready', 'camera': 'Demo Two', 'firmware': 'X 2.00', 'title': t('Demo with ready-made files'),
             'path': 'packs/demo-ready/'}],
        'elsewhere': [{'camera': 'Demo Three', 'firmware': 'X 3.00', 'project': 'example/demo-three',
                       'url': 'https://github.com/example/demo-three', 'note': t('Has its own builder.', '有自己的工具。')}]})
