"""Supplemental black-box AI UI check on the clean, offline Android smoke AVD."""

from dataclasses import dataclass
import os
import re
import time
from xml.etree import ElementTree

from android_smoke import APP, OUT, diagnostics, screenshot, shell, tap, wait_for, xml_dump

# On-device loopback cannot reach a real provider; nobody is listening on port
# 1 in the fresh AVD. This is a synthetic value, never a GitHub secret.
BASE = "https://127.0.0.1:1/v1"
MODEL = "wmind-smoke-model"
PLACEHOLDER_KEY = "wmind-smoke-fake-key"
TEXT_A = "native%swrap%sregression%s" * 12
TEXT_B = "another%sline%sfor%sclamp%s" * 14


@dataclass(frozen=True)
class InputBox:
    height: int
    text: str


def node_for(xml, test_id):
    return next((node for node in ElementTree.fromstring(xml).iter("node")
                 if node.get("package") == APP
                 and node.get("resource-id", "").rsplit("/", 1)[-1] == test_id), None)


def input_box(xml):
    node = node_for(xml, "ai-chat-input")
    if node is None:
        return None
    bounds = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
    if not bounds:
        return None
    _, top, _, bottom = map(int, bounds.groups())
    return InputBox(bottom - top, node.get("text", ""))


def measure(predicate):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        try:
            result = input_box(xml_dump())
            if result and predicate(result):
                return result
        except ElementTree.ParseError:
            pass
        time.sleep(0.25)
    raise RuntimeError("AI input did not reach the expected layout/text state")


def hide_keyboard():
    if keyboard_visible():
        shell("input", "keyevent", "KEYCODE_BACK")


def keyboard_visible():
    return "mInputShown=true" in shell("dumpsys input_method | grep -F mInputShown= || true")


def wait_keyboard(visible):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        if keyboard_visible() == visible:
            return
        time.sleep(0.2)
    raise RuntimeError("Android IME visibility did not change as expected")


def local_form(pid):
    tap(pid, "#settings", "#home-new")
    tap(pid, "#settings-ai", "#settings-page-back")
    # Stable option ID is shared with legacy settings/new-map chooser; the
    # dropdown settings variant can require expanding the current selection.
    xml = xml_dump()
    if node_for(xml, "ai-local-baseUrl") is None:
        if node_for(xml, "ai-settings-provider") is not None:
            tap(pid, "#ai-settings-provider")
        tap(pid, "#ai-mode-local")
    wait_for(pid, "#ai-local-baseUrl", "#ai-local-model", "#ai-local-apiKey")


def configure(pid):
    local_form(pid)
    # Never replace an existing profile, even if the guard's fresh-emulator
    # assumption is broken.
    wait_for(pid, "#ai-local-baseUrl", absent=("#ai-local-remove",))
    for control, seed in (("baseUrl", BASE), ("model", MODEL), ("apiKey", PLACEHOLDER_KEY)):
        tap(pid, "#ai-local-" + control)
        shell("input", "text", seed)
        hide_keyboard()
    tap(pid, "#ai-local-save")
    wait_for(pid, "已保存", "#ai-local-remove")
    tap(pid, "#panel-close")
    tap(pid, "#settings-page-back")


def exercise(pid):
    tap(pid, "#home-open-0", "#home-new")
    tap(pid, "#editor-ai", "#editor-back")
    wait_for(pid, "#ai-chat-input", "#ai-chat-mode", "#ai-chat-menu",
             absent=("发送范围", "服务器会话保存历史", "#ai-chat-history"))
    tap(pid, "#ai-chat-menu")
    wait_for(pid, "#ai-chat-device", "发送范围")
    tap(pid, "#ai-chat-menu")
    wait_for(pid, "#ai-chat-input", "#ai-chat-mode", absent=("发送范围", "#ai-chat-device"))
    tap(pid, "#ai-chat-mode")
    wait_for(pid, "编辑导图", selected=("ai-chat-mode",))
    tap(pid, "#ai-chat-mode")
    wait_for(pid, "问答", absent=("编辑导图",))

    tap(pid, "#ai-chat-input")
    wait_keyboard(True)
    initial = measure(lambda field: field.height > 0)
    shell("input", "text", TEXT_A)
    grown = measure(lambda field: field.height >= initial.height + 24 and "regression" in field.text)
    shell("input", "text", TEXT_B)
    measure(lambda field: abs(field.height - grown.height) <= 3 and "clamp" in field.text)
    wait_for(pid, "#ai-chat-send", "#ai-chat-mode")
    screenshot("13-zh-ai-keyboard-multiline")
    hide_keyboard()
    wait_keyboard(False)
    wait_for(pid, "#ai-chat-send", "#ai-chat-input")
    tap(pid, "#ai-chat-send")
    wait_for(pid, "没有完成请求", "#ai-chat-send")
    measure(lambda field: "regression" in field.text and "clamp" in field.text)
    screenshot("14-zh-ai-offline-error-draft-retained")
    tap(pid, "#panel-close")
    tap(pid, "#editor-back", "#editor-ai")
    wait_for(pid, "#home-open-0", "#home-new", absent=("#ai-chat-input",))


def clear_fixture(pid):
    local_form(pid)
    tap(pid, "#ai-local-remove")
    wait_for(pid, "不会删除导图")
    # The underlying form is hidden from accessibility while the app's
    # confirmation is open; only the confirmation's button is reachable.
    tap(pid, "删除手机 AI 配置", "不会删除导图")
    wait_for(pid, "#ai-local-baseUrl", absent=("#ai-local-remove",))
    tap(pid, "#panel-close")
    tap(pid, "#settings-page-back")


def main():
    if (os.environ.get("GITHUB_ACTIONS") != "true" or shell("getprop", "ro.kernel.qemu") != "1"
            or shell("settings", "get", "global", "airplane_mode_on") != "1"
            or shell("settings", "get", "global", "wifi_on") != "0"):
        raise RuntimeError("Use only the fresh offline GitHub Actions smoke AVD")
    pid = shell(f"pidof {APP} || true")
    if not pid.isdigit():
        raise RuntimeError("Run after android_smoke.py, with its synthetic maps open in the library")
    OUT.mkdir(parents=True, exist_ok=True)
    try:
        configure(pid)
        exercise(pid)
        clear_fixture(pid)
    finally:
        diagnostics(pid)


if __name__ == "__main__":
    main()
