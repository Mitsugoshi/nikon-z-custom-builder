#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Makes the pack of a z7ii-extensions tree: compiles every source once and writes pack.json, objects.bin.gz,
files/ and official/. Needs clang, ld.lld (20), llvm-objcopy and patch in PATH. Never reads Nikon firmware.

    tools/make_pack_z7ii.py TREE --id z7ii-upstream --project JKWTCN/z7ii-extensions --commit <40 hex> \\
        --card-set TREE/releases/latest --work /tmp/z7ii --out packs/z7ii-upstream

The card set is the project's own complete build (releases/latest, or the output of its build_ad_card_host.py)."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from urllib.parse import quote

from z7ii import rules
from z7ii.compile import Compiler, capture, check_switches, choices, decisive, load
from z7ii.elf import Object

HERE = Path(__file__).resolve().parent
MARKER = "@BUILD@@"   # as long as a build id
MAIN, SLAVE = "Z72MAIN.BIN", "Z72SMAIN.BIN"
MIB = 1 << 20
LIMITS = {MAIN: {"file": 4 * MIB, "memory": 47 * MIB}, SLAVE: {"file": 4 * MIB, "memory": 15 * MIB, "staged": True}}
LINKER = {"__module_base", "__image_end", "__memory_end"}
# name in the pack and on the card, features that use it, belongs to the licences and notes
CARD = [("Z72APP.BIN", None, False), ("Z72SLV.BIN", None, False), ("Z72NPCAL.BIN", ["z72_flexible_color"], False),
        *((f"SHUTTER{i}.WAV", ["z72_shutter_sound"], False) for i in range(1, 6)),
        *((name, None, True) for name in ("README.md", "LICENSE", "LICENSE-BearSSL.txt", "LICENSE-Menu-Font.txt", "NOTICE"))]
# settings files that settings_of() cannot find, and files a person puts on the card
SETTINGS = {"z72_pixel_shift": ["PC04DEV.CFG", "PC08DEV.CFG", "PC16DEV.CFG", "PC32DEV.CFG"], "z72_burst_playback": ["BURST.IDX"],
            "z72_photo_xpan": ["XPANCROP.CFG", "XPANVIEW.CFG"], "z72_subject_boxes": ["G2AF.CFG"], "z72_g2_controls": ["G2AF.CFG"],
            "z72_module_menu": ["MODULES.CFG"],
            **{f"z72_{f}": ["LUTTIMER.CFG"] for f in ("flexible_color", "film_simulation", "soft_glow", "skin_softening", "date_stamp")}}
# Rows in Custom Settings: labels of the camera's own rows that extra rows stand behind, and features inside a row of the camera.
CUSTOM_ROWS = {"0x26c": ("d", 2)}
INSIDE = {"z72_framing_grid": ("d", 12)}
OWN_FILES = {"z72_flexible_color": ["CUSTOMPC/*.NP3", "LUT/*.LUT", "LUT/*.Y3D"], "z72_date_stamp": ["STAMPSTY.TXT"],
             "z72_composition_reference": [f"Z72REF{i}.RFG" for i in range(1, 7)]}
HOST = {"en": "The camera needs the project's host firmware once. For a first installation use 1.70-r5.1. If Setup Menu > Custom "
              "firmware version shows 1.70-r5, you can keep it when this build is on a CFexpress or XQD card. For an SD card the project "
              "recommends the upgrade to r5.1. This page cannot make the host: follow the project's guide.",
        "zh": "相机需要先安装该项目的宿主固件，只需安装一次。首次安装请使用 1.70-r5.1。「设定菜单 → 自定义固件版本」显示 1.70-r5 时，"
              "从 CFexpress 或 XQD 卡加载无需升级，从 SD 卡加载则建议按项目说明升级到 r5.1。本页不能生成宿主固件，请按项目指南操作。"}
