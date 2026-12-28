#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Links the selections of tests/link-cases.mjs with ld.lld -O0 from the same object files and compares every byte
with core/link.js. The objects of everything, linked like the project does it (with merged strings), must also give
the project's own release files. Needs node and ld.lld 20.

    tests/vs_lld.py packs/z7ii-upstream packs/z7ii-fork"""
import binascii
import gzip
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
# extensions/sdk/module.ld of the projects; an empty record at the end of .rodata stands for all left-out features.
SCRIPT = """ENTRY(%s)
SECTIONS {
    . = 0;
    __module_base = .;
    .z72_peer : { KEEP(*(.z72_peer)) }
    .text : { *(.text .text.*) }
    .rodata : { *(.rodata .rodata.*) %s }
    .data : { *(.data .data.*) *(.got .got.*) }
    . = ALIGN(64);
    __image_end = .;
    .bss (NOLOAD) : { *(.bss .bss.*) *(COMMON) }
    . = ALIGN(4);
    __memory_end = .;
    /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.comment*) }
}
"""


def card_file(elf, job):
    """ELF to card file, on its own, not with the code under test. Null pointers of left-out models are no pointers."""
    entry, _, start = struct.unpack_from("<3I", elf, 24)
    sections = [struct.unpack_from("<10I", elf, start + 40 * i) for i in range(struct.unpack_from("<H", elf, 48)[0])]
    table = next(s for s in sections if s[1] == 2)
    names = sections[table[6]][4]
    symbols = [struct.unpack_from("<3I2BH", elf, at) for at in range(table[4], table[4] + table[5], 16)]
    name = lambda s: elf[names + s[0]:elf.index(b"\0", names + s[0])].decode()
    value = {name(s): s[1] for s in symbols}
    image, memory = value["__image_end"], value["__memory_end"]
    data = bytearray(image)
    for _, kind, flags, address, offset, size, *_ in sections:
        if flags & 2 and kind != 8:
            data[address:address + size] = elf[offset:offset + size]
    pointers = []
    for s in sections:
        if s[1] == 9 and sections[s[7]][2] & 2:
            for at in range(s[4], s[4] + s[5], 8):
                where, info = struct.unpack_from("<2I", elf, at)
                if info & 255 == 2 and name(symbols[info >> 8]) not in job["zero"]:
                    pointers.append(where)
    pointers.sort()
    head = struct.pack("<4s15I", job["magic"].encode(), 1, job["target"], 64 + image + 4 * len(pointers), image,
                       memory - image, entry & ~1, len(pointers), *[0] * 8)
    out = bytearray(head + data + struct.pack(f"<{len(pointers)}I", *pointers))
    out[32:36] = struct.pack("<I", binascii.crc32(out))
    return bytes(out)


def lld(temp, job, optimize):
    empty = f". = ALIGN(4); z72_none = .; . += {job['emptySize']};" if job["empty"] else ""
    (temp / "module.ld").write_text(SCRIPT % (job["entry"], empty))
    subprocess.run(["ld.lld", optimize, "-T", "module.ld", "--emit-relocs", "--no-undefined", "-o", "module.elf",
                    *(f"--defsym={s}=0" for s in job["zero"]), *(f"--defsym={s}=z72_none" for s in job["empty"]),
                    *(f"{n}.o" for n in job["objects"])], cwd=temp, check=True)
    return card_file((temp / "module.elf").read_bytes(), job)


def compare(folder):
    wrong = 0
    official = json.loads((folder / "pack.json").read_text("utf-8"))["official"]
    with tempfile.TemporaryDirectory() as temp:
        temp = Path(temp)
        subprocess.run(["node", HERE / "link-cases.mjs", folder, temp], check=True)
        jobs = json.loads((temp / "jobs.json").read_text())
        for job in jobs:
            theirs, ours = lld(temp, job, "-O0"), (temp / job["result"]).read_bytes()
            same = theirs == ours
            wrong += not same
            print(f"{folder.name} {job['name']:16} {job['features']:3} features  {job['file']:12} {len(ours):8} bytes  "
                  f"{'identical' if same else f'DIFFERENT, ld.lld gives {len(theirs)}'}")
            if job["name"] == "all":
                same = lld(temp, job, "-O1") == gzip.decompress((folder / official[job["file"]]["file"]).read_bytes())
                wrong += not same
                print(f"{folder.name} {'the release file':34} {job['file']:12} {'identical' if same else 'DIFFERENT'}")
    return wrong


if __name__ == "__main__":
    packs = [Path(p) for p in sys.argv[1:]] or sorted(p.parent for p in (HERE.parent / "packs").glob("z7ii-*/pack.json"))
    sys.exit(1 if sum(compare(p) for p in packs) else 0)
