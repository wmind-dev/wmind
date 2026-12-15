"""Tests for the XML and environment guards in the auxiliary AVD check."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import android_ai_smoke as smoke


class AIAndroidSmokeTests(unittest.TestCase):
    def test_native_input_bounds_and_text_ignore_foreign_package(self):
        xml = '''<hierarchy>
         <node package="com.other.app" resource-id="ai-chat-input" text="other" bounds="[0,0][40,90]" />
         <node package="app.wmind.mobile" resource-id="app.wmind.mobile:id/ai-chat-input"
          text="native wrap regression" bounds="[111,100][350,190]" />
        </hierarchy>'''
        self.assertEqual(smoke.input_box(xml), smoke.InputBox(90, "native wrap regression"))
        self.assertIsNone(smoke.input_box(xml.replace('[111,100][350,190]', '')))

    def test_portrait_limits_use_native_override_density_and_font_scale(self):
        density = "Physical density: 420\nOverride density: 500"
        self.assertEqual(smoke.composer_limits(density, "null"), (138, 325))
        self.assertEqual(smoke.composer_limits(density, "1.25"), (138, 400))
        with self.assertRaisesRegex(RuntimeError, "density"):
            smoke.composer_limits("", "1")

    def test_composer_controls_share_one_row_and_raw_synthetic_tree_is_filtered(self):
        xml = '''<hierarchy>
         <node package="app.wmind.mobile" resource-id="ai-chat-input"
          text="unexpected sensitive text" bounds="[150,390][850,520]" focused="true"/>
         <node package="app.wmind.mobile" resource-id="ai-chat-mode" bounds="[0,450][120,520]"/>
         <node package="app.wmind.mobile" resource-id="ai-chat-send" bounds="[870,450][1000,520]"/>
         <node package="keyboard" text="foreign suggestion" bounds="[10,520][990,1000]"/>
        </hierarchy>'''
        self.assertTrue(smoke.same_composer_row(xml))
        self.assertFalse(smoke.same_composer_row(xml.replace('[870,450][1000,520]', '[870,550][1000,620]')))
        with tempfile.TemporaryDirectory() as directory, patch.object(smoke, "OUT", Path(directory)):
            smoke.record_composer("fixture", xml, "native")
            evidence = (Path(directory) / "ai-composer-fixture.xml").read_text()
        self.assertIn('exact_text="False"', evidence)
        self.assertIn('actual_length="25"', evidence)
        self.assertNotIn("sensitive", evidence)
        self.assertNotIn("suggestion", evidence)

    @patch("android_ai_smoke.verify_value")
    @patch("android_ai_smoke.shell")
    def test_type_observed_checks_exact_prefix_and_repairs_only_missing_tail(self, shell, verify):
        name = "ai-local-baseUrl"
        verify.side_effect = ["https://127.", "https://127.0.0.1:1/", "https://127.0.0.1:1/v1"]
        self.assertEqual(smoke.type_observed(name, "https://", "127.0.0.1:1/v1"), "https://127.0.0.1:1/v1")
        self.assertEqual([c.args for c in shell.call_args_list], [("input", "text", value) for value in
                         ("127.0.0.1:1/", "0.0.1:1/", "v1")])
        self.assertTrue(all(c.kwargs.get("focused") for c in verify.call_args_list))

    @patch("android_ai_smoke.xml_dump")
    @patch("android_ai_smoke.shell")
    def test_sheet_seeks_real_visible_controls_even_if_a_clipped_node_exists(self, shell, xml):
        panel = '<node package="app.wmind.mobile" resource-id="panel-sheet" bounds="[60,400][1040,2210]" />'
        row = ('<node package="app.wmind.mobile" resource-id="ai-local-remove" '
               'enabled="true" bounds="[99,2280][950,2360]" />')
        shell.return_value = "44"
        xml.side_effect = [f"<hierarchy>{panel}{row}</hierarchy>",
                           f"<hierarchy>{panel}{row.replace('[99,2280][950,2360]', '[99,1580][950,1660]')}</hierarchy>"]
        smoke.scroll_to_control("44", "ai-local-remove")
        commands = [c.args for c in shell.call_args_list if c.args[:2] == ("input", "swipe")]
        self.assertEqual(len(commands), 1)
        self.assertGreater(int(commands[0][3]), int(commands[0][5]))

    @patch("android_ai_smoke.xml_dump")
    @patch("android_ai_smoke.shell")
    def test_sheet_does_not_skip_missing_controls_or_swipe_outside_the_sheet(self, shell, xml):
        panel = '<node package="app.wmind.mobile" resource-id="panel-sheet" bounds="[60,400][1040,2210]" />'
        fake = '<node package="never.wmind" resource-id="ai-local-remove" enabled="true" bounds="[99,700][950,900]" />'
        shell.return_value = "44"
        xml.return_value = f"<hierarchy>{panel}{fake}</hierarchy>"
        with self.assertRaisesRegex(RuntimeError, "after 2 panel swipes"):
            smoke.scroll_to_control("44", "ai-local-remove", up=True, max_swipes=2)
        commands = [c.args for c in shell.call_args_list if c.args[:2] == ("input", "swipe")]
        self.assertEqual(len(commands), 2)
        self.assertTrue(all(400 < int(c[3]) < int(c[5]) < 2210 for c in commands))

    def test_refuse_even_a_github_actions_avd_when_wifi_does_not_turn_off(self):
        def stubborn(*args):
            if args[-1] == "wifi_on":
                return "1"
            return "1" if args[0] in ("getprop", "settings") else ""

        with (patch.dict(os.environ, {"GITHUB_ACTIONS": "true", "ANDROID_SERIAL": "emulator-5554"}),
              patch.object(smoke, "shell", side_effect=stubborn) as shell,
              patch.object(smoke.time, "sleep"),
              patch.object(smoke, "configure") as change):
            with self.assertRaisesRegex(RuntimeError, "fresh offline"):
                smoke.main()
            shell.assert_any_call("svc", "wifi", "disable")
            change.assert_not_called()

    def test_reassert_offline_and_check_both_states_before_ai(self):
        with (patch.dict(os.environ, {"GITHUB_ACTIONS": "true", "ANDROID_SERIAL": "emulator-5554"}),
              patch.object(smoke, "shell", side_effect=["1", "", "1", "", "1", "0"]) as shell):
            smoke.enforce_offline_fixture()
            self.assertEqual([call.args for call in shell.call_args_list], [
                ("getprop", "ro.kernel.qemu"),
                ("cmd", "connectivity", "airplane-mode", "enable"),
                ("settings", "get", "global", "airplane_mode_on"),
                ("svc", "wifi", "disable"),
                ("settings", "get", "global", "airplane_mode_on"),
                ("settings", "get", "global", "wifi_on"),
            ])

    def test_a_physical_device_is_not_reconfigured(self):
        with (patch.dict(os.environ, {"GITHUB_ACTIONS": "true", "ANDROID_SERIAL": "emulator-5554"}),
              patch.object(smoke, "shell", return_value="0") as shell):
            with self.assertRaisesRegex(RuntimeError, "fresh offline"):
                smoke.enforce_offline_fixture()
            shell.assert_called_once_with("getprop", "ro.kernel.qemu")


if __name__ == "__main__":
    unittest.main()
