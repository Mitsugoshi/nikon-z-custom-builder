# Design

A static web page. The person picks a camera, sees every feature with a description, unticks what they do not want, presses
**Build** and gets the files for the memory card. Nothing to install, no login, no server, and it works on a phone.

No compiler runs in the page. For each release of a camera project, a script compiles the sources once into a **pack**.
The page only joins the ready-made parts ("link" packs) or picks the matching ready-made file ("prebuilt" packs).

Rules
- Everything is ticked by default. All ticked = the project's own full build, unchanged.
- The page never asks for, contains or sends Nikon firmware. It makes card files only and links to each project's own
  guide for the one-time camera host.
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
    text.js                            all wording of the page, English and Chinese
    packs/index.json                   cameras and packs shown on the page
    packs/<id>/pack.json               manifest (below)
    packs/<id>/texts.json              names, descriptions, guides, pictures
    packs/<id>/objects.bin.gz          link packs: all object files, one after the other
    packs/<id>/variants/*.bin.gz       prebuilt packs
    packs/<id>/files/*                 files copied to the card as they are
    packs/<id>/official/*.gz           the project's release files, used when everything is ticked
    tools/                             scripts that make packs and texts
    tests/                             node --test, plus Python checks against ld.lld
    .github/workflows/                 publish the page; look for new releases and propose new packs

## packs/index.json
    { "format": 1,
      "packs": [ { "id": "z7ii-upstream", "camera": "Nikon Z 7II", "firmware": "C 1.70",
                   "title": {"en": "...", "zh": "..."}, "note": {"en": "...", "zh": "..."}, "path": "packs/z7ii-upstream/" } ],
      "elsewhere": [ { "camera": "Nikon Z 30", "firmware": "C 1.20", "project": "WonderLantern/wonder-lantern-z30",
                       "url": "https://...", "note": {"en": "...", "zh": "..."} } ] }

## packs/<id>/pack.json
    { "format": 1, "id": "...", "camera": "Nikon Z 7II", "firmware": "C 1.70", "kind": "link" | "prebuilt",
      "source": { "name": "JKWTCN/z7ii-extensions", "url": "https://github.com/...", "version": "v0.46.0", "commit": "<40 hex>",
                  "licence": "MIT", "author": "JKWTCN", "released": true | absent },
      "host": { "needs": "1.70-r5", "guide": "https://...", "text": {"en": "...", "zh": "..."} },
      "install": { "en": ["step", ...], "zh": [...] },
      "features": [ { "id": "z72_x", "needs": ["z72_y"], "size": 2016, "fixed": {"en": "...", "zh": "..."} | absent,
                      "settings": ["X.CFG"], "ownFiles": ["Y.WAV"] | absent, "default": false | absent } ],
      "together": [["z72_a", "z72_b", "z72_c"]],
      "conflicts": [["z72_a", "z72_b"]],
      "start": "Z72APP.BIN",
      "card": [ { "name": "Z72APP.BIN", "file": "files/Z72APP.BIN", "when": ["z72_flexible_color"] | absent } ],
      "official": { "Z72MAIN.BIN": { "file": "official/Z72MAIN.BIN.gz", "sha256": "..." } },
      "link": { ... } | absent, "prebuilt": { ... } | absent }

`features` keeps the project's own order. `needs` lists direct needs only. `together` groups are ticked and unticked as one.
`fixed` features are always in. `default: false` is only for a feature that would stop the others from working.
`card` files with `when` are added if one of the named features is in. `info: true` marks files that are not for the camera
(licences, notes): they go into the folder CUSTOM-BUILDER-INFO on the card and in the ZIP, together with BUILD.TXT and
SHA256SUMS. `optional: true` marks files the camera also works without (sample sounds): they are in the ZIP and in
"Save to card", but "Save files" does not start a download for them, and they never replace a file that is already on the card.
`start` is the file the camera looks for. "Save to card" removes it first and writes it last, so a half-written card starts nothing.
Every `sha256` is that of the unpacked file. A pack without `official` builds the full selection like any other.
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
                          "zero": { "z72_bird_af": "z72_bird_af_infer" } } } }  // symbol becomes a null pointer when left out

Units in `core` are always linked, those in `features` when the feature is in. Units in neither list (shared helpers) and in
`absent` (of features that are out) are added when a symbol is missing. `features` of an image with `empty` lists every
feature id, also with no units: the ids are the names of the records, and a left-out one becomes the empty record.
A key of `objs` has one character per name in `by`, 1 for on. The build id takes the place of the marker text before the CRC is
made; a shorter one is filled up with zeros. `limit.memory` counts image and BSS; with `staged` the rounded file size counts
too, because the camera keeps the file next to the image while it loads. The number of buttons, menu rows and so on needs no
limit: leaving features out only makes them fewer.
`ALL` separates the project's own objects from those of custom builds (version with the build id, patches in
`tools/patches/`). A pack is only written when every feature alone, and everything without it, has all its symbols.

### prebuilt
    "prebuilt": { "name": "Z7APP.BIN", "switches": ["feature ids, one per character of the key"],
                  "files": { "1111011": { "file": "variants/1111011.bin.gz", "sha256": "...", "bytes": 181800,
                             "official": true | absent } } }     // the project's own release file, when `official` above is left out

## packs/<id>/texts.json
    { "format": 1, "groups": [ { "id": "photo", "name": {"en": "...", "zh": "..."} } ],
      "features": { "z72_x": { "group": "photo", "name": {"en","zh"}, "summary": {"en","zh"},
                    "about": { "en": [ {"k": "p" | "li" | "h", "t": "text"} ], "zh": [...] },
                    "warnings": { "en": ["..."], "zh": ["..."] },
                    "state": "camera" | "partly" | "offline" | "unknown", "stateNote": {"en","zh"},
                    "where": {"en","zh"} | absent, "zhBy": "builder" | absent,
                    "guide": "https://github.com/...", "guideZh": "https://github.com/..." | absent,
                    "images": [ {"url": "https://raw.githubusercontent.com/...", "alt": "..."} ] } } }
Texts are taken from the project at the pinned commit. A missing text is left out, never invented.
`where` names the place in the camera's menu. `zhBy: "builder"`: the Chinese summary is a short translation made here, not a text
of the project. `guide` opens the English part of a guide in two languages, `guideZh` the Chinese part. At most 4 `images`.
For a feature with `default: false` the first warning is shown as the reason.

`tools/make_texts.py` makes this file from the project's own documents. A map in `tools/feature_map/` points at the texts (a second
`--map` changes single entries for a fork) and holds the few words written by hand: names without a README row, menu places, picture
descriptions and labels in front of a quote. The script stops without writing when the README tables have another shape, lists every
text it no longer finds as LOST (exit code 1 with `--strict`), and puts features it does not know into the group "new".

## core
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

BUILD.TXT names camera, project, version, commit, build id, the features that are in and the ones left out, and the link that
restores the selection (`#<pack id>=<feature ids left out, joined by .>`). A feature with `default: false` is only listed
when it is in, as `+<id>`, so older links keep working when a pack gets such a feature. SHA256SUMS is checked from the root
of the card: `sha256sum -c CUSTOM-BUILDER-INFO/SHA256SUMS`.
