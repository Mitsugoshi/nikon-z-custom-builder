# Design

A static web page. The person picks a camera, sees every feature with a description, switches off what they do not want, presses
**Build** and gets the files for the memory card. Nothing to install, no login, no server, and it works on a phone.

No compiler runs in the page. For each release of a camera project, a script compiles the sources once into a **pack**.
The page only joins the ready-made parts ("link" packs) or picks the matching ready-made file ("prebuilt" packs).

Rules
- Everything is on by default. All on = the project's own full build, unchanged.
- No Nikon firmware is in this repository or in the pages, and nothing is sent anywhere. The main page makes card files only and never
  asks for firmware. For the one-time camera host it links to each project's own guide.
- One page does need Nikon's file: `z7-host.html` makes the camera host for the Z 7. It reads the person's own copy of the update file in
  the browser. It takes only Nikon's original and hands out only the one result that has run on a camera, both by SHA-256. There is no
  way around these two checks. It says what a failed update can do, and the person confirms this before the file can be saved.
- The files of one build belong together. The page always gives all of them, plus licences, SHA256SUMS and BUILD.TXT.
- Sources stay with their projects: packs name the exact commit, the licence and the author.
- A pack is pinned to a commit. Updates come through a checked script, never "latest" at run time.

## Layout
    index.html  app.js  style.css      the page (plain ES modules, no framework, no build step)
    core/link.js                       ELF object reader and linker, CRC32; runs in browsers and Node
    core/select.js                     selection rules
    core/build.js                      pack + selection -> card files
    core/zip.js                        ZIP writer (store only)
    core/sha256.js                     SHA-256, also for pages opened from a file
    core/card.js                       writes to a chosen folder: backup, write, read back
    core/worker.js                     runs core/build.js away from the page
    z7-host.html  z7-host.js           the page that makes the camera host for the Z 7
    core/host.js                       Nikon's update file + recipe -> camera host
    ui.js                              small helpers of both pages
    text.js                            all wording of both pages, English and Chinese
    guide.js                           which camera buttons a feature uses, which lists are steps (read from the guides by hand)
    fonts/                             the typeface of the page and its licence
    packs/index.json                   cameras and packs shown on the page
    packs/<id>/pack.json               manifest (below)
    packs/<id>/texts.json              names, descriptions, guides, pictures
    packs/<id>/objects.bin.gz          link packs: all object files, one after the other
    packs/<id>/variants/*.bin.gz       prebuilt packs
    packs/<id>/files/*                 files copied to the card as they are
    packs/<id>/official/*.gz           the project's release files, used when everything is on
    packs/z7-tylermcm/host.json        recipe for the camera host of the Z 7 (below)
    tools/                             scripts that make packs and texts
    tests/                             node --test, plus Python checks against ld.lld
    .github/workflows/                 publish the page; look for new releases and propose new packs

## The page
One page, drawn by app.js from the pack. The parts are the same at every width; style.css puts them in their places, and `place()` in
app.js moves the few that need another parent (search, notice, details, files).

    from 1180 px    the bar at the left, the list, and at the right one thing at a time: the camera, the open feature or the files
    from 960 px     the bar and the list; details open below their row, the files stand at the end
    below           one column; the bar is a block above the list, and the search stays at the top while the list scrolls

- The bar (`#side`) holds the groups with their counts, "All on" and "All off", the link and the list "Left out" (`#left`, folded with its
  title). A group shows its total only, or "12 of 14" when something is left out. A press on a group or on a left-out feature goes there.
  The group in view is marked. During a search the groups stay where they are and show their hits; one without hits cannot be pressed.
- The search looks in names, menu places and texts of both languages, all words must be in the feature. When a hit is only in the text,
  the row says so. Down and Enter lead from the search into the list.
- "All on" never switches anything off. It names what stays off because it cannot be combined, or because it is off at the start. "All on",
  "All off" and every change that takes other features along can be undone. The message (`#said`) stands on the foot of
  the page, over the list and not in it: a press on a switch moves nothing. What gets longer above the list, such as "Left out" on a phone,
  is made up for by `steady()`, because not every browser does that itself.
- The head of the list names the camera. The table of cameras is folded once one is chosen or remembered, "Change camera" opens it.
  Below 1180 px host, version and licence are folded under the title, so that the search is in the first view.
- Every feature has one ON/OFF switch (`onOff()`, `role="switch"`): in the last column of its row, and beside the title when it is open
  at the right. ON and OFF differ in the word and in how light the cell is. The accent colour is not used for the column, because
  most of the list is on. A feature that is always in shows a plain "ON" with "always in". Both words stand in boxes of one size.
- One switch at the top right (`#lang`) changes the language: EN, 中文 and a thumb under the one in use. Nothing is lost by it: `draw()` writes
  the words again and keeps the open feature, the search, the selection, the finished files, the messages and the place in the page.
- The files of the last build are kept. They come back when the selection is the same again.
- Menu numbers follow the selection (`core/menu.js`). The guides' own words keep the numbers of the full build; when one of them is another
  in this selection, a note above the text says which (`numbers()`, `moved()`).
- Accent colour: only for what can be pressed or is picked. Titles and headings have the normal text colour.
- The notice "Unofficial, not from Nikon ..." stands in the foot beside Build, always in sight; on a narrow screen it is at the top.
- Keys: Up and Down move through the names (and open them on a wide screen) or through the switches, Space and Enter switch, a second
  Enter on a name goes to its text, Escape comes back. The keys of the browser are left alone.

## The page for the Z 7 host
`z7-host.html` has the look and the language switch of the main page. Its parts stand in the order of the work: what it makes, whom it is
for and the risk, get Nikon's file, make the host, install it, get the features. From 1180 px camera and risk stand at the right and stay
in sight.

- The file is chosen or dropped; a drop beside the box counts too. Of a file with a wrong size only the two ends are read, to say what it is.
- The work runs in the page, not in a worker. Before each step the page shows its name and waits until the browser has drawn it.
- "Save" works after the person has ticked that the camera fits and that the risk is clear. That holds until the page is loaded again.
- Another file can be chosen after an error and after a success. The memory of the last result is freed then.
- The text of an error depends on its code. After "decode", "program" and "result" the page shows a line for a report.

## packs/index.json
    { "format": 1,
      "packs": [ { "id": "z7ii-upstream", "was": ["an older id, for old links"] | absent, "camera": "Nikon Z 7II", "firmware": "C 1.70",
                   "title": {"en": "...", "zh": "..."}, "note": {"en": "...", "zh": "..."}, "path": "packs/z7ii-upstream/" } ],
      "elsewhere": [ { "camera": "Nikon Z 30", "firmware": "C 1.20", "project": "WonderLantern/wonder-lantern-z30",
                       "url": "https://...", "note": {"en": "...", "zh": "..."} } ] }

## packs/<id>/pack.json
    { "format": 1, "id": "...", "camera": "Nikon Z 7II", "firmware": "C 1.70", "kind": "link" | "prebuilt",
      "source": { "name": "JKWTCN/z7ii-extensions", "url": "https://github.com/...", "version": "v0.46.0", "commit": "<40 hex>",
                  "licence": "MIT", "author": "JKWTCN", "released": true | absent },
      "host": { "needs": "1.70-r5" | {"en", "zh"}, "page": "z7-host.html" | absent, "guide": "https://...", "text": {"en": "...", "zh": "..."} },
      "install": { "en": ["step", ...], "zh": [...] },
      "hint": {"en": "...", "zh": "..."} | absent,
      "features": [ { "id": "z72_x", "needs": ["z72_y"], "needsOne": ["z72_v", "z72_w"] | absent, "note": {"en", "zh"} | absent, "size": 2016, "fixed": {"en": "...", "zh": "..."} | absent,
                      "settings": ["X.CFG"], "ownFiles": ["Y.WAV"] | absent, "default": false | absent } ],
      "parts": { "z72_p": { "for": {"z72_x": 7578} } } | absent,
      "together": [["z72_a", "z72_b", "z72_c"]],
      "conflicts": [["z72_a", "z72_b"]],
      "menu": [ {"feature": "z72_c", "group": "d", "after": 14}, {"feature": "z72_grid", "group": "d", "item": 12} ],
      "menuItems": {"d": 14},
      "start": "Z72APP.BIN",
      "card": [ { "name": "Z72APP.BIN", "file": "files/Z72APP.BIN", "sha256": "...",
                  "when": ["z72_flexible_color"] | absent } ],
      "official": { "Z72MAIN.BIN": { "file": "official/Z72MAIN.BIN.gz", "sha256": "..." } },
      "link": { ... } | absent, "prebuilt": { ... } | absent }

`features` keeps the project's own order. `needs` lists direct needs only. `needsOne` is for a feature that works with any one of
several others: the first one is added when none is in, and the feature goes with the last one. `note` is a warning that holds for
builds of this page only; it stands before the project's own warnings. `hint` is added to the line above the list.
`parts` are pieces that several features share and that do nothing alone (the JPEG pipeline, for example). Nobody chooses them, so
they are not in `features` and not in links: they are in as soon as a feature under `for` is. The numbers are the bytes the part
brings for that feature. The page shows them under each of these features, BUILD.TXT lists them. `together` groups are switched on and off as one.
`fixed` features are always in. `default: false` is only for a feature that would stop the others from working, or that the
project leaves out of its own release file. Its first warning says why.
`card` files with `when` are added if one of the named features is in. `info: true` marks files that are not for the camera
(licences, notes): they go into the folder CUSTOM-BUILDER-INFO on the card and in the ZIP, together with BUILD.TXT and
SHA256SUMS. `optional: true` marks files the camera also works without (sample sounds): they are in the ZIP and in
"Save to card", but "Save files" does not start a download for them, and they never replace a file that is already on the card.
`start` is the file the camera looks for. "Save to card" removes it first and writes it last, so a half-written card starts nothing.
Every `sha256` is that of the unpacked file; a file without one is not used. A pack without `official` builds the full selection like any other.
`host.page` is a page of this site that makes the host; it is linked before `guide`. The one-file version links to the published page,
or leaves the link out without `--home`.
`ownFiles` are files the feature reads from the card and the person has to make; `settings` are written by the camera.
`source.released` says that the `official` files are those the project itself gives out. Without it the page only calls them the
full build of this version. `official` is what the normal selection gives. Leave it out if a `default: false` feature is in the project's release file.

### link
    "link": { "objects": "objects.bin.gz", "sha256": "...", "index": [[offset, length], ...],     // one per object file
              "marker": { "text": "<placeholder in the version string>", "encodings": ["ascii", "utf16le"] },
              "images": { "Z72MAIN.BIN": { "magic": "Z72M", "target": 24117362, "entry": "z72_main",
                          "limit": { "file": 4194304, "memory": 49283072, "staged": true | absent },
                          "marked": true | absent,                             // the image holds the marker text
                          "defines": { "Z72_PHOTO_XPAN": ["z72_photo_xpan"],   // on when all named features are in
                                       "ALL": [every feature id] },            // off in every custom build
                          "units": [ { "name": "sdk/core/startup.c", "obj": 0 },
                                     { "name": "plugins/live_lut/still_jpeg.c", "by": ["Z72_PHOTO_XPAN"], "objs": {"0": 5, "1": 6} } ],
                          "core": [unit numbers always linked], "features": { "z72_x": [unit numbers] },
                          "absent": { "z72_framing_grid": unit number of its neutral answers },
                          "empty": { "size": 212 } | absent,                   // shared empty record for left-out features
                          "services": { "z72_p": ["z72_x"] } | absent,         // the parts of this image and the features that use them
                          "zero": { "z72_bird_af": "z72_bird_af_infer" } } } }  // symbol becomes a null pointer when left out

Units in `core` are always linked, those in `features` when the feature is in. Units in neither list (shared helpers) and in
`absent` (of features that are out) are added when a symbol is missing. `features` of an image with `empty` lists every
feature id, also with no units: the ids are the names of the records, and a left-out one becomes the empty record.
`services` are handled like features: the linker adds those that have a picked user before it chooses the units.
A key of `objs` has one character per name in `by`, 1 for on. The build id takes the place of the marker text before the CRC is
made; a shorter one is filled up with zeros. `limit.memory` counts image and BSS; with `staged` the rounded file size counts
too, because the camera keeps the file next to the image while it loads. The number of buttons, menu rows and so on needs no
limit: leaving features out only makes them fewer.
`ALL` separates the project's own objects from those of custom builds (version with the build id, patches in
`tools/patches/`). A pack is only written when every feature alone, and everything without it, has all its symbols.
`tools/z7ii/rules.py` says what the code cannot say itself: which shared parts there are, what a feature needs to be of use, and
what has to be answered when a feature is out.
Line 1 of a patch says what it is for. Line 2 can limit it: `Only for trees with: PATH` or `Only for trees without: PATH`.
When patches no longer fit, the tool names all of them. The daily job shows the names as errors.

### prebuilt
    "prebuilt": { "name": "Z7APP.BIN", "switches": ["feature ids, one per character of the key"],
                  "files": { "1111011": { "file": "variants/1111011.bin.gz", "sha256": "...", "bytes": 181800,
                             "official": true | absent } } }     // the project's own release file, when `official` above is left out

## packs/z7-tylermcm/host.json
    { "format": 1, "camera": "Nikon Z 7", "firmware": "C 3.80", "api": 44, "source": { name, commit, licence, build, notes },
      "input": { "name": "Z_7_0380.bin", "size", "sha256", "anchor", "samples": [positions that are zero, to find the mask] },
      "program": { "name", "size", "sha256" },          // the camera program inside the update file
      "output": { "name": "EG161080.BIN", "size", "sha256" },   // the host that ran on the project's camera, from its notes
      "code": { "size", "sha256" },                     // the compiled loader at the start of "append"
      "edits": [[position, "new bytes as hex"]],        // in order, not overlapping
      "append": "base64" }                              // the project's code, put behind the program
Made by `tools/make_z7_host.py` without Nikon firmware. It holds positions, sizes, checksums and the project's own code. The bytes that an
edit replaces are not written down.

## packs/<id>/texts.json
    { "format": 1, "groups": [ { "id": "photo", "name": {"en": "...", "zh": "..."} } ],
      "features": { "z72_x": { "group": "photo", "name": {"en","zh"}, "summary": {"en","zh"},
                    "about": { "en": [ {"k": "p" | "li" | "h", "t": "text"} ], "zh": [...] },
                    "warnings": { "en": ["..."], "zh": ["..."] },
                    "state": "camera" | "partly" | "offline" | "unknown", "stateNote": {"en","zh"},
                    "where": {"en","zh"} | absent, "zhBy": "builder" | absent, "translated": ["about.zh"] | absent,
                    "guide": "https://github.com/...", "guideZh": "https://github.com/..." | absent,
                    "images": [ {"url": "https://raw.githubusercontent.com/...", "alt": {"en","zh"}} ] } },
      "parts": { "z72_p": { "name": {"en","zh"}, "text": {"en","zh"} } } | absent }      // the shared parts of pack.json
The page needs this file: without it there is no list, because the warnings are in it. A pack without texts has empty `groups` and `features`.
Texts are taken from the project at the pinned commit. A missing text is left out, never invented. What a project has in one language
only is translated in `tools/translations.json` (`{"zh": {English: Chinese}, "en": {Chinese: English}}`); `translated` names those parts.
A sentence that changes in a new release loses its translation and is listed until it gets a new one.
`where` names the place in the camera's menu. A number in Custom Settings is written as `{z72_c}`, or `{z72_c:2}` for the second row of
a feature, because it depends on the selection (see Menu numbers). A part in `[ ]` is shown only when its number exists.
`zhBy: "builder"`: the Chinese summary is a short translation made here, not a text of the project. `guide` opens the English part of a guide in two languages, `guideZh` the Chinese part. At most 4 `images`.
For a feature with `default: false` the first warning is shown as the reason.

`tools/make_texts.py` makes this file from the project's own documents. A map in `tools/feature_map/` points at the texts (a second
`--map` changes single entries for a fork) and holds the few words written by hand: names without a README row, menu places, picture
descriptions and labels in front of a quote. The script stops without writing when the README tables have another shape, lists every
text it no longer finds as LOST (exit code 1 with `--strict`), and puts features it does not know into the group "new".

## Menu numbers
Rows of the module in the camera's Custom Settings (a13, d17 ...) close up when a feature is left out, as in the camera's own menus. So
the page and BUILD.TXT work the numbers out from the selection. `menu` lists the rows in the order of the camera's list: `after` = a
row of its own behind Nikon's item number `after` of that group, `item` = settings inside Nikon's own item. `menuItems` is how many
items Nikon has in a group. Number of an own row = `after` + the included own rows up to and with it; number of a Nikon item = its
number + the included own rows before it. The Z 7II module works this out itself when it starts (`menu_placement.c`), the Z 7 module when
it is compiled. The guides of the projects use the numbers of the full build.

## core
    menu.js     codes(pack, picked) -> Map(id -> ["d17"]); place(where, codes) -> text; shifted(pack, picked) -> Nikon's items that move
    link.js     linkImage(image, objects, picked:Set, {marker}) -> Uint8Array  // image = pack.link.images[name], picked = resolved ids
                    objects = [Uint8Array], the parts of the unpacked objects.bin in index order
                    marker = {text, encodings, value}: pack.link.marker plus the build id; ignored by images without it
                crc32(bytes) -> number
    select.js   resolve(pack, picked:Set) -> { picked:Set, added:[{id, because:[ids], how}], errors:[] }  // adds needs, fixed, together
                untick(pack, picked, id)  -> { picked:Set, removed:[ids], why }                          // also removes what needs it
                tick(pack, picked, id)    -> the same plus added, errors                                 // takes out what conflicts
                all(pack), always(pack)   -> Set                                                         // the start, the fixed ones
                encode(pack, picked) -> text, decode(pack, text) -> { picked, unknown, also }            // for links
    build.js    build(pack, picked, read, options?) -> { official:boolean, released:boolean, buildId:string,
                    files:[{name, data:Uint8Array, sha256, start?, info?, optional?}] }
                options: step(name, done, total) for the progress, names {id: name} and page (address) for BUILD.TXT
                read(path relative to the pack) -> Promise<Uint8Array>; gz files are unpacked with DecompressionStream
    buildId = first 8 hex digits of SHA-256 over "<pack id>\n<commit>\n<sorted feature ids, joined by \n>"
    zip.js      zip(files, folder?) -> Uint8Array
    host.js     makeHost(file, recipe, step?, name?) -> { name, data, sha256 }
                step(name) before "check", "make" and "compare"; it may return a promise
                errors have a code: "size" and "file" (not Nikon's original; detail says what it looks like: kind()),
                "decode", "program" and "result" (nothing was made)

BUILD.TXT names camera, project, version, commit, build id, the features that are in and the ones left out, and the link that
restores the selection (`#<pack id>=<feature ids left out, joined by .>`). A feature with `default: false` is only listed
when it is in, as `+<id>`, so older links keep working when a pack gets such a feature. SHA256SUMS is checked from the root
of the card: `sha256sum -c CUSTOM-BUILDER-INFO/SHA256SUMS`.
