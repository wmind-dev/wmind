"""Tests for the XML and environment guards in the auxiliary AVD check."""
import os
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

    def test_refuse_even_a_github_actions_avd_when_online(self):
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}), patch.object(
            smoke, "shell", side_effect=["1", "1", "1"]
        ), patch.object(smoke, "configure") as change:
            with self.assertRaisesRegex(RuntimeError, "fresh offline"):
                smoke.main()
            change.assert_not_called()


if __name__ == "__main__":
    unittest.main()
