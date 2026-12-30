# SPDX-License-Identifier: MIT
"""What z7ii-extensions features need from each other. The project itself always builds everything, so this is
kept here. make_pack_z7ii.py checks it against every tree: a missing rule shows up as a symbol nobody defines."""

# Direct needs: without them the feature does not link, or silently does nothing.
NEEDS = {
    "z72_slow_shutter": ["z72_movie_limit", "z72_movie_rotation"],
    "z72_open_gate": ["z72_movie_rotation"],
    "z72_skin_softening": ["z72_flexible_color"],
    "z72_photo_xpan": ["z72_flexible_color"],
    "z72_date_stamp": ["z72_flexible_color", "z72_photo_xpan"],
    "z72_pixel_merge": ["z72_pixel_shift"],
    "z72_custom_movie_disp": ["z72_custom_disp"],
    "z72_ev_display": ["z72_custom_disp"],
    "z72_battery_percent": ["z72_custom_disp"],   # these three are switched on in the Custom DISP pages only
    "z72_focal_length": ["z72_custom_disp"],
    "z72_new_horizon": ["z72_custom_disp"],
    # The G2 button pages are built on the button list of f2_controls: g2_install() gives up without it.
    "z72_movie_af": ["z72_subject_boxes", "z72_screenshots", "z72_custom_wide_af", "z72_af_area_shortcut", "z72_f2_controls"],
    "z72_movie_wide": ["z72_custom_wide_af", "z72_movie_af"],
    "z72_tracking_reacquire": ["z72_subject_tracking"],
    "z72_auto_capture": ["z72_trap_focus"],
    "z72_android_mta_send": ["z72_wifi_settings"],   # only wifi_settings starts the wireless helper
    "z72_ftp_upload": ["z72_wifi_settings"],
    "z72_browser_gallery": ["z72_wifi_settings"],
    "z72_digital_teleconverter": ["z72_photo_xpan"],
}
# The same for trees in which the first feature uses this function.
NEEDS_IF_USED = [
    # Holding a button for another AF area focuses with the AF-ON engine of trap_focus and refuses without it.
    ("z72_af_area_shortcut", "trap_button_focus", "z72_trap_focus"),
    # Zooming into a cropped RAW relies on the metadata hook of the Open Gate playback.
    ("z72_photo_xpan", "z72_xpan_stale_metadata", "z72_open_gate_playback"),
]
# Pages with switches of other features: page -> {feature: function that saves its switch}. When the page calls the
# function, the feature has no switch anywhere else. Without the page it could never be turned on, or not again.
SWITCHES = {
    "z72_operation_improvements": {
        "z72_menu_scroll": "menu_scroll_save", "z72_iso_double_click": "iso_set_enabled",
        "z72_portrait_display": "rotation_set_enabled", "z72_burst_playback": "burst_playback_set_enabled",
        "z72_control_panel_battery": "panel_set_enabled"},   # z72_release_mode also works without its switch
}
TOGETHER = [["z72_flexible_color", "z72_film_simulation", "z72_soft_glow"]]
FIXED = {
    "z72_firmware_info": {
        "en": "Shows which build is on the card. Needed for bug reports, and it opens the Setup menu pages of the other features.",
        "zh": "显示卡上是哪个版本。反馈问题时需要它，其他功能的设定菜单页面也由它打开。"},
    "z72_diagnostics": {
        "en": "Saves the log file. Without it nobody can find out what went wrong.",
        "zh": "保存日志文件。没有日志就无法查找问题原因。"},
}

# Compiler switches that follow the selection: on when all named features are in.
DEFINES = {
    "main": {
        "Z72_PIXEL_MERGE_PEER": ["z72_pixel_merge"],
        "Z72_PHOTO_XPAN": ["z72_photo_xpan"],
        "Z72_DATE_STAMP": ["z72_date_stamp"],
        "Z72_SKIN_SOFTENING": ["z72_skin_softening"],
    },
    # The slave image only offers its services through the directory of the LUT service.
    "slave": {
        "Z72_ISP_SLAVE_SERVICE": ["z72_flexible_color"],
        "Z72_PHOTO_XPAN": ["z72_photo_xpan"],
        "Z72_DATE_STAMP": ["z72_date_stamp"],
        "Z72_STAMP_SLAVE": ["z72_date_stamp"],
        "Z72_SKIN_SOFTENING": ["z72_skin_softening"],
        "Z72_PIXEL_MERGE_PEER": ["z72_pixel_merge", "z72_flexible_color"],
        "Z72_MTA_TLS_SLAVE": ["z72_android_mta_send", "z72_flexible_color"],
    },
}
ALWAYS_DEFINED = {"Z72_BIRD_S4", "Z72_SUBJECT_AF_SLAVE"}

