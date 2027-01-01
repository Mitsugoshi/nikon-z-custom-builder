# SPDX-License-Identifier: MIT
"""What z7ii-extensions features need from each other. The project itself always builds everything, so this is
kept here. make_pack_z7ii.py checks it against every tree: a missing rule shows up as a symbol nobody defines."""

# Entries of the project's list that nobody chooses, next to the services of its module_registry.py: entry -> features.
# The page counts them as parts: one is in as soon as one of its features is in.
PARTS = {
    "z72_c_series_switch": ["z72_c_series"],
    "z72_dng_playback": ["z72_merge_link"],
}
# Sources that belong to a part, although they lie in the folder of a feature or of the SDK.
OWNERS = {
    "sdk/core/jpeg_pipeline.c": "z72_jpeg_pipeline",
    "sdk/core/photo_release.c": "z72_photo_release",
    "sdk/network/wireless.c": "z72_wireless",
    **{f"plugins/{f}.c": "z72_jpeg_pipeline" for f in ("flexible_color/render", "flexible_color/catalog", "live_lut/isp_peer")},
    **{f"plugins/f2_controls/{f}.c": "z72_control_grid" for f in ("controls", "native_input", "native_menu")},
}
# Features that only use the code of a part. It is linked for them too, and its entry stays off as in the full build.
USERS = {
    "main": {"z72_photo_crop": ["z72_date_stamp"]},
    # The companion image offers all its services through the directory of the JPEG processing.
    "slave": {"z72_photo_crop": ["z72_date_stamp"], "z72_jpeg_pipeline": ["z72_pixel_merge", "z72_android_mta_send"]},
}
# Direct needs: without them the feature does not link, or silently does nothing.
NEEDS = {
    "z72_pixel_merge": ["z72_pixel_shift"],
    "z72_c_series": ["z72_release_mode", "z72_open_gate"],
    "z72_custom_movie_disp": ["z72_custom_disp"],
    "z72_ev_display": ["z72_custom_disp"],
    "z72_battery_percent": ["z72_custom_disp"],   # these three are switched on in the Custom DISP pages only
    "z72_focal_length": ["z72_custom_disp"],
    "z72_new_horizon": ["z72_custom_disp"],
    "z72_movie_wide": ["z72_custom_wide_af"],
    "z72_photo_xpan": ["z72_open_gate_playback"],   # its metadata hook makes zooming into a cropped RAW work
    "z72_digital_teleconverter": ["z72_open_gate_playback"],
    "z72_tracking_reacquire": ["z72_subject_tracking"],
}
# The same for trees in which the first feature uses this function.
NEEDS_IF_USED = [
    # Holding a button for another AF area focuses with the AF-ON engine of trap_focus and refuses without it.
    ("z72_af_area_shortcut", "trap_button_focus", "z72_trap_focus"),
]
# One of these must be in. The page takes the first one when none is.
# Auto subject detection only decides which of the five looks for the subject.
NEEDS_ONE_OF = {"z72_afc_tracking": ["z72_bird_af", "z72_aircraft_af"],
                "z72_unified_af": ["z72_people_af", "z72_pet_af", "z72_bird_af", "z72_vehicle_af", "z72_aircraft_af"]}
# What the page says about a feature besides the project's own warnings.
NOTES = {"z72_unified_af": {
    "en": "It only finds the subjects whose own feature is in your build: people, cats and dogs, birds, vehicles, aircraft.",
    "zh": "只能找到已选入对应功能的主体：人物、猫狗、鸟类、车辆、飞机。"}}
# In trees with the named part: what then counts on top of NEEDS, NEEDS_ONE_OF and NOTES.
# Without "Photo f2 Custom controls" the f2 lists are Nikon's own there, also when a feature offers something for them
# (z72_f2_prepare, the same happens when f2 controls is switched off on the camera). So nothing can be put on a button.
WITH_PART = {"z72_control_grid": {
    "needs": {"z72_af_area_shortcut": ["z72_f2_controls"], "z72_af_toggle": ["z72_f2_controls"]},   # photo buttons, nothing else
    "one": {"z72_screenshots": ["z72_f2_controls", "z72_g2_controls"]},
    "notes": {
        "z72_screenshots": {
            "en": "In photo mode the button is set with Photo f2 Custom controls, in movie mode with Movie g2 Custom controls. Keep the one you need.",
            "zh": "照片模式的按键由「照片 f2 按钮自定义」分配，视频模式的按键由「视频 g2 自定义控制」分配，请保留需要的功能。"},
        "z72_af_area_shortcut": {
            "en": "The shortcuts for movies are part of Movie g2 Custom controls, not of this feature.",
            "zh": "视频的区域快捷切换包含在「视频 g2 自定义控制」中，不在本功能中。"},
        "z72_composition_reference": {
            "en": "It can only be put on a button when Photo f2 Custom controls is in your build. Without it, use Enable at startup in its menu.",
            "zh": "选入「照片 f2 按钮自定义」后才能为它分配按键。未选入时可在它的菜单中使用「开机自动开启」。"},
        "z72_digital_teleconverter": {
            "en": "It can only be put on a button when Photo f2 Custom controls is in your build. The Photo Shooting Menu works without it.",
            "zh": "选入「照片 f2 按钮自定义」后才能为它分配按键。未选入时可在照片拍摄菜单中设置。"},
        "z72_non_cpu_focus": {
            "en": "Toggle focus direction (hold) can only be put on a button when Photo f2 Custom controls is in your build. The menu works without it.",
            "zh": "选入「照片 f2 按钮自定义」后才能为「切换对焦旋向（长按）」分配按键。未选入时可在菜单中设置旋向。"},
    }}}
