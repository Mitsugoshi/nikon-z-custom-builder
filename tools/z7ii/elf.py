# SPDX-License-Identifier: MIT
"""Just enough of ELF32 to see what an object file defines, needs and weighs."""
import struct


class Object:
    def __init__(self, data):
        if data[:7] != b"\x7fELF\x01\x01\x01":
            raise ValueError("not a little-endian ELF32 file")
        start, count, names = *struct.unpack_from("<I", data, 32), *struct.unpack_from("<2H", data, 48)
        sections = [struct.unpack_from("<10I", data, start + 40 * i) for i in range(count)]
        text = lambda table, at: data[table[4] + at:data.index(b"\0", table[4] + at)].decode()
        self.defined, self.weak, self.undefined, self.pointers = set(), set(), set(), 0
        self.size = {"image": 0, "bss": 0}
        self.sections = [text(sections[names], s[0]) for s in sections]
        for s in sections:
            if s[2] & 2:
                self.size["bss" if s[1] == 8 else "image"] += s[5]
            if s[1] == 2:
                for at in range(s[4], s[4] + s[5], 16):
                    name, _, _, info, _, where = struct.unpack_from("<3I2BH", data, at)
                    if info >> 4 and name:
                        name = text(sections[s[6]], name)
                        (self.undefined if not where else self.weak if info >> 4 == 2 else self.defined).add(name)
            if s[1] == 9 and sections[s[7]][2] & 2:
                self.pointers += sum(data[at] == 2 for at in range(s[4] + 4, s[4] + s[5], 8))

    @property
    def card_bytes(self):
        return self.size["image"] + 4 * self.pointers
