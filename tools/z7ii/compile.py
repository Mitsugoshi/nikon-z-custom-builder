# SPDX-License-Identifier: MIT
"""Compiles a z7ii-extensions tree into single object files, with exactly the commands its own build script uses."""
from concurrent.futures import ThreadPoolExecutor
import importlib
import itertools
from pathlib import Path
import re
import shutil
import subprocess
import sys

from .rules import ALWAYS_DEFINED, DEFINES


class Captured(Exception):
    pass


class Recorder:
    """Takes the place of the subprocess module: notes the compiler commands and stops before the linker runs."""
    def __init__(self):
        self.commands = []

    def run(self, command, **_):
        if Path(str(command[0])).name.startswith("clang"):
            self.commands.append([str(x) for x in command])
        else:
            raise Captured


def load(tree):
    """Import extensions/build_modules.py of a tree."""
    for name in [n for n in sys.modules if n == "extensions" or n.startswith("extensions.")]:
        del sys.modules[name]
    sys.path.insert(0, str(tree))
    try:
        return importlib.import_module("extensions.build_modules")
    finally:
        sys.path.pop(0)


def capture(scripts, build, keep):
    """Compiler commands of one image. Generated sources and headers are moved to `keep`."""
    module, recorder = scripts.module, Recorder()
    real, check = module.subprocess, scripts.inline_hooks.check
    make = scripts.tempfile.TemporaryDirectory
    folders = []

    class Folder(make):
        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            folders.append(self.name)

        def __exit__(self, *a):
            if Path(self.name).exists() and not Path(self.name).name.startswith("z72-native-module-"):
                shutil.copytree(self.name, keep, dirs_exist_ok=True)
            return super().__exit__(*a)

    original = module.build

    def recorded(*a, **k):
        module.subprocess = recorder
        try:
            return original(*a, **k)
        finally:
            module.subprocess = real

    # The wireless helper holds its own reference to the real module.build, so it is built completely here.
    module.build, scripts.inline_hooks.check, scripts.tempfile.TemporaryDirectory = recorded, lambda *a: None, Folder
    try:
        build()
    except Captured:
        pass
    finally:
        module.build, scripts.inline_hooks.check, scripts.tempfile.TemporaryDirectory = original, check, make
    moved = [f for f in folders if not Path(f).name.startswith("z72-native-module-")]
    return [[re.sub("|".join(map(re.escape, moved)), str(keep), x) for x in c] for c in recorder.commands]


class Compiler:
    def __init__(self, full, custom, work, jobs):
        self.full, self.custom, self.jobs = Path(full), Path(custom), jobs
        self.objects = Path(work) / "objects"
        self.objects.mkdir(parents=True, exist_ok=True)
        self.changed = {p.relative_to(self.custom).as_posix() for p in self.custom.rglob("*")
                        if p.is_file() and p.read_bytes() != (self.full / p.relative_to(self.custom)).read_bytes()}
        self.count = 0

    def parallel(self, function, items):
        with ThreadPoolExecutor(self.jobs) as pool:
            return list(pool.map(function, items))

    def variant(self, command, off, custom):
        """The same command without some switches, for the unchanged or the patched tree."""
        out = [x for x in command if not (x.startswith("-D") and x[2:] in off)]
        if off:   # the project never builds these, so a helper may be left without a caller
            out.insert(out.index("-Werror") + 1, "-Wno-unused-function")
        return [x.replace(str(self.full), str(self.custom)) for x in out] if custom else out

    def source(self, command):
        return command[command.index("-c") + 1]

    def name(self, command):
        path = Path(self.source(command))
        try:
            return path.relative_to(self.full / "extensions").as_posix()
        except ValueError:
            return "generated/" + path.name

    def query(self, command, *flags):
        at = command.index("-c")
        return subprocess.run([*command[:at], *flags, command[at + 1]], check=True, capture_output=True, text=True).stdout

    def depends(self, command):
        return set(self.query(command, "-M").replace("\\\n", " ").split()[1:])

    def variants(self, command, image, choices):
        """choices: possible switch settings ({name: bool}, with ALL). Returns the switches this source really
        depends on, and one command for each different text the compiler would see."""
        switches = [*DEFINES[image], "ALL"]
        files = self.depends(command)
        patched = any(Path(f).is_relative_to(self.full) and
                      Path(f).relative_to(self.full).as_posix() in self.changed for f in files)
        pattern = re.compile("|".join(DEFINES[image]))
        if not patched and not any(pattern.search(Path(f).read_text("utf-8", "replace")) for f in files):
            return [], {"": command}
        texts, commands = {}, {}
        for choice in choices:
            key = tuple(choice[s] for s in switches)
            commands[key] = self.variant(command, {s for s in DEFINES[image] if not choice[s]}, not choice["ALL"])
            texts[key] = self.query(commands[key], "-E", "-P")
        by = decisive(texts)
        found = {}
        for key, line in commands.items():
            found.setdefault("".join("01"[key[x]] for x in by), line)
        return [switches[x] for x in by], found

    def compile(self, commands):
        """Compile and strip. Returns the object files as bytes."""
        def one(numbered):
            number, command = numbered
            out = self.objects / f"{number}.o"
            line = [*command[:command.index("-o") + 1], str(out)]
            subprocess.run(line, check=True)
            # .ARM.attributes stays: ld.lld takes the branch range of the processor from it.
            subprocess.run([OBJCOPY, "--strip-unneeded", "--remove-section=.comment",
                            "--remove-section=.note.GNU-stack", "--remove-section=.llvm_addrsig", str(out)], check=True)
            return out.read_bytes()
        first, self.count = self.count, self.count + len(commands)
        return self.parallel(one, list(enumerate(commands, first)))


OBJCOPY = shutil.which("llvm-objcopy") or shutil.which("llvm-objcopy-20") or "llvm-objcopy"


def decisive(table):
    """table: {settings of all switches: result}. The positions of the switches that change the result."""
    by = list(range(len(next(iter(table)))))
    for s in list(by):
        fewer, seen = [x for x in by if x != s], {}
        if all(seen.setdefault(tuple(k[x] for x in fewer), t) == t for k, t in table.items()):
            by = fewer
    return by


def choices(image, spec, when=()):
    """All switch settings a selection can lead to."""
    names = {f for fs in DEFINES[image].values() for f in fs} | set(when)
    names = sorted({c for f in names for c in spec.clients(image, f)})
    found = []
    for bits in itertools.product((False, True), repeat=len(names)):
        picked = spec.close({n for n, b in zip(names, bits) if b})
        on = spec.entries(image, picked)
        if set(when) <= on:
            choice = {s: all(f in on for f in fs) for s, fs in DEFINES[image].items()}
            for full in (False, True) if picked.issuperset(names) else (False,):
                if {**choice, "ALL": full} not in found:
                    found.append({**choice, "ALL": full})
    return found


def check_switches(commands, image):
    """A switch this script does not know would silently stay on."""
    seen = {x[2:].split("=")[0] for c in commands for x in c if x.startswith("-D")}
    if seen != set(DEFINES[image]) | ALWAYS_DEFINED & seen or not set(DEFINES[image]) <= seen:
        raise SystemExit(f"{image}: the tree uses the switches {sorted(seen)}, the rules know "
                         f"{sorted(set(DEFINES[image]) | ALWAYS_DEFINED)}. Look at them and update tools/z7ii/rules.py.")