# The project switches these together too: a merge always gets its photo in DCIM and the link to the merged file.
TOGETHER = [["z72_pixel_merge", "z72_merge_link"]]
FIXED = {
    "z72_firmware_info": {
        "en": "Shows which build is on the card. Needed for bug reports, and it opens the Setup menu pages of the other features.",
        "zh": "显示卡上是哪个版本。反馈问题时需要它，其他功能的设定菜单页面也由它打开。"},
    "z72_diagnostics": {
        "en": "Saves the log file. Without it nobody can find out what went wrong.",
        "zh": "保存日志文件。没有日志就无法查找问题原因。"},
    "z72_module_menu": {
        "en": "Switches the features of this build on and off on the camera itself.",
        "zh": "可在相机上开启或关闭本版本中的功能。"},
}

# Compiler switches that follow the selection: on when all named features are in.
DEFINES = {
    "main": {
        "Z72_PIXEL_MERGE_PEER": ["z72_pixel_merge"],
        "Z72_PHOTO_XPAN": ["z72_photo_crop"],
        "Z72_DATE_STAMP": ["z72_date_stamp"],
        "Z72_SKIN_SOFTENING": ["z72_skin_softening"],
    },
    "slave": {
        "Z72_ISP_SLAVE_SERVICE": ["z72_jpeg_pipeline"],
        "Z72_PHOTO_XPAN": ["z72_photo_crop"],
        "Z72_DATE_STAMP": ["z72_date_stamp"],
        "Z72_STAMP_SLAVE": ["z72_date_stamp"],
        "Z72_SKIN_SOFTENING": ["z72_skin_softening"],
        "Z72_PIXEL_MERGE_PEER": ["z72_pixel_merge", "z72_jpeg_pipeline"],
        "Z72_MTA_TLS_SLAVE": ["z72_android_mta_send", "z72_jpeg_pipeline"],
    },
}
ALWAYS_DEFINED = {"Z72_BIRD_S4", "Z72_SUBJECT_AF_SLAVE"}

