// SPDX-License-Identifier: MIT
// Selections that the link tests share. Run directly it writes them with their results for tests/vs_lld.py:
//   node tests/link-cases.mjs packs/z7ii-upstream OUTPUT_FOLDER
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { chooseUnits, linkImage, withServices } from '../core/link.js';
import { resolve, untick } from '../core/select.js';

export function openPack(folder) {
  const pack = JSON.parse(fs.readFileSync(path.join(folder, 'pack.json')));
  const parts = new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(folder, pack.link.objects))));
  return { pack, parts, objects: pack.link.index.map(([at, size]) => parts.subarray(at, at + size)) };
}

export const everything = pack => new Set(pack.features.map(f => f.id));
export const only = (pack, ...names) => resolve(pack, new Set(names.map(n => 'z72_' + n).filter(id => everything(pack).has(id)))).picked;
export const without = (pack, ...names) => names.reduce((picked, n) => untick(pack, picked, 'z72_' + n).picked, everything(pack));

// name -> complete selection
export function cases(pack) {
  const list = {
    all: everything(pack),
    none: only(pack),
    lut: only(pack, 'flexible_color'),
    skin: only(pack, 'skin_softening'),
    xpan: only(pack, 'photo_xpan'),
    'xpan-skin': only(pack, 'photo_xpan', 'skin_softening'),
    stamp: only(pack, 'date_stamp'),
    'merge-alone': only(pack, 'pixel_merge'),
    'merge-lut': only(pack, 'pixel_merge', 'flexible_color'),
    'phone-alone': only(pack, 'android_mta_send'),
    'phone-lut-merge': only(pack, 'android_mta_send', 'flexible_color', 'pixel_merge'),
    movie: only(pack, 'movie_raw', 'slow_shutter', 'open_gate', 'movie_bitrate', 'movie_wide', 'custom_movie_disp'),
    models: only(pack, 'bird_af', 'pet_af', 'subject_shield'),
    'no-models': without(pack, 'people_af', 'pet_af', 'bird_af', 'aircraft_af', 'vehicle_af'),
    'no-lut': without(pack, 'flexible_color'),
    'no-wireless': without(pack, 'wifi_settings'),
    'no-horizon': without(pack, 'new_horizon', 'battery_percent', 'framing_grid'),
    'no-merge': without(pack, 'pixel_merge'),
    'no-scroll': without(pack, 'menu_scroll'),   // almost everything, but already a custom build
    switches: only(pack, 'lcd_hold'),   // the page with the switches of other features, without them
    'no-switches': without(pack, 'lcd_hold', 'menu_scroll', 'iso_double_click', 'portrait_display', 'release_mode', 'burst_playback', 'control_panel_battery'),
    'one-switch': only(pack, 'iso_double_click'),
    'one-network': only(pack, 'wifi_settings'),
    'no-network': without(pack, 'wifi_settings', 'ftp_upload', 'android_mta_send', 'browser_gallery'),
    'no-jpeg': without(pack, 'flexible_color', 'film_simulation', 'soft_glow', 'skin_softening', 'date_stamp', 'photo_xpan', 'digital_teleconverter'),
    'no-release': without(pack, 'trap_focus', 'auto_capture'),
    grid: only(pack, 'g2_controls'),
    'no-grid': without(pack, 'f2_controls', 'g2_controls'),
    'auto-subject': only(pack, 'unified_af'),   // brings one of the five subjects along
    'c-series': only(pack, 'c_series'),
    'no-c-series': without(pack, 'c_series'),
    zoom: only(pack, 'digital_teleconverter'),
    'no-zoom': without(pack, 'digital_teleconverter'),
    'no-wide': without(pack, 'custom_wide_af'),
  };
  // Random ones, the same on every run.
  let seed = 7;
  const random = () => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0) >>> 16 & 255;
  for (const [i, share] of [30, 60, 100, 140, 180, 215, 235, 245].entries()) {
    let picked = everything(pack);
    for (const f of pack.features) if (random() > share) picked = untick(pack, picked, f.id).picked;
    list[`random-${i + 1}`] = picked;
  }
  return list;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder, out] = process.argv.slice(2), { pack, objects } = openPack(folder), jobs = [];
  fs.mkdirSync(out, { recursive: true });
  objects.forEach((o, i) => fs.writeFileSync(path.join(out, `${i}.o`), o));
  for (const [name, picked] of Object.entries(cases(pack))) for (const [file, image] of Object.entries(pack.link.images)) {
    const result = `${name}-${file}`;
    fs.writeFileSync(path.join(out, result), linkImage(image, objects, picked));   // the placeholder stays, ld.lld cannot stamp it
    jobs.push({ name, file, result, objects: chooseUnits(image, objects, picked).map(u => u.number), features: picked.size,
      empty: image.empty ? [...everything(pack), ...Object.keys(image.services ?? {})].filter(id => !withServices(image, picked).has(id)) : [], emptySize: image.empty?.size ?? 0,
      zero: Object.entries(image.zero).filter(([id]) => !picked.has(id)).map(([, symbol]) => symbol),
      magic: image.magic, target: image.target, entry: image.entry });
  }
  fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify(jobs));
}