INSTALL = {
    "en": ["Wait until the camera has finished writing, turn it off and take the battery out.",
           "Back up the files with the same names on the card. Keep the folder EXTENSIONS (or Z72EXT): your settings are in it.",
           "Copy all files of this build to the root of one card. If both cards hold Z72APP.BIN, host r5.1 takes the CFexpress or XQD "
           "card and host r5 the SD card.",
           "Put the card and the battery back, turn the camera on and open Setup Menu > Custom firmware version. "
           "A custom build shows \"custom\" and its build id there. From an SD card the menus can take up to 10 seconds to appear.",
           "To go back, take the battery out again and put the old files back, or delete the BIN files that start with Z72."],
    "zh": ["等待相机写卡结束，关机并取出电池。",
           "备份卡上的同名文件。保留 EXTENSIONS（或 Z72EXT）文件夹，设置保存在其中。",
           "将本次生成的全部文件复制到同一张卡的根目录。两张卡都有 Z72APP.BIN 时，r5.1 宿主优先从 CFexpress 或 XQD 卡加载，r5 宿主优先从 SD 卡加载。",
           "装回卡和电池，开机后打开「设定菜单 → 自定义固件版本」。自选功能的版本会显示 custom 和生成编号。从 SD 卡加载时，菜单最多可能需要 10 秒才出现。",
           "要恢复原样，请再次取出电池，放回旧文件，或删除以 Z72 开头的 BIN 文件。"]}

# Beside the list of features, when the camera has a list of its own.
HINT = {"en": "Since v0.49.0 the camera can also switch features off itself, in Setup Menu, Feature modules. They then stay in your files. A feature you leave out here is not in your files, which makes them smaller, and it is not in the camera’s list either.",
        "zh": "从 v0.49.0 起，也可以在相机的「设定菜单 → 功能开关」中停用功能，但这些功能仍在文件中。在本页关闭的功能不会写入文件，文件更小，相机的列表中也没有对应条目。"}


def services_of(scripts):
    """Entries of the project's list that nobody chooses: {entry: features}. They are in when one of these features is in."""
    found = {f"z72_{s}": [f"z72_{c}" for c in clients] for s, clients in scripts.module_registry.SERVICES.items()}
    found.update({s: clients for s, clients in rules.PARTS.items() if s in scripts.FEATURES})
    if not found.keys() <= scripts.FEATURES.keys() or any(c not in scripts.FEATURES or c in found for cs in found.values() for c in cs):
        raise SystemExit("The services do not fit the list of features. Look at module_registry.py and tools/z7ii/rules.py")
    return found


class Rules:
    """The parts of rules.py that apply to this tree."""
    def __init__(self, tree, features, services):
        features = {f: sources for f, sources in features.items() if f not in services}
        self.features, self.services = list(features), services
        self.needs = {f: list(rules.NEEDS.get(f, [])) for f in features}
        def uses(f, function):
            folders = {(tree / "extensions/plugins" / s).parent for s in features.get(f, ())}
            return any(re.search(rf"\b{function}\b", p.read_text("utf-8")) for d in folders for p in d.glob("*.[ch]"))
        for f, function, need in rules.NEEDS_IF_USED:
            if uses(f, function):
                self.needs[f].append(need)
        extra = [x for part, x in rules.WITH_PART.items() if part in services]
        for f, names in ((f, names) for x in extra for f, names in x["needs"].items() if f in features):
            self.needs[f] += names
        one, notes = dict(rules.NEEDS_ONE_OF), dict(rules.NOTES)
        for x in extra:
            one.update(x["one"])
            notes.update(x["notes"])
        self.any = {f: one[f] for f in features if f in one}
        self.notes = {f: notes[f] for f in features if f in notes}
        known = lambda names: [n for n in names if n in features]
        for f in features:
            if known(self.needs[f] + self.any.get(f, [])) != self.needs[f] + self.any.get(f, []):
                raise SystemExit(f"{f} needs a feature this tree does not have")
        self.together = [g for g in rules.TOGETHER if known(g)]
        self.fixed = {f: rules.FIXED[f] for f in features if f in rules.FIXED}
        self.links = {f: self.needs[f] + [m for g in self.together if f in g for m in g if m != f] for f in features}

    def close(self, picked):
        picked, todo = set(picked), list(picked)
        while todo:
            for f in self.links[todo.pop()]:
                if f not in picked:
                    picked.add(f)
                    todo.append(f)
            if not todo:   # like core/select.js: the first one, when none of them is in
                for f, names in self.any.items():
                    if f in picked and not picked & set(names):
                        picked.add(names[0])
                        todo.append(names[0])
        return picked

    def clients(self, image, name):
        """The features that bring a service into an image; of a feature, the feature itself."""
        return [*self.services[name], *rules.USERS[image].get(name, [])] if name in self.services else [name]

    def entries(self, image, picked):
        """The picked features with the services they bring."""
        return set(picked) | {s for s in self.services if set(picked) & set(self.clients(image, s))}


