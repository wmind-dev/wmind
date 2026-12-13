"""UI selector and crash-path fixtures. Run without a device."""

from pathlib import Path
import unittest
from unittest.mock import patch

import android_smoke as smoke


def screen(text, *, package=smoke.APP, attr="text", enabled="true"):
    return (f'<hierarchy><node package="{package}" {attr}="{text}" '
            f'enabled="{enabled}" bounds="[12,20][132,60]" /></hierarchy>')


class AndroidSmokeTests(unittest.TestCase):
    def test_error_boundary_and_template_fallback_are_failures(self):
        for message in ("无法显示内容", "文件库暂时无法打开", "导图暂时无法显示", "模板预览不可用"):
            with self.subTest(message=message), self.assertRaisesRegex(RuntimeError, message):
                smoke.labels(screen(message))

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

    def test_dedicated_workflow_has_no_release_or_signing_access(self):
        workflow = Path(".github/workflows/mobile-smoke.yml").read_text()
        for forbidden in ("secrets.", "tags:", "pull_request", "contents: write", "macos-"):
            self.assertNotIn(forbidden, workflow)
        self.assertIn("-PreactNativeArchitectures=x86_64 :app:assembleRelease", workflow)
        self.assertIn("android_smoke.py", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotIn(".apk", workflow.split("path: |")[-1])


if __name__ == "__main__":
    unittest.main()
