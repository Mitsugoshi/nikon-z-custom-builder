#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Starts the companion files (Z72SMAIN.BIN) of custom builds on an emulated Cortex-A7 and shows the AF models pictures
from the project's guides. A chosen model must answer like the one in the project's own file, a left-out model must find
nothing. The camera's code is not there: its task calls are answered here and its memory reads as zero, so the picture
styles and the phone transfer stay asleep. Needs node, unicorn and Pillow.

    tests/companion.py packs/z7ii-upstream SOURCE_TREE [PART PARTS]"""
import gzip
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib

from PIL import Image
from unicorn import UC_ARCH_ARM, UC_HOOK_CODE, UC_MODE_ARM, Uc
from unicorn.arm_const import (UC_ARM_REG_CPSR, UC_ARM_REG_LR, UC_ARM_REG_R0, UC_ARM_REG_SP, UC_CPU_ARM_CORTEX_A7)

HERE = Path(__file__).resolve().parent
MODELS = ["local", "bird", "aircraft", "vehicle", "people", "pet"]   # enum z72_subject_af_model
WIDTH, HEIGHT = 384, 256
BASE, STACK, API, STOP = 0xC2000000, 0x50100000, 0x50200000, 0x50300000
CREATE, START, SLEEP = 0x1003BC3C, 0x1003C2F0, 0x10036008
RETURNS = {CREATE: "1eff2fe1", START: "1eff2fe1", 0x1003F000: "1eff2fe1", 0x1003EDD0: "1eff2fe1", SLEEP: "7047"}
# Selections beside those of link-cases.mjs: every model alone, everything without it.
SELECT = """import fs from 'node:fs';
import { cases, only, openPack, without } from %s;
import { linkImage } from %s;
const [folder, out] = process.argv.slice(1), { pack, objects } = openPack(folder), list = cases(pack);
for (const m of %s) { list['only-' + m] = only(pack, m + '_af'); list['no-' + m] = without(pack, m + '_af'); }
for (const [name, picked] of Object.entries(list))
  fs.writeFileSync(`${out}/${name}.bin`, linkImage(pack.link.images['Z72SMAIN.BIN'], objects, picked));