def patched_tree(tree, out, version):
    """A second copy of the sources for builds with something left out: small patches and a version with a build id."""
    shutil.copytree(tree / "extensions", out / "extensions")
    failed = []
    for patch in sorted((HERE / "patches/z7ii").glob("*.patch")):
        reason, only = (patch.read_text("utf-8").splitlines() + [""])[:2]
        only = re.match(r"Only for trees (with|without): (.+)", only)
        if only and (tree / only[2]).exists() != (only[1] == "with"):
            continue
        print("patch:", reason)
        done = subprocess.run(["patch", "-p0", "-F0", "-s", "--no-backup-if-mismatch", "-d", out, "-i", patch],
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        if done.returncode:
            failed.append(f"{patch.name}: {' '.join(done.stdout.split())}")
    if failed:
        if "GITHUB_ACTIONS" in os.environ:
            print(*(f"::error::Patch does not fit {version}: {f}" for f in failed), sep="\n")
        raise SystemExit(f"Renew these patches for {version}, or delete them if the project has fixed it:\n  " + "\n  ".join(failed))
    header = out / "extensions/sdk/core/version.h"
    text, count = re.subn(rf'"{re.escape(version)}"', f'"{version}-custom.{MARKER}"', header.read_text("utf-8"))
    if count != 1:
        raise SystemExit("version.h: expected the version once")
    header.write_text(text, "utf-8")


def units_of(compiler, commands, image, owners, spec, objects, known):
    """Compile one image and describe it for the page."""
    check_switches(commands, image)
    listed = compiler.parallel(lambda c: compiler.variants(c, image, choices(image, spec, owners(compiler.name(c)) or ())),
                               commands)
    built = iter(compiler.compile([line for _, found in listed for line in found.values()]))
    # The main image has a record of every feature, also of those that share the sources of another one.
    units, features = [], {f: [] for f in [*spec.features, *spec.services]} if image == "main" else {}
    for number, (command, (by, found)) in enumerate(zip(commands, listed)):
        name = compiler.name(command)
        numbers = {key: add(objects, known, next(built)) for key in found}
        same = decisive(numbers)   # a different text can still give the same code
        numbers = {"".join(key[x] for x in same): n for key, n in numbers.items()}
        by = [by[x] for x in same]
        units.append({"name": name, "by": by, "objs": numbers} if by else {"name": name, "obj": numbers[""]})
        who = owners(name)
        if who and len(who) == 1:
            features.setdefault(who[0], []).append(number)
    core = [i for i, u in enumerate(units) if owners(u["name"]) is None]
    return {"units": units, "core": core, "features": features}


def add(objects, known, data):
    if data not in known:
        known[data] = len(objects)
        objects.append(data)
    return known[data]


def neutral(compiler, command, tree, work, spec, image, objects, known):
    """Neutral answers, one unit per feature, taken when something still calls into a feature that is left out."""
    names, lines = [], []
    for f in [*spec.features, *spec.services]:
        own = set()
        for n in image["features"].get(f, ()):
            unit = image["units"][n]
            own |= Object(objects[unit["obj"] if "obj" in unit else max(unit["objs"].values())]).defined
        answers = [a for function, a in rules.ABSENT.get(f, {}).items() if function in own]
        if not answers or f in spec.fixed:
            continue
        source = work / f"absent_{f}.c"
        headers = "".join(f'#include "{h}"\n' for h in dict.fromkeys(h for h, _ in answers))
        source.write_text("/* SPDX-License-Identifier: MIT */\n" + headers + "".join(t + "\n" for _, t in answers), "ascii")
        line = [x for x in command if not (x.startswith("-D") and x[2:] in rules.DEFINES["main"])]
        at = line.index("-c")
        lines.append([*line[:at], f"-I{tree / 'extensions'}", "-c", str(source), *line[at + 2:]])
        names.append(f)
    for f, data in zip(names, compiler.compile(lines)):
        image["absent"][f] = len(image["units"])
        image["units"].append({"name": f"absent/{f}.c", "obj": add(objects, known, data)})


def linked(image, picked, parsed):
    """The units a selection takes, like core/link.js. Returns (units, problems)."""
    picked = picked | {s for s, clients in image["services"].items() if picked & set(clients)}
    on = {s: all(f in picked for f in fs) for s, fs in image["defines"].items()}
    pick = lambda u: u["obj"] if "obj" in u else u["objs"].get("".join("01"[on[s]] for s in u["by"]))
    chosen = [pick(u) for u in image["units"]]
    owned = {n: f for f, ns in image["features"].items() for n in ns}
    absent = {n: f for f, n in image["absent"].items()}
    start = set(image["core"]) | {n for n, f in owned.items() if f in picked}
    problems, table = [], {}
    for n, obj in enumerate(chosen):
        if n in start or n not in owned and (n not in absent or absent[n] not in picked):
            if obj is None:
                if n in start:
                    problems.append(f"{image['units'][n]['name']} has no object for this selection")
                continue
            for s in parsed[obj].defined | parsed[obj].weak:
                table.setdefault(s, n)
    free = LINKER | {s for f, s in image["zero"].items() if f not in picked} | (set(spec_features(image)) - picked)
    used, todo = set(start), sorted(start)
    while todo and not problems:
        n = todo.pop()
        for s in parsed[chosen[n]].undefined - free:
            if s not in table:
                problems.append(f"{image['units'][n]['name']} needs {s}, and nothing in this selection has it")
            elif table[s] not in used:
                used.add(table[s])
                todo.append(table[s])
    return used, problems


def spec_features(image):
    return image["registry"]


def check_rules(images, spec, parsed):
    """Every feature alone, and everything without one feature, must be complete."""
    problems = set()
    for name, image in images.items():
        full, bad = linked(image, set(spec.features), parsed)
        left = {i for i in range(len(image["units"])) if i not in full} - set(image["absent"].values())
        problems |= {*bad, *(f"{name}: {image['units'][i]['name']} is not used by anything" for i in left)}
        for f in spec.features:
            alone = spec.close({f, *spec.fixed})
            rest = {x for x in spec.features if f not in spec.close({x})} | set(spec.fixed)
            for picked in (alone, rest):
                problems |= {f"{name}, {'only' if picked is alone else 'without'} {f}: {p}" for p in linked(image, picked, parsed)[1]}
    if problems:
        raise SystemExit("The rules do not fit this tree:\n  " + "\n  ".join(sorted(problems)))


def menu_rows(tree, features):
    """Rows of the module in the camera's Custom Settings, in list order, and how many rows the camera has in each group (docs/DESIGN.md)."""
    source, rows, items = tree / "extensions/sdk/menu/menu_placement.c", [], {}
    if source.is_file():
        text = source.read_text("utf-8-sig")
        bounds = re.search(r"groups\[3\]=\{\{(\d+),(\d+)\},\{(\d+),(\d+)\},\{(\d+),(\d+)\}\};", text)
        items = {g: int(bounds[2 * i + 2]) - int(bounds[2 * i + 1]) for i, g in enumerate("adf")}
        for name, host, anchor, order in re.findall(r"^\s*P\((\w+),([A-Z]+),(\w+),(\d+)\)", text, re.M):
            if host not in ("A", "D", "F"):
                continue
            group = host.lower()
            after = items[group] if anchor == "Z72_ANCHOR_END" else 0 if anchor == "0" else CUSTOM_ROWS[anchor][1]
            rows.append((group, after, int(order), features.index(f"z72_{name}"), {"feature": f"z72_{name}", "group": group, "after": after}))
    rows += [(group, item - .5, 0, 0, {"feature": f, "group": group, "item": item}) for f, (group, item) in INSIDE.items() if f in features]
    return [r[-1] for r in sorted(rows, key=lambda r: r[:4])], items


def settings_of(tree, sources):
    found = set()
    for source in sources:
        text = (tree / "extensions/plugins" / source).read_text("utf-8")
        for header in re.findall(r'#include "([\w.]+)"', text):   # some features keep their settings in a header of their own
            if (tree / "extensions/plugins" / source).with_name(header).is_file():
                text += (tree / "extensions/plugins" / source).with_name(header).read_text("utf-8")
        names = dict(re.findall(r'#define (\w+) ("[A-Z0-9_]+")', text))
        for name in re.findall(r'Z72_EXTENSION_SETTINGS\(("?\w+"?)', text):
            found.add(names.get(name, name).strip('"') + ".CFG")
        found |= set(re.findall(r'[{,]"([A-Z0-9_]+\.CFG)"', text))
    return found


def write_gz(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(data, 9, mtime=0))
    return hashlib.sha256(data).hexdigest()


def dump(value, depth):
    """JSON with one line per feature, unit and so on, so that changes between releases stay readable."""
    if depth and isinstance(value, dict) and value:
        return "{\n" + ",\n".join(f"{json.dumps(k)}: {dump(v, depth - 1)}" for k, v in value.items()) + "\n}"
    if depth and isinstance(value, list) and value and isinstance(value[0], dict):
        return "[\n" + ",\n".join(dump(v, 0) for v in value) + "\n]"
    return json.dumps(value, ensure_ascii=False, separators=(",", ":") if not depth else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("tree", type=Path)
    parser.add_argument("--id", required=True)
    parser.add_argument("--project", required=True, help="owner/name on GitHub")
    parser.add_argument("--commit", required=True)
    parser.add_argument("--card-set", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--work", required=True, type=Path, help="new folder for copies of the tree and object files")
    parser.add_argument("--jobs", type=int, default=os.cpu_count())
    args = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{40}", args.commit):
        parser.error("--commit needs all 40 digits")
    work, tree = args.work.resolve(), args.work.resolve() / "full"
    work.mkdir(parents=True)
    shutil.copytree(args.tree / "extensions", tree / "extensions", ignore=shutil.ignore_patterns("__pycache__"))
    version = re.search(r'Z72_MODULE_VERSION "([^"]+)"', (tree / "extensions/sdk/core/version.h").read_text("utf-8-sig"))[1]
    patched_tree(tree, work / "custom", version)

    scripts = load(tree)
    spec = Rules(tree, scripts.FEATURES, services_of(scripts))
    commands = {MAIN: capture(scripts, scripts.build, work / "generated-main"),
                SLAVE: capture(scripts, scripts.build_slave, work / "generated-slave")}
    print({k: len(v) for k, v in commands.items()}, "sources")
    compiler, objects, known, images = Compiler(tree, work / "custom", work, args.jobs), [], {}, {}
    owner = {"plugins/" + s: [f] for f, sources in scripts.FEATURES.items() for s in sources}
    owner.update({s: [f] for s, f in rules.OWNERS.items()})

    def slave_owner(name):
        """None: always in. A list with several names, or an empty one: taken when a symbol is missing."""
        if not name.startswith("plugins/"):
            return [] if name == "sdk/core/runtime.c" else None
        return rules.SLAVE_OWNERS[name.split("/")[1]]

    for name, image, owners in (MAIN, "main", owner.get), (SLAVE, "slave", slave_owner):
        found = units_of(compiler, commands[name], image, owners, spec, objects, known)
        images[name] = {"magic": "Z72M" if name == MAIN else "Z72S", "target": scripts.module.TARGET, "entry": "z72_main",
                        "limit": LIMITS[name], **({"marked": True} if name == MAIN else {}),
                        "defines": {**rules.DEFINES[image], "ALL": spec.features}, **found, "absent": {}, "zero": {},
                        "services": {s: spec.clients(image, s) for s in spec.services},
                        "registry": [*spec.features, *spec.services] if name == MAIN else []}
        print(name, len(found["units"]), "units", sum("by" in u for u in found["units"]), "with variants",
              len(objects), "objects so far")
    neutral(compiler, commands[MAIN][0], tree, work, spec, images[MAIN], objects, known)
    images[SLAVE]["zero"] = {f"z72_{model.lower()}_af": symbol for model, _, symbol in scripts.SLAVE_MODELS}
    parsed = [Object(o) for o in objects]
    check_rules(images, spec, parsed)

    # The shared empty record: as large as the record of a feature.
    probe = work / "probe.c"
    probe.write_text('#include "features.h"\nchar size[sizeof(struct z72_feature)]={1};\n', "ascii")
    line = commands[MAIN][0]
    at = line.index("-c")
    images[MAIN]["empty"] = {"size": Object(compiler.compile([[*line[:at + 1], str(probe), *line[at + 2:]]])[0]).size["image"]}

    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    for folder in ("files", "official"):
        shutil.rmtree(out / folder, ignore_errors=True)
    card, official = [], {}
    (out / "files").mkdir()
    for name, when, info in CARD:
        if when and not set(when) & set(spec.features):
            continue
        shutil.copyfile(args.card_set / name, out / "files" / name)
        card.append({"name": name, "file": f"files/{name}", "sha256": hashlib.sha256((args.card_set / name).read_bytes()).hexdigest(), **({"when": when} if when else {}), **({"info": True} if info else {}),
                     **({"optional": True} if name.endswith(".WAV") else {})})
    for name in images:
        official[name] = {"file": f"official/{name}.gz",
                          "sha256": write_gz(out / f"official/{name}.gz", (args.card_set / name).read_bytes())}

    # Is this the build that the project itself gives out? The page must not call any other one a release.
    release = args.tree / "releases/latest"   # not in the working copy
    released = all((release / n).is_file() and (release / n).read_bytes() == (args.card_set / n).read_bytes() for n in images)

    size, parts = dict.fromkeys(spec.features, 0), {s: {"for": dict.fromkeys(clients, 0)} for s, clients in spec.services.items()}
    for name, image in images.items():
        for number, u in enumerate(image["units"]):
            who = owner.get(u["name"]) if name == MAIN else slave_owner(u["name"])
            if who:
                best = u["obj"] if "obj" in u else u["objs"][max(u["objs"])]
                if who[0] in size:
                    size[who[0]] += parsed[best].card_bytes
                for f in image["services"].get(who[0], ()):   # what this feature brings along
                    parts[who[0]]["for"][f] = parts[who[0]]["for"].get(f, 0) + parsed[best].card_bytes
    index, position = [], 0
    for o in objects:
        index.append([position, len(o)])
        position += len(o)
    digest = write_gz(out / "objects.bin.gz", b"".join(objects))
    for image in images.values():
        del image["registry"]
    url = f"https://github.com/{args.project}"
    menu, items = menu_rows(args.tree, spec.features)
    features = [{"id": f, "needs": spec.needs[f], **({"needsOne": spec.any[f]} if f in spec.any else {}), "size": size[f], **({"fixed": spec.fixed[f]} if f in spec.fixed else {}),
                 **({"note": spec.notes[f]} if f in spec.notes else {}),
                 "settings": sorted(settings_of(tree, scripts.FEATURES[f]) | set(SETTINGS.get(f, []))),
                 **({"ownFiles": OWN_FILES[f]} if f in OWN_FILES else {})} for f in spec.features]
    pack = {
        "format": 1, "id": args.id, "camera": "Nikon Z 7II", "firmware": "C 1.70", "kind": "link",
        "source": {"name": args.project, "url": url, "version": version, "commit": args.commit, "licence": "MIT",
                   "author": args.project.split("/")[0], **({"released": True} if released else {})},
        "host": {"needs": {"en": "1.70-r5.1 or r5", "zh": "1.70-r5.1 或 r5"}, "guide": f"{url}/blob/{args.commit}/docs/quick-start.md#install-the-host-firmware",
                 "guideZh": f"{url}/blob/{args.commit}/docs/quick-start.md#{quote('刷入宿主固件')}", "text": HOST},
        **({"hint": HINT} if "z72_module_menu" in spec.features else {}),
        "install": INSTALL, "features": features, "together": spec.together, "conflicts": [],
        "parts": parts,
        "menu": menu, "menuItems": items,
        "start": "Z72APP.BIN", "card": card, "official": official,
        "link": {"objects": "objects.bin.gz", "sha256": digest, "index": index,
                 "marker": {"text": MARKER, "encodings": ["ascii", "utf16le"]}, "images": images}}
    lines = [f'"{k}": {dump(v, 4 if k == "link" else 1 if k in ("features", "parts", "menu", "card", "official") else 0)}' for k, v in pack.items()]
    (out / "pack.json").write_text("{\n" + ",\n".join(lines) + "\n}\n", "utf-8")
    json.loads((out / "pack.json").read_text("utf-8"))
    print(f"{args.id} {version}: {len(spec.features)} features, {len(objects)} objects, {position} bytes, "
          f"{(out / 'objects.bin.gz').stat().st_size} packed")


if __name__ == "__main__":
    main()
