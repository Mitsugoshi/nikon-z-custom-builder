#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Makes the recipe for the Nikon Z 7 camera host: packs/z7-tylermcm/host.json.

    python3 tools/make_z7_host.py <nikon-z7-extensions source tree> --commit <40 hex digits> --zig <zig 0.15.2> \\
        --out packs/z7-tylermcm/host.json

Needs no Nikon firmware and writes none. It runs the project's own host builder (tools/build_z7_module_host.py --display-hooks)
on an empty image of the right size and keeps what the project adds: its compiled code and the short replacements that lead to
it, with their positions. The original bytes at these positions are not written down. The page applies the recipe to the
person's own update file and compares the result with the checksum of the host that ran on the project's camera; that checksum
and the one of the code are taken from the project's notes. Needs keystone-engine.
"""
import argparse, base64, hashlib, json, re, struct, sys
from pathlib import Path

NOTE, CODE_NOTE = 'notes/WORKER_GUARD_HOST_ASSESSMENT.md', 'notes/WORKER_TASK_GUARD.md'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def recipe(tree, commit, zig):
    sys.path.insert(0, str(tree / 'tools'))
    import build_z7_module_host as host
    from z30_extensions import container, plan as plans
    from z30_extensions.platform import z7_380 as z7

    class Same(tuple):
        """Words of the real image that the builder compares. Here they are unknown; the page's checksum covers them."""
        __eq__ = lambda self, other: True
        __ne__ = lambda self, other: False
        __hash__ = tuple.__hash__

    class Empty(z7.StockImage):
        def __init__(self):
            self.data = bytes(z7.STOCK_SIZE)

        def words(self, address, count):
            return Same([address])

        def read(self, address, size):
            if (address, size) == (0x11f9a92c, 28):   # the builder unpacks this one: a task called APPIDLE
                return struct.pack('<4I8s4x', 1, 28, 8192, 0, b'APPIDLE')
            return super().read(address, size)

    class Done(Exception):
        pass

    class Plan(plans.Plan):
        def __init__(self, source, platform=None):
            self.platform, self.image = platform, Empty()
            self.source, self.tail, self.edits, self.features = self.image.data, bytearray(), [], {}

        def edit(self, address, replacement, name, expected=None):
            if expected is None or len(expected) != len(replacement):
                raise SystemExit(f'{name}: the builder does not say what it replaces')
            self.edits.append([self.image.rom(address, len(replacement)) - self.platform.BASE, bytes(replacement).hex()])

        def finish(self):
            raise Done(self)

    fake = b'not firmware'
    host.Plan, host.extract_eg = Plan, lambda data: b''
    host.sha = lambda data: z7.sha256(data) if data is not fake else container.Z7_CONTAINER_SHA256
    try:
        host.build_image(fake, zig, display_hooks=True)
        raise SystemExit('the host builder has changed')
    except Done as done:
        made = done.args[0]
    edits, tail = sorted(made.edits), bytes(made.tail)
    last = 0
    for at, new in edits:
        if at < last or at + len(new) // 2 > z7.STOCK_SIZE - 2:
            raise SystemExit('edits overlap')
        last = at + len(new) // 2

    size, digest = re.search(r'New EG161080\.BIN \| ([\d,]+) \| ([0-9a-f]{64})', (tree / NOTE).read_text('utf-8')).groups()
    code_size, code = re.search(r'([\d,]+) bytes, SHA-256\s+`([0-9a-f]{64})`', (tree / CODE_NOTE).read_text('utf-8')).groups()
    size, code_size = (int(x.replace(',', '')) for x in (size, code_size))
    if sha(tail[:code_size]) != code or z7.STOCK_SIZE + len(tail) != size:
        raise SystemExit('the compiled code is not the one in the notes')
    return {
        'format': 1,
        'camera': 'Nikon Z 7', 'firmware': 'C 3.80', 'api': 44,
        'source': {'name': 'tylermcm/nikon-z7-extensions', 'commit': commit, 'licence': 'MIT',
                   'build': 'tools/build_z7_module_host.py --display-hooks', 'notes': NOTE},
        'input': {'name': 'Z_7_0380.bin', 'size': container.Z7_CONTAINER_SIZE, 'sha256': container.Z7_CONTAINER_SHA256,
                  'anchor': container.Z7_ZERO_ANCHOR,
                  'samples': container._load_samples('z30_extensions.platform', 'z7_380_zero_samples.json')},
        'program': {'name': 'eg1610_038000.bi', 'size': z7.STOCK_SIZE, 'sha256': z7.STOCK_SHA256},
        'output': {'name': 'EG161080.BIN', 'size': size, 'sha256': digest},
        'code': {'size': code_size, 'sha256': code},
        'edits': edits,
        'append': base64.b64encode(tail).decode(),
    }


if __name__ == '__main__':
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('tree', type=Path)
    a.add_argument('--commit', required=True)
    a.add_argument('--zig', type=Path, required=True)
    a.add_argument('--out', type=Path, required=True)
    o = a.parse_args()
    if not re.fullmatch('[0-9a-f]{40}', o.commit):
        a.error('--commit needs 40 hex digits')
    made = recipe(o.tree.resolve(), o.commit, o.zig.absolute())
    o.out.write_text(json.dumps(made, separators=(',', ':')) + '\n', 'utf-8')
    print(f"{o.out}: {len(made['edits'])} places, {len(base64.b64decode(made['append']))} bytes of code, result {made['output']['sha256']}")