console.log(JSON.stringify(Object.fromEntries(Object.entries(list).map(([name, picked]) => [name, [...picked]]))));"""


class Companion:
    def __init__(self, data):
        magic, abi, target, size, image, bss, entry, count, crc = struct.unpack_from("<4s8I", data)
        assert (magic, abi, target, size) == (b"Z72S", 1, 0x01700072, len(data)), "header"
        assert zlib.crc32(data[:32] + bytes(4) + data[36:]) == crc, "CRC"
        assert not image & 63 and size == 64 + image + 4 * count, "sizes"
        body, last = bytearray(data[64:64 + image]), -1
        for at in struct.unpack_from(f"<{count}I", data, 64 + image):
            value, = struct.unpack_from("<I", body, at)
            assert not at & 3 and last < at <= image - 4 and value < image + bss, "relocation"
            struct.pack_into("<I", body, at, BASE + value)
            last = at
        self.tasks, self.unknown, self.sequence, self.asleep = [], [], 0, False
        cpu = self.cpu = Uc(UC_ARCH_ARM, UC_MODE_ARM)
        cpu.ctl_set_cpu_model(UC_CPU_ARM_CORTEX_A7)
        cpu.mem_map(BASE, image + bss + 0xFFFFF & ~0xFFFFF)
        for start, size in (0x10000000, 0x2000000), (0xC0000000, 0x2000000), (0x50000000, 0x400000):
            cpu.mem_map(start, size)
        cpu.mem_write(BASE, bytes(body))
        cpu.mem_write(API, struct.pack("<3I", 1, 12, 0x01700072))
        for at, code in RETURNS.items():
            cpu.mem_write(at, bytes.fromhex(code))
        cpu.reg_write(UC_ARM_REG_CPSR, 0x1DF)
        cpu.hook_add(UC_HOOK_CODE, self.camera, begin=0x10000000, end=0x11FFFFFF)
        assert self.run(BASE + entry, API) == 0, "the module refused to start"
        assert self.unpack("<I", BASE)[0] == 0x46414442, "no AF mailbox"
        self.mailbox, = self.unpack("<I", BASE + 12)
        self.worker = next(task[2] for task in self.tasks if task[3:] == (80, 8192))

    def unpack(self, form, at):
        return struct.unpack(form, self.cpu.mem_read(at, struct.calcsize(form)))

    def camera(self, cpu, at, size, _):
        """The module called the camera. The return instruction that lies there runs next."""
        if at == SLEEP or at not in RETURNS:
            self.asleep = at == SLEEP
            if not self.asleep:
                self.unknown.append(hex(at))
            return cpu.emu_stop()
        if at == CREATE:
            self.tasks.append(self.unpack("<5I", cpu.reg_read(UC_ARM_REG_R0)))
        cpu.reg_write(UC_ARM_REG_R0, len(self.tasks) if at == CREATE else 0)

    def run(self, at, argument=0):
        self.asleep = False
        for register, value in (UC_ARM_REG_SP, STACK), (UC_ARM_REG_R0, argument), (UC_ARM_REG_LR, STOP):
            self.cpu.reg_write(register, value)
        self.cpu.emu_start(at | 1, STOP, timeout=30_000_000)
        assert not self.unknown, f"unknown camera call {self.unknown}"
        return self.cpu.reg_read(UC_ARM_REG_R0)

    def look(self, model, pixels):
        """One frame through the worker: found, x, y, width, height."""
        self.sequence += 1
        self.cpu.mem_write(self.mailbox + 128, pixels)
        self.cpu.mem_write(self.mailbox, struct.pack("<8I", self.sequence, 0, 0, WIDTH, HEIGHT, model, 1, 0))
        self.run(self.worker & ~1)
        sequence, *answer = self.unpack("<2I4H", self.mailbox + 64)
        assert self.asleep and sequence == self.sequence, "the worker did not answer"
        return answer


def picture(path, box):
    image = Image.open(path).convert("L")
    if not box:   # the middle, 3 to 2
        w, h = image.size
        cw, ch = min(w, h * 3 // 2), min(h, w * 2 // 3)
        box = [(w - cw) // 2, (h - ch) // 2, cw, ch]
    x, y, w, h = box
    return image.crop((x, y, x + w, y + h)).resize((WIDTH, HEIGHT), Image.LANCZOS).tobytes()


def main(folder, tree, part=0, parts=1):
    folder, wrong = Path(folder), 0
    pictures = {name: [picture(Path(tree) / file, box) for file, *box in rows]
                for name, rows in json.loads((HERE / "companion-pictures.json").read_text()).items()}
    look = lambda chip: {name: [chip.look(MODELS.index(name), p) for p in shots] for name, shots in pictures.items()}
    official = json.loads((folder / "pack.json").read_text("utf-8"))["official"]["Z72SMAIN.BIN"]["file"]
    expected = look(Companion(gzip.decompress((folder / official).read_bytes())))
    finds = {name: sum(a[0] for a in answers) for name, answers in expected.items()}
    print(f"{folder.name}: the project's own file finds", finds)
    assert all(finds.values()), "a model finds nothing in its pictures, so this test would prove nothing for it"
    with tempfile.TemporaryDirectory() as temp:
        script = SELECT % (*(json.dumps((HERE / p).resolve().as_uri()) for p in ("link-cases.mjs", "../core/link.js")),
                           json.dumps(list(pictures)))
        lists = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script, folder, temp], text=True))
        different = {}
        for name, picked in lists.items():
            chosen = tuple(f"z72_{m}_af" in picked for m in pictures)
            different.setdefault(((Path(temp) / f"{name}.bin").read_bytes(), chosen), name)
        for (data, chosen), name in list(different.items())[int(part)::int(parts)]:
            try:
                answers = look(Companion(data))
                bad = [m for m, on in zip(pictures, chosen)
                       if (answers[m] != expected[m] if on else any(a[0] for a in answers[m]))]
            except Exception as error:
                bad = [f"{type(error).__name__} {error}"]
            wrong += bool(bad)
            models = ", ".join(m for m, on in zip(pictures, chosen) if on) or "no AF model"
            print(f"{folder.name} {name:16} {len(data):7} bytes  {models}: {'WRONG ' + str(bad) if bad else 'as expected'}", flush=True)
    print(f"{folder.name}: {len(lists)} selections, {len(different)} different files, {wrong} wrong")
    return wrong


if __name__ == "__main__":
    sys.exit(1 if main(*sys.argv[1:]) else 0)