# Who needs a source of the slave image, by plugin folder. Sources of the SDK are always in.
SLAVE_OWNERS = {
    "bird_af": ["z72_bird_af"], "aircraft_af": ["z72_aircraft_af"], "vehicle_af": ["z72_vehicle_af"],
    "people_af": ["z72_people_af"], "pet_af": ["z72_pet_af"],
    "live_lut": ["z72_jpeg_pipeline"], "photo_xpan": ["z72_photo_crop"], "date_stamp": ["z72_date_stamp"],
    "skin_softening": ["z72_skin_softening"], "pixel_merge": ["z72_pixel_merge", "z72_jpeg_pipeline"],
    "android_mta": ["z72_android_mta_send", "z72_jpeg_pipeline"],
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
                                       "int burst_playback_set_enabled(z72_u32 v) { (void)v; return 0; }")},
    "z72_lcd_hold": {
        "lcd_hold_settings": ("plugins/lcd_hold/lcd_hold.h", "unsigned lcd_hold_settings(void) { return 0; }"),
        "lcd_hold_save": ("plugins/lcd_hold/lcd_hold.h", "int lcd_hold_save(unsigned o,unsigned v) { (void)o;(void)v; return 0; }")},
    "z72_jpeg_pipeline": {
        "full_load_release": ("sdk/core/jpeg_pipeline.h", "int full_load_release(void) { return 0; }"),
        "full_update_release": ("sdk/core/jpeg_pipeline.h", "void full_update_release(void) {}"),
        "full_burst_suspended": ("sdk/core/jpeg_pipeline.h", "int full_burst_suspended(void) { return 0; }")},
    "z72_flexible_color": {
        "cloud_picker_is_active": ("plugins/flexible_color/flexible.h", "u32 cloud_picker_is_active(void) { return 0; }"),
        "cloud_i_wheel_active": ("plugins/flexible_color/flexible.h", "u32 cloud_i_wheel_active(void) { return 0; }"),
        "cloud_shortcut_owns_lock": ("plugins/flexible_color/flexible.h", "int cloud_shortcut_owns_lock(void) { return 0; }"),
        "cloud_shortcut_save": ("plugins/flexible_color/flexible.h", "void cloud_shortcut_save(void) {}"),
        "cloud_menu_ready": ("plugins/flexible_color/flexible.h", "int cloud_menu_ready(void) { return 0; }"),
        "cloud_install_menu": ("plugins/flexible_color/flexible.h", "void cloud_install_menu(void) {}")},
    "z72_photo_xpan": {
        "z72_xpan_menu": ("plugins/photo_xpan/xpan.h", "const struct z72_feature_setup z72_xpan_menu={0};")},
    "z72_c_series": {
        "z72_c_photo_settings": ("sdk/core/af_mode.h", "int z72_c_photo_settings(void) { return 0; }"),
        "z72_c_confirm": ("plugins/c_series/c_series.h", "int z72_c_confirm(void) { return 0; }"),
        "z72_c_confirm_ok": ("plugins/c_series/c_series.h", "int z72_c_confirm_ok(void) { return 0; }"),
        "z72_c_release_count": ("plugins/c_series/c_series.h", "z72_u32 z72_c_release_count(void) { return 5; }"),   # the camera's own list
        "z72_c_series_offer": ("plugins/c_series/c_series.h", "void z72_c_series_offer(z72_u32 y,z72_u32 uv,z72_u32 p,z72_u32 s,"
                               "z72_u32 g) { (void)y;(void)uv;(void)p;(void)s;(void)g; }")},
    "z72_pixel_merge": {
        "z72_pixel_merge_label": ("plugins/pixel_merge/entry.h", "z72_u32 z72_pixel_merge_label(void) { return 0xffffu; }"),
        "z72_pixel_merge_open": ("plugins/pixel_merge/entry.h",
                                 "z72_u32 z72_pixel_merge_open(const z72_u32 *p,const z72_u32 *c) { (void)p;(void)c; return 1; }"),
        "z72_pixel_merge_earlier_label": ("plugins/pixel_merge/entry.h",
                                          "z72_u32 z72_pixel_merge_earlier_label(void) { return 0xffffu; }"),
        "z72_pixel_merge_earlier_open": ("plugins/pixel_merge/entry.h", "z72_u32 z72_pixel_merge_earlier_open(const z72_u32 *p,"
                                         "const z72_u32 *c) { (void)p;(void)c; return 1; }")},
    "z72_merge_link": {
        "merge_auto_import_enabled": ("plugins/pixel_merge/import.h", "int merge_auto_import_enabled(void) { return 0; }"),
        "merge_auto_import_save": ("plugins/pixel_merge/import.h", "int merge_auto_import_save(z72_u32 v) { (void)v; return 0; }")},
    "z72_ev_display": {
        "disp_exposure_enabled": ("plugins/custom_disp/disp.h",
                                  "int disp_exposure_enabled(enum disp_target t) { (void)t; return 0; }"),
        "disp_restore_ev": ("plugins/custom_disp/disp.h", "void disp_restore_ev(void) {}")},
    "z72_framing_grid": {
        "z72_lcd_default_grid": ("sdk/display/lcd_presets.h", "unsigned z72_lcd_default_grid(void) { return Z72_LCD_GRID_OFF; }")},
    "z72_g2_controls": {
        "g2_install": ("plugins/subject_boxes/movie.h", "int g2_install(void) { return 0; }")},
    "z72_screenshots": {
        "screenshots_title": ("plugins/screenshots/screenshots.h", "z72_u32 screenshots_title(void) { return 0xffffu; }"),
        "screenshots_movie_press": ("plugins/screenshots/screenshots.h", "void screenshots_movie_press(void) {}"),
        "screenshots_set_movie_buttons": ("plugins/screenshots/screenshots.h",
                                          "void screenshots_set_movie_buttons(z72_u32 m) { (void)m; }")},
    "z72_subject_boxes": {
        "movie_boxes_direction": ("plugins/subject_boxes/movie.h", "int movie_boxes_direction(z72_u32 b) { (void)b; return 0; }"),
        "movie_boxes_update": ("plugins/subject_boxes/movie.h", "void movie_boxes_update(void) {}"),
        "subject_boxes_directions": ("plugins/subject_boxes/settings.h", "struct z72_f2_action subject_boxes_directions[4]={0};")},
    # Only tylermcm's version has these.
    "z72_trap_focus": {
        "trap_button_focus_down": ("plugins/trap_focus/trap.h", "int trap_button_focus_down(void) { return 0; }")},
    "z72_af_area_shortcut": {
        "af_hold_down": ("plugins/af_area_shortcut/shortcut.h", "int af_hold_down(void) { return 0; }"),
        "af_hold_wants_focus": ("plugins/af_area_shortcut/shortcut.h", "int af_hold_wants_focus(void) { return 0; }")},
    "z72_afc_feedback": {
        "focus_beep_hold_changed": ("plugins/afc_feedback/feedback.h", "void focus_beep_hold_changed(void) {}")},
}
