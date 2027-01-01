// SPDX-License-Identifier: MIT
// Two things the page takes from the projects' guides besides the texts: which camera buttons a feature uses, and which
// lists are steps in order. Both were read from the guides by hand.

// Feature -> button in the drawing -> the words of the guide that say so. The words are looked up in the English text of the pack:
// when a new version of a guide no longer has them, the button is no longer marked.
const PRESS = {
  z72_iso_double_click: { iso: /press ISO twice/i },
  z72_slow_shutter: { dial: /main command dial/ },
  z72_open_gate: { i: /In the i menu/, dial: /turn the command dial/, ok: /press OK/ },
  z72_open_gate_playback: { play: /Press the playback button/, ok: /press OK/ },
  z72_burst_playback: { sub: /use the sub-selector/, play: /press playback/, ok: /press OK to browse/, zin: /Press X to zoom in/, zout: /W to zoom out/ },
  z72_filtered_playback: { i: /press i and choose/ },
  z72_flexible_color: { multi: /multi selector/, dial: /command dial/ },
  z72_release_mode: { i: /photo i menu/, release: /release-mode button/ },
  z72_hplus: { shutter: /Hold the shutter-release button/ },
  z72_c_series: { release: /Press the release mode button/, ok: /Press OK/, shutter: /press the shutter all the way down/, i: /photo i menu/ },
  z72_afc_tracking: { shutter: /Half-press the shutter/, afon: /hold AF-ON/ },
  z72_movie_nlog: { rec: /press REC/ },
  z72_pixel_shift: { shutter: /press the shutter-release button/ },
  z72_pre_capture: { shutter: /Half-press the shutter/, afon: /press AF-ON/ },
  z72_lcd_playback: { monitor: /monitor mode button/ },
  z72_lcd_menus: { monitor: /monitor mode button/, menu: /MENU button/ },
  z72_operation_improvements: { monitor: /monitor mode button/, menu: /MENU button/ },
  z72_lcd_hold: { monitor: /monitor mode button/, menu: /MENU button/ },
  z72_merge_link: { play: /in playback/, disp: /Press DISP/, multi: /multi selector up or down/ },
  z72_non_cpu_lens: { dial: /turn a command dial/, ok: /Press OK to save/, menu: /MENU to cancel/ },
  z72_module_menu: { ok: /press OK/ },
  z72_histogram_horizon: { disp: /press DISP/ },
  z72_screenshots: { fn1: /Fn1/, fn2: /Fn2/, afon: /AF-ON/, sub: /sub-selector center/, rec: /movie-record button/ },
  z72_trap_focus: { shutter: /shutter button halfway/, afon: /hold AF-ON/ },
  z72_afc_feedback: { shutter: /half-press the shutter/, afon: /AF-ON/ },
  z72_subject_boxes: { multi: /multi-selector/ },
  z72_af_area_shortcut: { fn1: /Fn1/, fn2: /Fn2/, afon: /AF-ON/, sub: /sub-selector center/, rec: /movie-record/ },
  z72_af_toggle: { sub: /center of the sub-selector/, ok: /including OK/, multi: /multi-selector directions/ },
  z72_f2_controls: { multi: /multi-selector directions/, ok: /OK/, play: /playback/, release: /release mode/, del: /delete/ },
  z72_movie_af: { fn1: /Fn1/, fn2: /Fn2/, afon: /AF-ON/, sub: /sub-selector center/, play: /playback/, release: /release mode/, del: /delete/, ok: /OK/ },
  z72_g2_controls: { fn1: /Fn1/, fn2: /Fn2/, afon: /AF-ON/, sub: /sub-selector center/, play: /playback/, release: /release mode/, del: /delete/, ok: /OK/ },
  z72_digital_teleconverter: { fn1: /pick Fn1/, fn2: /Fn2/ },
  z72_android_mta_send: { i: /press i/ },
  z72_subject_tracking: { shutter: /half-press/i, afon: /AF-ON/, zout: /press W \(Q\)/ },
  z72_tracking_reacquire: { shutter: /half-press/, afon: /AF-ON/ },
  z72_pet_af: { i: /open i menu/, shutter: /Half-press the shutter/, afon: /press AF-ON/ },
  z72_unified_af: { i: /in the i menu/, ok: /press OK/ },
  z72_bird_af: { i: /Open i menu/, afon: /Press AF-ON/ },
  z72_aircraft_af: { shutter: /Half-press the shutter/, afon: /press AF-ON/, dial: /command-dial/ },
  z72_vehicle_af: { shutter: /Half-press the shutter/, afon: /press AF-ON/, dial: /command dial/ },
  z7_pixel_shift: { shutter: /fully press the shutter/, ok: /Press OK to cancel/ },
  z7_trap_focus: { shutter: /Hold the shutter button halfway/ },
  z7_subject_track: { shutter: /half-press/, afon: /AF-ON/ },
  z7_af_area_roles: { fn1: /Fn1/, fn2: /Fn2/, afon: /AF-ON/, sub: /sub-selector center/, rec: /movie record/ },
  z7_iso_double_press: { iso: /ISO button/ },
  z7_af_on_function: { afon: /While AF-ON is held/ },
  z7_subselector_nav: { sub: /sub-selector/ },
  z7_screenshot: { fn1: /hold Fn1/, afon: /press AF-ON/ },
  z62_raw_video: { rec: /press record/ },
  z62_waveform: { ok: /press OK/, disp: /press DISP/ },
  z62_framing_guide: { ok: /press OK/ },
  z62_grid: { ok: /press OK/ },
};

export function buttons(id, texts) {
  const said = [texts?.summary?.en, ...(texts?.about?.en ?? []).map(a => a.t)].join('\n');
  return Object.entries(PRESS[id] ?? {}).filter(([, words]) => words.test(said)).map(([part]) => part);
}

// Lists that are numbered 1, 2, 3 in the guide, and how many of their items are steps. Lists of which the texts here leave
// out a step are not in this table, because their numbers would be wrong.
const both = Object.fromEntries(['z72_open_gate', 'z72_custom_disp', 'z72_custom_movie_disp', 'z72_f2_controls', 'z72_android_mta_send',
  'z72_subject_tracking', 'z72_pet_af', 'z72_custom_wide_af', 'z72_bird_af', 'z72_afc_tracking', 'z72_unified_af', 'z72_non_cpu_lens'].map(id => [id, 99]));
both.z72_movie_nlog = 4;   // the list about recording
both.z72_hplus = 3;   // the rest is a list of limits
both.z72_c_series = 4;
const STEPS = { en: { ...both, z72_ftp_upload: 99, z7_trap_focus: 4, z7_pixel_shift: 99 }, zh: { ...both, z72_non_cpu_focus: 99 } };
export const inOrder = (id, lang) => STEPS[lang]?.[id] ?? 0;
