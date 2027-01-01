# Nikon Z custom builder

A web page that makes the memory card files for custom features on Nikon Z cameras. Choose your camera, switch off what you
do not want, press **Build** and save the files. It works on a phone and needs no installation, no login and no compiler.

**Unofficial, not from Nikon.** Nikon is a trademark of its owner. Modified camera software can damage a camera; use it at
your own risk.

**Open the page:** https://mitsugoshi.github.io/nikon-z-custom-builder/

[中文说明](#中文)

## How to use it

1. Install the *camera host* of the project once. The files made here do nothing on a camera without it. For the Z 7, the page
   [Camera host for the Nikon Z 7](https://mitsugoshi.github.io/nikon-z-custom-builder/z7-host.html) makes it and shows how to
   install it. For the Z 7II and the Z 6II, follow the project's own guide; the page links to it.
2. Open the page and choose your camera. Every feature shows what it does, where it is in the menu and whether it was tested
   on a camera. A press on a name shows details and pictures.
3. Everything is on at the start. Press ON to switch off what you do not want. If another feature needs it, the page says what
   else goes. On a PC, the bar at the left lists what you left out.
4. Press **Build**. Then use "Save to card" (computers, and phones whose browser can write to folders), "Save files" or the ZIP.
5. Follow the steps below the files. In short: camera off, battery out, keep the old files, put **all** new files on the top
   level of **one** card, start the camera and look at the version page.

If everything stays on, you get the project's full build: its own release files, unchanged, if that version was released.
Otherwise the build has a build id. The camera shows it on the version page if the project has one, and `BUILD.TXT` lists what
is inside together with a link that restores the selection.

To go back, put the old files back or delete the `.BIN` files from the card.

**Before you leave out a feature that sits on a camera button,** set that button to None on the camera. Assign it again later.

## Cameras

| Pack | Camera | Project | How it is built |
| --- | --- | --- | --- |
| `z7ii-upstream` | Nikon Z 7II, C 1.70 | [JKWTCN/z7ii-extensions](https://github.com/JKWTCN/z7ii-extensions) | parts are joined in the page |
| `z7ii-fork` | Nikon Z 7II, C 1.70 | [tylermcm/z7ii-extensions](https://github.com/tylermcm/z7ii-extensions): based on v0.46.0 of the project above, plus a digital teleconverter, AF area + AF-ON while a button is held, native menus and a RAW zoom fix | parts are joined in the page |
| `z7-tylermcm` | Nikon Z 7, C 3.80 | [tylermcm/nikon-z7-extensions](https://github.com/tylermcm/nikon-z7-extensions) | ready-made files for every selection |
| `z6ii-cinematic` | Nikon Z 6II, C 1.70 | [z6ii-cinematic](https://github.com/xioi/z6ii-cinematic) by Yorei Puewwoc, for noncommercial use only | ready-made files for every selection |

For other cameras the page links to the projects that support them.

## Camera host for the Z 7

The host is a small loader in the camera's firmware. It loads the file with the features from the memory card. The page
`z7-host.html` makes it in the browser: you choose your own copy of Nikon's update file `Z_7_0380.bin`, and the page adds the
loader of [tylermcm/nikon-z7-extensions](https://github.com/tylermcm/nikon-z7-extensions) and gives you `EG161080.BIN`. It takes
no other file, and it gives out the result only if its checksum is that of the host that ran on the project's own Z 7.

It is only for the original Z 7 with firmware C 3.80 and without the paid RAW video upgrade. **A failed or wrong firmware update
can leave the camera unusable, and no way to recover it is known.** This host is enough for all features except "Photo
highlights (zebra stripes)". That one needs a newer host, which should not be installed yet.

## Safety

- No Nikon firmware is in this repository. Please do not add any in issues or pull requests.
- Only the page that makes the host for the Z 7 asks for Nikon's update file. It reads your own copy in the browser and sends it
  nowhere.
- Every part and file of a pack is checked against its checksum when the page loads it. If one is wrong, nothing is made.
- A custom selection is made from the same compiled sources as the release, but a particular selection has usually not been
  tried on a camera by anyone. The label "Tested on camera" is what the project says about the feature in its own build.
- Everything runs in the browser. Nothing is uploaded, there are no cookies and no statistics. Pictures come from GitHub, and
  only when you open a feature.

## One file for sharing

    python3 tools/make_single.py -o nikon-z-custom-builder.html --home https://<your page>/

makes one HTML file with everything in it (about 68 MB). It needs no network and can be sent by chat. `--packs z7ii-upstream`
makes a file for one camera, about 5 MB for the Z 7II, 27 MB for the Z 7 and 31 MB for the Z 6II. The published page also
offers them as `one-file/<pack id>.html`. `--page z7-host` packs the page that makes the host for the Z 7 (about 0.1 MB).

## How it works

No compiler runs in the page. A script compiles each source file of a project release once and stores the object files in a
**pack**. The page joins the ones a selection needs with a small linker (`core/link.js`) and writes the build id into the
version string. For the Z 7 and the Z 6II, whose modules are compiled in one piece, the pack holds one ready-made file per
possible selection.
[docs/DESIGN.md](docs/DESIGN.md) describes the files, formats and functions.

### Make a pack again

    python3 tools/make_pack_z7ii.py <source tree> --id z7ii-upstream --project JKWTCN/z7ii-extensions \
        --commit <40 hex digits> --card-set <source tree>/releases/latest --work <new folder> --out packs/z7ii-upstream
    python3 tools/make_texts.py <source tree> --map tools/feature_map/z7ii.json --commit <40 hex digits> \
        --repo JKWTCN/z7ii-extensions --out packs/z7ii-upstream/texts.json

This needs clang and ld.lld 20 for the Z 7II, Zig 0.15.2 for the Z 7 (`tools/make_pack_z7.py`), and clang 19 and
arm-none-eabi-ld for the Z 6II (`tools/make_pack_z6ii.py`). The help text of each script lists its options. A pack is pinned
to a commit. For the original Z 7II project, the workflow "Look for new releases" checks once a day, builds the new release,
compares the full build with the release files byte for byte, runs all tests and opens a pull request. A person decides.

The recipe for the Z 7 host, `packs/z7-tylermcm/host.json`, comes from `tools/make_z7_host.py`. That needs Zig 0.15.2 and
keystone-engine, but no Nikon firmware.

### Add a camera

1. The project must allow it by its licence, and leaving out a feature must be safe for the others.
2. Make `packs/<id>/pack.json` and `texts.json` in the format of [docs/DESIGN.md](docs/DESIGN.md). If the project compiles
   feature by feature, make a "link" pack; otherwise a "prebuilt" pack with every allowed selection.
3. Write down for each feature what it needs, what it cannot be combined with, and what must stay in.
4. Add it to `packs/index.json` and run the tests. They check every pack in that list.

### Run and test

    python3 -m http.server          # then open http://localhost:8000/
    node --test tests/*.test.mjs    # Node 22; the page test needs Playwright with Chromium
    python3 tests/vs_lld.py         # the page's linker against ld.lld 20, byte for byte
    python3 tests/companion.py packs/z7ii-upstream SOURCE_TREE   # starts the companion files; needs unicorn and Pillow

To publish the page, set Settings > Pages > Source to "GitHub Actions", then start "Test and publish" by hand under Actions.
The page has no build step.

## Licences and credits

The page and the scripts are under the [MIT licence](LICENSE). The features, their descriptions and pictures belong to the
projects above and their contributors, and keep their licences. Each pack names its project and commit and holds the licence
files. The page lists them with every build, and the ZIP and "Save to card" contain them. [NOTICE](NOTICE) lists the parts with other licences.

## 中文

这是一个网页工具，用来生成尼康 Z 相机自定义功能所需的存储卡文件。选择相机，关闭不需要的功能，点“生成”，然后保存文件。
手机上也能使用，无需安装、登录或编译。

**打开网页：** https://mitsugoshi.github.io/nikon-z-custom-builder/

**非官方工具，与尼康无关。** 修改版相机软件可能损坏相机，使用风险由您自行承担。

### 使用方法

1. 先安装一次**宿主固件**，没有它，此处生成的文件不起作用。Z 7 可在[尼康 Z 7 宿主固件](https://mitsugoshi.github.io/nikon-z-custom-builder/z7-host.html)页面生成，页面上有安装步骤；Z 7II 和 Z 6II 请按项目自己的指南安装（页面有链接）。
2. 打开网页并选择相机。每项功能都写明用途、菜单位置和是否经过实机测试，点功能名称可查看详细说明和图片。
3. 所有功能默认开启。点 ON 即可关闭不需要的功能。如果其他功能依赖它，页面会说明哪些功能会一起关闭。在电脑上，左侧栏会列出已关闭的功能。
4. 点“生成”，然后选择“写入存储卡”（电脑，以及支持写入文件夹的手机浏览器）、“保存文件”或 ZIP。
5. 按页面下方的步骤操作：关机并取出电池，保留旧文件，把**全部**新文件放到**同一张卡**的根目录，开机后查看版本页。

全部开启时，得到的是项目的完整版本；如果该版本已正式发布，就是原版发布文件，不作任何改动。自选功能时会有一个生成编号，`BUILD.TXT` 中有功能清单和恢复选择的链接。

要恢复原样，请放回旧文件，或从卡上删除 `.BIN` 文件。

**如果要关闭的功能已分配给相机按键，** 请先在相机上把该按键设为“无”，之后再重新分配。

### Z 7 宿主固件

宿主固件是相机固件中的一个小型加载程序，用来从存储卡载入功能文件。`z7-host.html` 页面在浏览器中生成它：选择您自己下载的尼康升级文件 `Z_7_0380.bin`，页面会写入 [tylermcm/nikon-z7-extensions](https://github.com/tylermcm/nikon-z7-extensions) 的加载程序，并给出 `EG161080.BIN`。页面不接受其他文件；只有结果的校验值与在该项目的 Z 7 上实际运行过的宿主固件一致时，才会给出文件。

仅适用于固件版本为 C 3.80、没有做过付费 RAW 视频升级的初代 Z 7。**升级失败或装错固件都可能使相机无法使用，目前没有已知的恢复方法。** 除「照片加亮显示（斑马纹）」外，所有功能都可使用此宿主固件；斑马纹需要更新的宿主固件，目前请不要安装。

### 安全说明

- 本仓库不包含尼康固件。请不要在 Issue 或 Pull Request 中上传固件。
- 只有生成 Z 7 宿主固件的页面需要尼康升级文件。它在浏览器中读取您自己的文件，不会发送到任何地方。
- 页面载入每个部件和文件时都会核对校验值，不一致时不会生成任何文件。
- 自选组合使用与发布版相同的已编译代码，但具体某个组合通常没有人在相机上试过。“已实机测试”是项目对其自身版本中该功能的说明。
- 所有操作都在浏览器中完成，不上传任何内容，没有 Cookie，也没有统计。只有打开某项功能时才会从 GitHub 载入图片。

### 单文件版本

`python3 tools/make_single.py -o nikon-z-custom-builder.html` 会生成一个包含全部内容的 HTML 文件（约 68 MB），无需网络，可以通过聊天软件发送。
加上 `--packs z7ii-upstream` 可只包含一台相机（约 5 MB）。

### 许可证

网页和脚本采用 [MIT 许可证](LICENSE)。功能、说明和图片属于各项目及其贡献者，并保留原许可证。其他许可证见 [NOTICE](NOTICE)。
