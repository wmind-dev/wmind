"""UI selector and crash-path fixtures. Run without a device."""

from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest
from unittest.mock import patch

import android_smoke as smoke


def screen(text, *, package=smoke.APP, attr="text", enabled="true", resource=""):
    return (f'<hierarchy><node package="{package}" {attr}="{text}" '
            f'resource-id="{resource}" enabled="{enabled}" bounds="[12,20][132,60]" /></hierarchy>')


class AndroidSmokeTests(unittest.TestCase):
    def test_error_boundary_and_template_fallback_are_failures(self):
        for message in ("无法显示内容", "文件库暂时无法打开", "导图暂时无法显示", "模板预览不可用",
                        "Cannot open the library", "Cannot display this map", "Preview unavailable",
                        "Action failed", "Could not save", "文件未能完整保存", "文件已生成，但无法打开系统分享面板",
                        "Could not save the complete file", "system share sheet could not open"):
            with self.subTest(message=message), self.assertRaisesRegex(RuntimeError, message):
                smoke.labels(screen(message))

    @patch("android_smoke.screenshot")
    @patch("android_smoke.shell")
    def test_offline_settings_requires_native_updater_and_opens_both_ai_modes(self, shell, screenshot):
        version = (Path(smoke.__file__).resolve().parents[2] / "VERSION").read_text().strip()
        home = "<root>" + screen("设置", resource="settings") + screen("新建", resource="home-new") + "</root>"
        rows = screen("AI 设置", resource="settings-ai") + screen("软件更新", resource="settings-update")
        menu = "<root>" + rows + screen("返回文件库", resource="settings-page-back") + "</root>"
        details = ("<root>" + rows + screen("当前版本 · Wmind " + version, resource="update-version")
                   + screen("检查更新", resource="update-check") + "</root>")
        login = "<root>" + screen("连接自托管服务") + screen("只连接你信任的 Wmind 服务器。") + "</root>"
        modes = ("<root>" + screen("选择 AI 服务") + screen("自托管服务器", resource="ai-mode-server")
                 + screen("本地", resource="ai-mode-local") + "</root>")
        local_settings = ("<root>" + screen("API 地址（仅 HTTPS）", resource="ai-local-baseUrl")
                          + screen("模型名称", resource="ai-local-model")
                          + screen("API 密钥", resource="ai-local-apiKey") + "</root>")
        commands = []

        def respond(*args):
            if "uiautomator" in args[0]:
                return next(frames)
            if args[0] == "input":
                commands.append(args[1])
            return "44"

        shell.side_effect = respond
        selector = screen("选择 AI 服务", resource="ai-mode-select")
        local_settings = local_settings.replace("</root>", selector + "</root>")
        dropdown = "<root>" + selector + "</root>"
        signed_out = login.replace("</root>", selector + "</root>")
        frames = iter([home, menu, details, details, dropdown, modes, signed_out, signed_out, modes,
                       local_settings, local_settings, modes, signed_out, menu, menu, home])
        smoke.settings("44")
        self.assertEqual(commands, ["tap"] * 9 + ["keyevent", "tap"])
        shell.assert_any_call("input", "keyevent", "KEYCODE_BACK")
        screenshot.assert_called_once()
        unavailable = details.replace("</root>", screen("此构建不支持应用内安装。", resource="update-unavailable") + "</root>")
        frames = iter([home, menu, unavailable])
        with self.assertRaisesRegex(RuntimeError, "update-unavailable"):
            smoke.settings("44")

    @patch("android_smoke.screenshot")
    @patch("android_smoke.settings")
    @patch("android_smoke.wait_for")
    @patch("android_smoke.tap")
    @patch("android_smoke.shell")
    def test_panel_smoke_enables_motion_temporarily(self, shell, tap, wait, settings, screenshot):
        smoke.animated_panels("44")
        shell.assert_any_call("input", "keyevent", "KEYCODE_BACK")
        self.assertEqual(shell.call_args_list[0].args, ("settings", "put", "global", "transition_animation_scale", "1"))
        self.assertEqual(shell.call_args_list[-1].args, ("settings", "put", "global", "transition_animation_scale", "0"))
        tap.assert_any_call("44", "#settings-about", "#settings-page-back")
        wait.assert_called_with("44", "#home-new", "#settings", absent=("#settings-page-back",))
        settings.assert_called_once_with("44")

    def test_capture_mode_rejects_flat_and_non_refractive_renderers(self):
        live = "I/GlassLab( 123): effect=liquid mode=CAPTURE applied=true sdk=35.0 error=null"
        blur = live.replace("effect=liquid", "effect=blur")
        flat = live.replace("mode=CAPTURE", "mode=FLAT")
        broken = live.replace("applied=true", "applied=false").replace("error=null", "error=IllegalStateException: private context")
        wrong_sdk = live.replace("35.0", "3500000")
        logs = "\n".join([blur, flat, broken, wrong_sdk, live])
        self.assertEqual(smoke.capture_mode_lines(logs),
                         ["effect=liquid mode=CAPTURE applied=true sdk=35.0 error=null"])
        states = smoke.vendor_statuses(logs)
        self.assertEqual(len(states), 4)
        self.assertIn("effect=liquid mode=CAPTURE applied=false sdk=35.0 error=IllegalStateException", states)
        self.assertNotIn("private context", str(states))

    @patch("android_smoke.library_gestures")
    @patch("android_smoke.shell")
    def test_library_motion_uses_both_settings_and_cleans_up_on_error(self, shell, actions):
        actions.side_effect = RuntimeError("Synthetic gesture failure")
        with self.assertRaisesRegex(RuntimeError, "Synthetic gesture failure"):
            smoke.with_library_motion("44")
        self.assertEqual([c.args for c in shell.call_args_list], [
            ("settings", "put", "global", "transition_animation_scale", "1"),
            ("settings", "put", "global", "animator_duration_scale", "1"),
            ("settings", "put", "global", "animator_duration_scale", "0"),
            ("settings", "put", "global", "transition_animation_scale", "0"),
        ])
        actions.assert_called_once_with("44")

    @patch("android_smoke.time.sleep")
    @patch("android_smoke.screenshot")
    @patch("android_smoke.compare_roi")
    @patch("android_smoke.fab_accent", return_value={"count": 10, "x": 42, "y": 48})
    @patch("android_smoke.shutil.copyfile")
    @patch("android_smoke.wait_for")
    @patch("android_smoke.view_bounds")
    @patch("android_smoke.xml_dump")
    @patch("android_smoke.subprocess.Popen")
    def test_fab_uses_later_held_frame_but_never_one_after_release(self, popen, _xml, bounds, wait, copy, accent, roi, shot, _sleep):
        bounds.return_value = (915, 2030, 1085, 2200)
        finger = popen.return_value.__enter__.return_value
        finger.poll.side_effect = [None, None, None, None, None, 0]
        finger.returncode = 0
        roi.side_effect = [
            {"fraction": 0.08, "meanDelta": 5}, {"fraction": 0, "meanDelta": 0},
            {"fraction": 0.08, "meanDelta": 5}, {"fraction": 0.006, "meanDelta": 1},
        ]
        with tempfile.TemporaryDirectory() as out, patch("android_smoke.OUT", Path(out)):
            self.assertIsNone(smoke.drag_with_snapshot("44", 1000, 2115))
            log = (Path(out) / "diagnostics.txt").read_text()
            self.assertEqual(log.count("Held FAB changed pixels:"), 2)
            self.assertIn("held_accent", log)
            self.assertNotIn("11c-held-fab-drag-2", log)
            copy.assert_called_once_with(Path(out) / "11c-held-fab-drag-1.png", Path(out) / "11c-held-fab-drag.png")
        self.assertEqual(shot.call_count, 3)
        self.assertEqual(accent.call_count, 3)
        wait.assert_called_once_with("44", "#home-fab", absent=("#home-fab-import", "#home-fab-new", "#editor-back"))
        self.assertEqual(roi.call_count, 4)

    @patch("android_smoke.xml_dump")
    @patch("android_smoke.shell")
    def test_return_scroll_requires_observable_top_and_full_toolbar(self, shell, xml):
        shell.return_value = "44"
        row1 = screen("第二张导图", resource="home-open-1")
        row0 = screen("第一张导图", resource="home-open-0")
        folded = screen("快捷搜索", resource="home-search-quick") + screen("浮动工具", resource="home-fab")
        count = screen("最近导图 (13)", resource="home-count")
        inline = "".join(screen(label, resource=key) for key, label in
                         (("home-search", "搜索"), ("home-view", "布局"), ("home-import", "导入"), ("home-new", "新建")))
        xml.side_effect = [f"<root>{row1}{folded}</root>", f"<root>{row0}{count}{inline}{folded}</root>",
                           f"<root>{row0}{count}{inline}</root>"]
        smoke.restore_library_top("44", max_swipes=4)
        self.assertEqual(sum(c.args[:2] == ("input", "swipe") for c in shell.call_args_list), 2)
        shell.reset_mock()
        xml.side_effect = [f"<root>{row0}{count}{folded}</root>"] * 4
        with self.assertRaisesRegex(RuntimeError, "expanded start in 3 swipes"):
            smoke.restore_library_top("44", max_swipes=3)
        self.assertEqual(sum(c.args[:2] == ("input", "swipe") for c in shell.call_args_list), 3)

    @patch("android_smoke.time.sleep")
    @patch("android_smoke.xml_dump")
    @patch("android_smoke.shell")
    def test_search_does_not_type_before_native_focus_and_ime(self, shell, xml, _sleep):
        resource = smoke.APP + ":id/home-search-compact-input"
        field = screen("搜索", resource=resource)
        focused = field.replace('enabled="true"', 'enabled="true" focused="true"')
        query = focused.replace("搜索", smoke.CHILD)
        xml.side_effect = [field, focused, focused, query]
        shell.side_effect = ["44", "44", "mInputShown=false", "44", "mInputShown=true",
                             "44", "mInputShown=true"]
        smoke.wait_compact_input("44")
        self.assertEqual(xml.call_count, 3)
        smoke.wait_compact_input("44", smoke.CHILD)
        self.assertEqual(xml.call_count, 4)
        self.assertFalse(any(c.args[0] == "input" for c in shell.call_args_list))

    @patch("android_smoke.time.sleep")
    @patch("android_smoke.time.monotonic", side_effect=[0, 1, 20])
    @patch("android_smoke.xml_dump")
    @patch("android_smoke.shell")
    def test_search_does_not_fake_a_missing_focus_with_a_tap(self, shell, xml, _time, _sleep):
        xml.return_value = screen("搜索", resource="home-search-compact-input")
        shell.return_value = "44"
        with self.assertRaisesRegex(RuntimeError, "focused=False"):
            smoke.wait_compact_input("44")
        shell.assert_called_once_with(f"pidof {smoke.APP} || true")

    @patch("android_smoke.xml_dump")
    @patch("android_smoke.shell")
    def test_fold_scroll_progress_obeys_actual_header_and_fab_visibility(self, shell, xml):
        shell.return_value = "44"
        header = screen("顶部", resource="home-header") + screen("折叠工具", resource="home-header-tools")
        search = screen("折叠搜索", resource="home-search-quick")
        fab = screen("浮动工具", resource="home-fab")
        xml.side_effect = [f"<root>{header}{search}</root>", f"<root>{header}{search}{fab}</root>"]
        smoke.observe_folded_library("44", max_swipes=3)
        shell.assert_any_call("input", "swipe", "490", "1740", "490", "920", "650")
        shell.reset_mock()
        xml.side_effect = [f"<root>{header}{search}</root>"] * 3
        with self.assertRaisesRegex(RuntimeError, "missing.*home-fab"):
            smoke.observe_folded_library("44", max_swipes=2)
        self.assertEqual(sum(c.args[:2] == ("input", "swipe") for c in shell.call_args_list), 2)

    def test_bounds_and_package_scope(self):
        self.assertEqual(smoke.labels(screen("新建导图", package="other")), [])
        self.assertEqual(smoke.labels(screen("完成", enabled="false")), [])
        self.assertEqual(smoke.labels(screen("子主题", attr="content-desc")), [("子主题", (72, 40))])

    @patch("android_smoke.shell")
    def test_requires_all_expected_controls_in_one_snapshot(self, shell):
        shell.side_effect = [
            "44", screen("新建导图"), "44",
            screen("＋ 新建导图，从空白画布开始，导入文件", attr="content-desc"),
        ]
        with patch("android_smoke.time.sleep"):
            self.assertEqual(smoke.wait_for("44", "新建导图", "导入文件"), (72, 40))

    @patch("android_smoke.shell")
    def test_testid_is_exact_even_if_current_text_is_english(self, shell):
        shell.side_effect = [
            "44", screen("New map", resource="home-new-other"),
            "44", screen("New map", attr="content-desc", resource=smoke.APP + ":id/home-new"),
        ]
        with patch("android_smoke.time.sleep"):
            self.assertEqual(smoke.wait_for("44", "#home-new", "New map"), (72, 40))
        self.assertEqual(shell.call_count, 4)
        self.assertEqual(smoke.labels(screen("", resource="prompt-input")), [("#prompt-input", (72, 40))])

    @patch("android_smoke.xml_dump")
    @patch("android_smoke.wait_for")
    def test_geometry_requires_matching_center_and_height_by_native_bounds(self, wait_for, xml_dump):
        logo = screen("Wmind", resource="home-logo").replace("[12,20][132,60]", "[12,20][52,60]")
        capsule = screen("", resource="home-header-tools")
        quick = screen("搜索", resource="home-search-quick").replace("[12,20][132,60]", "[56,20][96,60]")
        xml_dump.return_value = f"<root>{logo}{capsule}{quick}</root>"
        self.assertEqual(smoke.check_header_geometry("44", quick=True), (12, 20, 132, 60))
        wait_for.assert_called_with("44", "#home-logo", "#home-header-tools", "#home-search-quick", absent=())
        xml_dump.return_value = xml_dump.return_value.replace("[56,20][96,60]", "[56,20][96,70]")
        with self.assertRaisesRegex(RuntimeError, "height/center"):
            smoke.check_header_geometry("44", quick=True)

    @patch("android_smoke.wait_compact_input")
    @patch("android_smoke.screenshot")
    @patch("android_smoke.wait_for")
    @patch("android_smoke.tap")
    @patch("android_smoke.shell")
    def test_compact_search_types_without_tapping_input_and_filters_both_fields(self, shell, tap, wait, screenshot, focused):
        smoke.compact_search("44")
        shell.assert_called_once_with("input", "text", smoke.CHILD)
        wait.assert_any_call("44", "搜索结果 (0)", "#home-search-compact-input")
        wait.assert_any_call("44", "搜索结果 (1)", "#home-open-0", "#home-search-compact-input", absent=("#home-search",))
        self.assertEqual([call.args for call in focused.call_args_list], [("44",), ("44", smoke.CHILD), ("44", smoke.CHILD)])
        tap.assert_any_call("44", "#home-search-scope-content", "#home-search-scope-name")
        tap.assert_any_call("44", "#home-search-compact-clear")
        tap.assert_any_call("44", "#home-search-compact-close")
        self.assertNotIn(("44", "#home-search-compact-input"), [args.args for args in tap.call_args_list])
        self.assertEqual([call.args[0] for call in screenshot.call_args_list],
                         ["11a-compact-search-autofocus", "11a-scrolled-content-query"])

    @patch("android_smoke.screenshot")
    @patch("android_smoke.shell")
    def test_english_home_does_not_satisfy_chinese_reopen(self, shell, screenshot):
        xml = "<root>" + "".join(screen(label, resource=resource) for label, resource in zip(
            (*smoke.HOME["en"], "Settings"), ("home-new", "home-import", "", "settings")
        )) + "</root>"
        shell.side_effect = ["44", xml, "44", xml]
        smoke.home("44", "boot", "en", dark=False)
        with patch("android_smoke.time.monotonic", side_effect=[0, 1, 42]), patch("android_smoke.time.sleep"):
            with self.assertRaisesRegex(RuntimeError, "新建"):
                smoke.home("44", "reopen", "zh", dark=False)
        screenshot.assert_called_once()

    @patch("android_smoke.library_gestures")
    @patch("android_smoke.inspect_export_preview")
    @patch("android_smoke.diagnostics")
    @patch("android_smoke.screenshot")
    @patch("android_smoke.home")
    @patch("android_smoke.shell")
    def test_reopen_taps_local_row_not_sync_with_same_title(self, shell, _home, _shot, _log, preview, library_gestures):
        # Both controls expose the title; the sync button appears last in the UI tree.
        library = ("<root>" + screen("未命名导图 2 主题", attr="content-desc",
                                    resource=smoke.APP + ":id/home-open-0")
                   + screen("同步导图 · 未命名导图 · 仅本机", attr="content-desc",
                            resource="cloud-sync-key").replace("[12,20][132,60]", "[202,20][262,60]") + "</root>")
        editor = ("<root>" + screen("查找与大纲", resource="editor-outline")
                  + screen("返回文件库", resource="editor-back") + screen("已保存到本机") +
                  screen("未命名导图") + "</root>")
        grid = library.replace("</root>", screen("导图布局 · 宫格", resource="home-view")
                               + screen("最近导图 (1)", resource="home-count")
                               + screen("更多操作", resource="home-more-0") + "</root>")
        menu = "<root>" + "".join(screen("分享 .wmind 文件" if name == "share" else name, resource="home-menu-" + name)
                                    for name in ("open", "rename", "sync", "share", "delete")) + "</root>"
        rows = grid.replace("导图布局 · 宫格", "导图布局 · 紧凑列表")
        large = grid.replace("导图布局 · 宫格", "导图布局 · 大图")

        def options(target):
            choices = []
            for layout in ("list", "grid", "large"):
                button = screen(layout, resource="home-view-" + layout)
                if layout == target:
                    button = button.replace('enabled="true"', 'enabled="true" selected="true"')
                choices.append(button)
            return "<root>" + "".join(choices) + "</root>"

        editor = editor.replace("</root>", screen("导出", resource="export-open") + "</root>")
        export = "<root>" + screen("分享", resource="export-share") + screen("Wmind", resource="export-wmind") + "</root>"
        frames = iter([grid, menu, menu, grid,
                       grid, options("grid"), options("grid"), large, large,
                       large, options("large"), options("large"), rows, rows, editor,
                       export, export, editor, editor, screen("查找与大纲 " + smoke.CHILD)])
        taps = []
        back = []

        def respond(*args):
            if args[:2] == ("am", "start"):
                return "Status: ok"
            if args[:2] == ("input", "tap"):
                taps.append(args[2:])
            if args == ("input", "keyevent", "KEYCODE_BACK"):
                back.append(args)
            if "dumpsys window" in args[0]:
                return "mCurrentFocus=Window{ab12 u0 com.android.intentresolver/.ChooserActivity}"
            if "uiautomator" in args[0]:
                return next(frames)
            return "44"

        shell.side_effect = respond
        smoke.exercise(reopen=True)
        shell.assert_any_call("input", "swipe", "72", "40", "72", "40", "750")
        shell.assert_any_call("input", "keyevent", "KEYCODE_BACK")
        self.assertEqual(taps[5], ("72", "40"))
        self.assertEqual(len(taps), 9)
        self.assertEqual(len(back), 2)
        self.assertIsNone(next(frames, None))
        preview.assert_called_once_with("44")

    @patch("android_smoke.shell")
    def test_checkerboard_notice_is_present_only_for_transparent_png(self, shell):
        common = screen("当前画布", resource="export-preview-fit")
        png = screen("PNG · 444 × 98 · 当前画布", resource="export-preview-details")
        jpeg = screen("JPEG · 444 × 98 · 当前画布", resource="export-preview-details")
        notice = screen(smoke.CHECKERBOARD_NOTICE)
        source = Path(smoke.__file__).resolve().parents[2] / "mobile/src/export/strings.ts"
        self.assertIn("previewTransparent: '" + smoke.CHECKERBOARD_NOTICE + "'", source.read_text())
        shell.side_effect = ["44", "<root>" + png + common + notice + "</root>",
                             "44", "<root>" + jpeg + common + "</root>",
                             "44", "<root>" + jpeg + common + notice + "</root>"]
        smoke.wait_for("44", "#export-preview-details", "PNG ·", smoke.CHECKERBOARD_NOTICE)
        smoke.wait_for("44", "#export-preview-details", "JPEG ·", absent=(smoke.CHECKERBOARD_NOTICE,))
        with self.assertRaisesRegex(RuntimeError, "Unexpected controls"):
            smoke.wait_for("44", "#export-preview-details", "JPEG ·", absent=(smoke.CHECKERBOARD_NOTICE,))

    @patch("android_smoke.shell")
    def test_png_preview_rejects_covered_editor_controls(self, shell):
        preview = screen("PNG · 444 × 98 · 当前画布", resource="export-preview-details")
        covered_editor = screen("返回文件库", resource="editor-back")
        shell.side_effect = ["44", "<root>" + preview + covered_editor + "</root>", "44", preview]
        args = ("44", "#export-preview-details", "PNG ·", "当前画布")
        with self.assertRaisesRegex(RuntimeError, r"Unexpected controls: .*#editor-back"):
            smoke.wait_for(*args, absent=("#editor-back",))
        self.assertEqual(smoke.wait_for(*args, absent=("#editor-back",)), (72, 40))

    @patch("android_smoke.time.sleep")
    @patch("android_smoke.shell")
    def test_preview_returns_to_selected_export_settings_not_defaults(self, shell, _sleep):
        shown = screen("PNG", resource="export-png")
        selected = shown.replace('enabled="true"', 'enabled="true" selected="true"')
        shell.side_effect = ["44", shown, "44", selected]
        smoke.wait_for("44", "#export-png", selected=("export-png",), absent=("#export-preview-back",))
        self.assertEqual(shell.call_count, 4)

    @patch("android_smoke.shell")
    def test_sharesheet_never_counts_a_permission_dialog_or_recipient(self, shell):
        shell.side_effect = [
            "44", "mCurrentFocus=Window{a u0 com.android.permissioncontroller/.PermissionDialog}",
            "44", "mCurrentFocus=Window{b u0 com.recipient/.ChooserActivity}",
            "44", "mCurrentFocus=Window{c u0 com.android.intentresolver/.ChooserActivityLauncher}",
            "",
        ]
        with patch("android_smoke.time.sleep"):
            smoke.cancel_system_share("44")
        self.assertEqual(shell.call_count, 7)
        self.assertEqual(shell.call_args.args, ("input", "keyevent", "KEYCODE_BACK"))

    @patch("android_smoke.shell")
    def test_sharesheet_wait_reports_app_export_error(self, shell):
        shell.side_effect = ["44", "mCurrentFocus=Window{a u0 app.wmind.mobile/.MainActivity}",
                             screen("导出失败")]
        with self.assertRaisesRegex(RuntimeError, "Error screen: 导出失败"):
            smoke.cancel_system_share("44")

    @patch("android_smoke.shell")
    def test_home_rejects_template_controls_even_if_recent_maps_visible(self, shell):
        shell.side_effect = ["44", "<root>" + screen("Recent maps (2)") +
                             screen("From a template", resource="new-template-mindmap") + "</root>"]
        with self.assertRaisesRegex(RuntimeError, "Unexpected controls"):
            smoke.wait_for("44", "Recent maps (2)", absent=("From a template", "#new-template-mindmap"))

    @patch("android_smoke.tap")
    @patch("android_smoke.home")
    @patch("android_smoke.shell")
    def test_wide_avd_works_when_rotation_lock_is_ignored(self, shell, home, _tap):
        device = {"size": "1080x2400", "density": "500"}
        captures = []

        def apply(*args):
            if args[:2] in (("wm", "size"), ("wm", "density")):
                if len(args) == 3:
                    device[args[1]] = args[2]
                return device[args[1]]

        def record(*args, wide=False, **kwargs):
            captures.append((wide, device["size"], device["density"]))

        shell.side_effect = apply
        home.side_effect = record
        smoke.appearance("44")
        self.assertEqual(captures[3:5], [(True, "1920x1200", "300")] * 2)
        self.assertEqual(captures[5], (False, "1080x2400", "500"))

    @patch("android_smoke.time.sleep")
    @patch("android_smoke.screenshot")
    @patch("android_smoke.wait_for", return_value=(800, 320))
    def test_wide_home_rejects_a_letterboxed_phone_window(self, wait, _screen, _sleep):
        with self.assertRaisesRegex(RuntimeError, "wide layout"):
            smoke.home("44", "wide", "zh", dark=True, wide=True)
        self.assertEqual(wait.call_args.args[1], "#home-import")
        wait.return_value = (1419, 320)
        smoke.home("44", "wide", "zh", dark=True, wide=True)

    def test_rendered_theme_and_orientation_cannot_be_ignored(self):
        smoke.check_frame((1080, 2400, 245), dark=False, wide=False)
        smoke.check_frame((2400, 1080, 38), dark=True, wide=True)
        with self.assertRaisesRegex(RuntimeError, "theme"):
            smoke.check_frame((1080, 2400, 230), dark=True, wide=False)
        with self.assertRaisesRegex(RuntimeError, "orientation"):
            smoke.check_frame((1080, 2400, 30), dark=True, wide=True)

    @patch("android_smoke.shell", return_value="45")
    def test_restarted_process_is_not_a_successful_launch(self, _shell):
        with self.assertRaisesRegex(RuntimeError, "process"):
            smoke.wait_for("44", "新建导图")

    def test_redacts_file_locations_and_credentials(self):
        sample = "Wmind TypeError file:///sdcard/map.wmind user@example.org token=dummy Bearer fake"
        log = smoke.scrub(sample)
        self.assertIn("TypeError", log)
        for private in ("sdcard", "@", "dummy", "fake"):
            self.assertNotIn(private, log)

    def test_android_tools_are_resolved_before_the_build(self):
        workflow = Path(".github/workflows/mobile-smoke.yml").read_text()
        avd = workflow.split("- name: Create clean Android 35 AVD")[1].split("- name:")[0]
        script = textwrap.dedent(avd.split("run: |\n")[1])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            env = {"ANDROID_HOME": tmp, "PATH": "/usr/bin:/bin", "RUNNER_TEMP": tmp,
                   "GITHUB_PATH": str(root / "paths"), "GITHUB_ENV": str(root / "env")}
            for tool in ("platform-tools/adb", "emulator/emulator", "cmdline-tools/9.0/bin/sdkmanager",
                         "cmdline-tools/12.0/bin/sdkmanager", "cmdline-tools/12.0/bin/avdmanager"):
                file = root / tool
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('#!/bin/bash\necho "$0 $*"\n')
                file.chmod(0o755)
            # Simulate old tools that create the AVD data but register it elsewhere.
            (root / "cmdline-tools/12.0/bin/avdmanager").write_text("""#!/bin/bash
echo "$0 $*"
while [[ $# -gt 0 ]]; do
  if [[ "$1" = --path ]]; then
    mkdir -p "$2"
    echo 'AvdId=wmind' > "$2/config.ini"
    break
  fi
  shift
done
""")
            (root / "emulator/emulator").write_text("""#!/bin/bash
if [[ "$1" = -list-avds ]]; then
  grep -Fxq "path=$ANDROID_AVD_HOME/wmind.avd" "$ANDROID_AVD_HOME/wmind.ini" || exit 1
  echo wmind
elif [[ "$1" = -no-window && "$2" = -help-gpu && "${MOCK_OLD_GPU:-0}" = 0 ]]; then
  echo "Valid GPU modes: auto, host, lavapipe, swiftshader"
elif [[ "$1" = -avd ]]; then
  printf '%s\\n' "$*" > "$RUNNER_TEMP/avd-args"
  echo "$$" > "$RUNNER_TEMP/emulator-pid"
  trap 'exit 0' TERM
  while true; do sleep 0.03; done
elif [[ "$1" == -version ]]; then
  echo 'The GUI QEMU requires libpulse.so.0' >&2
  exit 127
fi
""".replace(r'$', '$'))
            (root / "platform-tools/adb").write_text("""#!/bin/bash
if [[ "$*" == 'shell getprop sys.boot_completed' ]]; then
  for _ in {1..60}; do
    if [[ -s "$RUNNER_TEMP/emulator-pid" ]]; then echo 1; exit 0; fi
    sleep .01
  done
elif [[ "$*" == 'shell dumpsys SurfaceFlinger'* ]]; then
  echo 'GLES: test Mesa renderer'
elif [[ "$*" == 'emu kill' ]]; then
  kill "$(cat "$RUNNER_TEMP/emulator-pid")"
fi
""")
            (root / "emulator/source.properties").write_text("Pkg.Revision=1.0.0\n")
            image = root / "system-images/android-35/default/x86_64/package.xml"
            image.parent.mkdir(parents=True)
            image.touch()
            for version in ("12.0", "latest"):
                if version == "latest":
                    (root / "cmdline-tools/latest").symlink_to("12.0")
                setup = subprocess.check_output(["bash", "-c", script], cwd=root, env=env, text=True)
                self.assertIn(f"{version}/bin/sdkmanager", setup)
                self.assertIn(f"{version}/bin/avdmanager", setup)
                self.assertIn(f"{root}/platform-tools", (root / "paths").read_text())
                exported = dict(line.split("=", 1) for line in (root / "env").read_text().splitlines())
                self.assertEqual(exported["ANDROID_AVD_HOME"], f"{root}/wmind-avd")
                self.assertIn("--path " + exported["ANDROID_AVD_HOME"] + "/wmind.avd", setup)
                # A fresh step needs the persisted registry, no GUI loader, and a
                # real boot sequence before the build is allowed to start.
                launcher = Path("scripts/mobile/run_smoke_avd.sh").resolve()
                smoke_env = {**env, **exported, "HOME": str(root / "other-home"),
                             "ANDROID_SERIAL": "emulator-5554", "GITHUB_ACTIONS": "true",
                             "PATH": str(root / "platform-tools") + ":/usr/bin:/bin"}
                preflight = subprocess.run(["bash", str(launcher), "preflight"], cwd=root,
                                           capture_output=True, text=True, env=smoke_env, timeout=10)
                self.assertEqual(preflight.returncode, 0, preflight.stdout + preflight.stderr)
                self.assertIn("GLES: test Mesa renderer", preflight.stdout)
                args = (root / "avd-args").read_text()
                self.assertIn("-gpu lavapipe -no-snapshot -no-window", args)
                diagnostics = root / "dist/android-smoke/emulator-preflight-diagnostics.txt"
                self.assertIn("preflight exit: 0", diagnostics.read_text())
                (root / "avd-args").unlink()
                (root / "emulator-pid").unlink()
                unsupported = subprocess.run(["bash", str(launcher), "preflight"], cwd=root,
                                             capture_output=True, text=True, timeout=5,
                                             env={**smoke_env, "MOCK_OLD_GPU": "1"})
                self.assertEqual(unsupported.returncode, 1)
                self.assertIn("does not advertise the required Lavapipe", unsupported.stderr)
                self.assertFalse((root / "avd-args").exists())
        self.assertLess(workflow.index("Create clean Android 35 AVD"),
                        workflow.index("run_smoke_avd.sh preflight"))
        self.assertLess(workflow.index("run_smoke_avd.sh preflight"), workflow.index(":app:assembleRelease"))
        self.assertLess(workflow.index(":app:assembleRelease"), workflow.index("run_smoke_avd.sh exercise"))

    def test_gradle_retries_only_pinned_marker_and_stops_on_access_restrictions(self):
        script = Path("scripts/mobile/build_smoke_apk.sh").resolve()
        for failures, error, code, calls, result in (
            (0, "marker", "200", 1, 0),
            (1, "marker", "200", 2, 0),
            (2, "marker", "000", 3, 0),
            (3, "marker", "200", 3, 12),
            (3, "marker", "403", 1, 12),
            (3, "marker", "429", 1, 12),
            (1, "compiler", "200", 1, 12),
            (1, "other-marker", "200", 1, 12),
        ):
            with self.subTest(failures=failures, error=error, code=code), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                canned = {
                    "gradlew": """#!/bin/bash
printf '%s\\n' "$*" >> "$RUNNER_TEMP/attempts"
if (( $(wc -l < "$RUNNER_TEMP/attempts") > FAILURE_COUNT )); then exit 0; fi
if [[ "$FAILURE_TYPE" == compiler ]]; then
  echo 'A true Kotlin compilation error'
else
  plugin=org.gradle.toolchains.foojay-resolver-convention
  version=1.0.0
  [[ "$FAILURE_TYPE" != other-marker ]] || version=1.1.0
  echo "Plugin [id: '$plugin', version: '$version'] was not found in any of the following sources:"
  echo "(could not resolve plugin artifact '$plugin:$plugin.gradle.plugin:$version')"
fi
exit 12
""",
                    "curl": """#!/bin/bash
printf '%s\\n' "$*" >> "$RUNNER_TEMP/curl-calls"
printf '%s' "$PORTAL_CODE"
""",
                    "sleep": """#!/bin/bash
printf '%s\\n' "$*" >> "$RUNNER_TEMP/sleeps"
""",
                }
                for name, content in canned.items():
                    file = root / name
                    file.write_text(content)
                    file.chmod(0o755)
                run = subprocess.run(["bash", str(script), "--no-daemon",
                                      "-PreactNativeArchitectures=x86_64", ":app:assembleRelease"],
                                     cwd=root, capture_output=True, text=True,
                                     env={"RUNNER_TEMP": tmp, "PATH": tmp + ":/usr/bin:/bin",
                                          "FAILURE_TYPE": error, "FAILURE_COUNT": str(failures),
                                          "PORTAL_CODE": code})
                self.assertEqual(run.returncode, result, run.stdout + run.stderr)
                attempts = (root / "attempts").read_text().splitlines()
                self.assertEqual(len(attempts), calls)
                self.assertTrue(all("-PreactNativeArchitectures=x86_64 :app:assembleRelease" in call for call in attempts))
                self.assertNotIn("--refresh-dependencies", attempts[0])
                self.assertTrue(all("--refresh-dependencies" in call for call in attempts[1:]))
                if calls > 1:
                    self.assertEqual((root / "sleeps").read_text().splitlines(), ["10", "20"][:calls - 1])
                else:
                    self.assertFalse((root / "sleeps").exists())
                if failures and error == "marker":
                    probes = (root / "curl-calls").read_text().splitlines()
                    self.assertEqual(len(probes), min(failures, calls))
                    for probe in probes:
                        self.assertIn("--head --location", probe)
                        self.assertIn("--proto-redir =https", probe)
                        self.assertIn("https://plugins.gradle.org/m2/", probe)
                else:
                    self.assertFalse((root / "curl-calls").exists())

    def test_independent_ai_diagnostic_never_masks_the_main_smoke_failure(self):
        script = Path("scripts/mobile/run_smoke_avd.sh").read_text()
        tail = "set -euo pipefail\nsmoke_status=0" + script.split("\nsmoke_status=0", 1)[1]
        for main_status, ai_status, offline, expected, calls in (
            (0, 0, "1", 0, True),
            (0, 9, "1", 9, True),
            (7, 0, "1", 7, True),
            (7, 9, "1", 7, True),
            (7, 0, "0", 7, False),
        ):
            with self.subTest(main=main_status, ai=ai_status, offline=offline), tempfile.TemporaryDirectory() as out:
                root = Path(out)
                (root / "dist/android-smoke").mkdir(parents=True)
                (root / "dist/android-smoke/reopen-editor.png").write_bytes(b"synthetic")
                for name, source in {
                    "python3": """#!/bin/bash
printf '%s\\n' "$*" >> Python.calls
if [[ "$*" == *android_ai_smoke.py ]]; then exit "$AI_STATUS"; fi
exit "$MAIN_STATUS"
""",
                    "adb": """#!/bin/bash
case "$*" in
  *ro.kernel.qemu) printf '1\\n';;
  *airplane_mode_on) printf '%s\\n' "$OFFLINE";;
  *wifi_on) printf '0\\n';;
esac
""",
                }.items():
                    file = root / name
                    file.write_text(source)
                    file.chmod(0o755)
                run = subprocess.run(["bash", "-c", tail], cwd=root, capture_output=True, text=True,
                                     env={"PATH": out + ":/usr/bin:/bin", "OFFLINE": offline,
                                          "MAIN_STATUS": str(main_status), "AI_STATUS": str(ai_status)})
                self.assertEqual(run.returncode, expected, run.stdout + run.stderr)
                argv = (root / "Python.calls").read_text()
                self.assertIn("scripts/mobile/android_smoke.py", argv)
                self.assertEqual("scripts/mobile/android_ai_smoke.py" in argv, calls)

    def test_dedicated_workflow_has_no_release_or_signing_access(self):
        workflow = Path(".github/workflows/mobile-smoke.yml").read_text()
        for forbidden in ("secrets.", "tags:", "pull_request", "contents: write", "macos-"):
            self.assertNotIn(forbidden, workflow)
        self.assertIn("-PreactNativeArchitectures=x86_64 :app:assembleRelease", workflow)
        launcher = Path("scripts/mobile/run_smoke_avd.sh").read_text()
        self.assertIn("run_smoke_avd.sh exercise", workflow)
        self.assertIn("android_smoke.py", launcher)
        self.assertIn("android_ai_smoke.py", launcher)
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotIn(".apk", workflow.split("path: |")[-1])


if __name__ == "__main__":
    unittest.main()