# Who needs a source of the slave image, by plugin folder. Sources of the SDK are always in.
SLAVE_OWNERS = {
    "bird_af": ["z72_bird_af"], "aircraft_af": ["z72_aircraft_af"], "vehicle_af": ["z72_vehicle_af"],
    "people_af": ["z72_people_af"], "pet_af": ["z72_pet_af"],
    "live_lut": ["z72_flexible_color"], "photo_xpan": ["z72_photo_xpan"], "date_stamp": ["z72_date_stamp"],
    "skin_softening": ["z72_skin_softening"], "pixel_merge": ["z72_pixel_merge", "z72_flexible_color"],
    "android_mta": ["z72_android_mta_send", "z72_flexible_color"],
}

# Neutral answers for calls into a feature that is left out: function -> header, definition.
# Only the functions a tree really has are used.
ABSENT = {
    "z72_menu_scroll": {
        "menu_scroll_enabled": ("plugins/menu_scroll/menu_scroll.h", "unsigned menu_scroll_enabled(void) { return 0; }"),
        "menu_scroll_save": ("plugins/menu_scroll/menu_scroll.h", "int menu_scroll_save(unsigned v) { (void)v; return 0; }")},
    "z72_iso_double_click": {
        "iso_enabled": ("plugins/iso_double_click/iso.h", "z72_u32 iso_enabled(void) { return 0; }"),
        "iso_set_enabled": ("plugins/iso_double_click/iso.h", "int iso_set_enabled(z72_u32 v) { (void)v; return 0; }")},
    "z72_portrait_display": {
        "rotation_enabled": ("plugins/portrait_display/portrait.h", "u32 rotation_enabled(void) { return 0; }"),
        "rotation_set_enabled": ("plugins/portrait_display/portrait.h", "int rotation_set_enabled(u32 v) { (void)v; return 0; }")},
    "z72_release_mode": {
        "release_auto_apply_enabled": ("plugins/release_mode/settings.h", "z72_u32 release_auto_apply_enabled(void) { return 0; }"),
        "release_auto_apply_save": ("plugins/release_mode/settings.h",
                                    "int release_auto_apply_save(z72_u32 v) { (void)v; return 0; }")},
    "z72_control_panel_battery": {
        "panel_enabled": ("plugins/control_panel_battery/panel.h", "int panel_enabled(void) { return 0; }"),
        "panel_supported": ("plugins/control_panel_battery/panel.h", "int panel_supported(void) { return 0; }"),
        "panel_set_enabled": ("plugins/control_panel_battery/panel.h", "int panel_set_enabled(z72_u32 v) { (void)v; return 0; }")},
    "z72_burst_playback": {
        "burst_playback_enabled": ("plugins/burst_playback/burst.h", "int burst_playback_enabled(void) { return 0; }"),
        "burst_playback_set_enabled": ("plugins/burst_playback/burst.h",
                                       "int burst_playback_set_enabled(z72_u32 v) { (void)v; return 0; }"),
        "burst_snapshot": ("plugins/burst_playback/burst.h", "int burst_snapshot(int allow) { (void)allow; return 0; }"),
        "burst_browsing": ("plugins/burst_playback/burst.h", "int burst_browsing(z72_u32 mode) { (void)mode; return 0; }"),
        "burst_visible": ("plugins/burst_playback/burst.h", "int burst_visible(z72_u32 id) { (void)id; return 1; }"),
        "burst_next_hidden": ("plugins/burst_playback/burst.h",
                              "z72_u32 burst_next_hidden(z72_u32 d,z72_u32 *c) { (void)d;(void)c; return 0; }")},
    "z72_flexible_color": {
        "full_burst_suspended": ("plugins/live_lut/full_master.h", "int full_burst_suspended(void) { return 0; }")},
    "z72_pixel_merge": {
        "z72_pixel_merge_label": ("plugins/pixel_merge/entry.h", "z72_u32 z72_pixel_merge_label(void) { return 0xffffu; }"),
        "z72_pixel_merge_open": ("plugins/pixel_merge/entry.h",
                                 "z72_u32 z72_pixel_merge_open(const z72_u32 *p,const z72_u32 *c) { (void)p;(void)c; return 1; }")},
    "z72_ev_display": {
        "disp_exposure_enabled": ("plugins/custom_disp/disp.h",
                                  "int disp_exposure_enabled(enum disp_target t) { (void)t; return 0; }"),
        "disp_restore_ev": ("plugins/custom_disp/disp.h", "void disp_restore_ev(void) {}")},
    "z72_framing_grid": {
        "z72_lcd_default_grid": ("sdk/display/lcd_presets.h", "unsigned z72_lcd_default_grid(void) { return Z72_LCD_GRID_OFF; }"),
        "z72_guide_underlay": ("sdk/display/guide_underlay.h", "void z72_guide_underlay(int whole_layer) { (void)whole_layer; }")},
    "z72_composition_reference": {
        "composition_owns_clear": ("sdk/display/guide_underlay.h", "int composition_owns_clear(void) { return 0; }")},
    "z72_non_cpu_focus": {
        "mf_session": ("plugins/non_cpu_focus/focus_assist.h", "z72_u32 mf_session(void) { return 0; }"),
        "mf_rangefinder_state": ("plugins/non_cpu_focus/focus_assist.h",
                                 "enum mf_range_state mf_rangefinder_state(z72_u32 t) { (void)t; return MF_RANGE_UNKNOWN; }")},
    "z72_movie_af": {
        "movie_boxes_switch": ("plugins/subject_boxes/movie.h", "int movie_boxes_switch(void) { return 0; }"),
        "movie_boxes_view": ("plugins/subject_boxes/movie.h", "int movie_boxes_view(void) { return 0; }")},
    "z72_custom_wide_af": {
        "wide_movie_active": ("plugins/custom_wide_af/movie.h", "z72_u32 wide_movie_active(void) { return 0; }"),
        "wide_register_subject": ("plugins/custom_wide_af/subject.h", "int wide_register_subject(unsigned i,"
                                  "const struct wide_subject_provider *p) { (void)i;(void)p; return 1; }")},
    "z72_auto_capture": {
        "auto_armed": ("plugins/auto_capture/auto_capture.h", "int auto_armed(void) { return 0; }")},
    "z72_pre_capture": {
        "pre_capture_switch_on": ("plugins/pre_capture/pre_capture.h", "z72_u32 pre_capture_switch_on(void) { return 0; }")},
    "z72_trap_focus": {
        "trap_button_focus_down": ("plugins/trap_focus/trap.h", "int trap_button_focus_down(void) { return 0; }")},
    "z72_af_area_shortcut": {
        "af_hold_down": ("plugins/af_area_shortcut/shortcut.h", "int af_hold_down(void) { return 0; }"),
        "af_hold_wants_focus": ("plugins/af_area_shortcut/shortcut.h", "int af_hold_wants_focus(void) { return 0; }")},
    "z72_afc_feedback": {
        "focus_beep_hold_changed": ("plugins/afc_feedback/feedback.h", "void focus_beep_hold_changed(void) {}")},
    "z72_photo_xpan": {
        "z72_xpan_stale_metadata": ("plugins/photo_xpan/xpan.h",
                                    "int z72_xpan_stale_metadata(z72_u32 f,const z72_u32 *i) { (void)f;(void)i; return 0; }"),
        "z72_xpan_log_metadata": ("plugins/photo_xpan/xpan.h", "void z72_xpan_log_metadata(z72_u32 a,z72_u32 b,z72_u32 c,"
                                  "z72_u32 d) { (void)a;(void)b;(void)c;(void)d; }")},
    "z72_digital_teleconverter": {
        "tele_zoom_boxes": ("plugins/digital_teleconverter/live_zoom.h",
                            "const struct zoom_plan *tele_zoom_boxes(z72_u32 output) { (void)output; return 0; }"),
        "tele_zoom_crop": ("plugins/digital_teleconverter/live_zoom.h", "z72_u32 tele_zoom_crop(void) { return ZOOM_OFF; }"),
        "tele_zoom_running": ("plugins/digital_teleconverter/live_zoom.h", "int tele_zoom_running(void) { return 0; }"),
        "tele_zoom_cropped": ("plugins/digital_teleconverter/live_zoom.h",
                              "int tele_zoom_cropped(z72_u32 size) { (void)size; return 0; }")},
}
