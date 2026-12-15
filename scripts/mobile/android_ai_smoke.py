"""Supplemental black-box AI UI check on the clean, offline Android smoke AVD."""

from dataclasses import dataclass
import os
import re
import subprocess
import time
from xml.etree import ElementTree

from android_smoke import APP, OUT, diagnostics, labels, screenshot, shell, tap, view_bounds, wait_for, xml_dump

# On-device loopback cannot reach a real provider; nobody is listening on port
# 1 in the fresh AVD. This is a synthetic value, never a GitHub secret.
BASE = "https://127.0.0.1:1/v1"
SAVED_BASE = BASE + "/chat/completions"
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


def scroll_to_control(pid, name, *, up=False, max_swipes=6, notice=False):
    """Use real swipes inside the visible, owned sheet. Never act on clipped or disabled controls."""
    for attempt in range(max_swipes + 1):
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App restarted while scrolling the AI settings")
        try:
            snapshot = xml_dump()
            panel = node_for(snapshot, "panel-sheet")
            if panel is None:
                raise RuntimeError("The native AI settings sheet is not open")
            left, top, right, bottom = view_bounds(snapshot, "panel-sheet")
            present = labels(snapshot)
            if notice:
                if any(name in label and left <= x <= right and top + 4 <= y <= bottom - 4
                       for label, (x, y) in present):
                    return
            else:
                target = node_for(snapshot, name)
                if target is not None and target.get("enabled") == "true":
                    try:
                        x0, y0, x1, y1 = view_bounds(snapshot, name)
                    except RuntimeError:
                        pass  # A clipped node can still exist; use a real swipe to reveal it.
                    else:
                        if y1 - y0 >= 24 and left <= (x0 + x1) / 2 <= right and top + 4 <= (y0 + y1) / 2 <= bottom - 4:
                            return
            if attempt < max_swipes:
                x = (left + right) // 2
                height = bottom - top
                first, last = top + int(height * 0.86), top + int(height * 0.38)
                if up:
                    first, last = last, first
                shell("input", "swipe", str(x), str(first), str(x), str(last), "480")
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
    raise RuntimeError(f"AI settings did not expose #{name} after {max_swipes} panel swipes")


def verify_value(name, value):
    expected = (value,) if isinstance(value, str) else value
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        try:
            node = node_for(xml_dump(), name)
            if node is not None and node.get("text", "") in expected:
                return
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
        time.sleep(0.25)
    raise RuntimeError(f"The synthetic value did not reach #{name}")


def local_form(pid):
    tap(pid, "#settings", "#home-new")
    tap(pid, "#settings-ai", "#settings-page-back")
    # Stable option ID is shared with legacy settings/new-map chooser; the
    # dropdown settings variant can require expanding the current selection.
    xml = xml_dump()
    if node_for(xml, "ai-local-baseUrl") is None:
        if node_for(xml, "ai-mode-select") is not None:
            tap(pid, "#ai-mode-select")
        tap(pid, "#ai-mode-local")
    wait_for(pid, "#ai-local-baseUrl")


def configure(pid):
    local_form(pid)
    # Never replace an existing profile, even if the guard's fresh-emulator
    # assumption is broken.
    wait_for(pid, "#ai-local-baseUrl", absent=("#ai-local-remove",))
    initial_fields = xml_dump()
    initial_url = node_for(initial_fields, "ai-local-baseUrl")
    if initial_url is None or initial_url.get("text", "") not in ("", "https://api.openai.com/v1"):
        raise RuntimeError("The fresh offline AI fixture unexpectedly already has an endpoint")
    scroll_to_control(pid, "ai-local-apiKey")
    key_field = node_for(xml_dump(), "ai-local-apiKey")
    if key_field is None or key_field.get("text", "") not in ("", "API 密钥"):
        raise RuntimeError("The fresh offline AI fixture unexpectedly already has a saved key")
    for control, seed in (("baseUrl", BASE), ("model", MODEL), ("apiKey", PLACEHOLDER_KEY)):
        name = "ai-local-" + control
        scroll_to_control(pid, name, up=(control == "baseUrl"))
        tap(pid, "#" + name)
        wait_keyboard(True)
        shell("input", "text", seed)
        if control != "apiKey":
            verify_value(name, seed)
        hide_keyboard()
        wait_keyboard(False)
    scroll_to_control(pid, "ai-local-save")
    tap(pid, "#ai-local-save")
    # Confirmation appears in the heading; the Remove action can be below the
    # fold. Both must exist, but they do not need to coexist in one viewport.
    scroll_to_control(pid, "已保存", up=True, notice=True)
    wait_for(pid, "已保存")
    scroll_to_control(pid, "ai-local-remove")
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
    wait_for(pid, "问答")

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
    verify_value("ai-local-baseUrl", SAVED_BASE)
    scroll_to_control(pid, "ai-local-model")
    verify_value("ai-local-model", MODEL)
    scroll_to_control(pid, "ai-local-remove")
    tap(pid, "#ai-local-remove")
    wait_for(pid, "不会删除导图")
    # The underlying form is hidden from accessibility while the app's
    # confirmation is open; only the confirmation's button is reachable.
    tap(pid, "删除手机 AI 配置", "不会删除导图")
    scroll_to_control(pid, "ai-local-baseUrl", up=True)
    verify_value("ai-local-baseUrl", ("", "https://api.openai.com/v1"))
    wait_for(pid, "#ai-local-baseUrl", absent=("#ai-local-remove",))
    tap(pid, "#panel-close")
    tap(pid, "#settings-page-back")


def enforce_offline_fixture():
    # Android's system UI (e.g. the share chooser) can change service state.
    # Reassert isolation at the boundary of the AI test, not on a physical phone.
    if (os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("ANDROID_SERIAL") != "emulator-5554"
            or shell("getprop", "ro.kernel.qemu") != "1"):
        raise RuntimeError("Use only the fresh offline GitHub Actions smoke AVD")
    shell("cmd", "connectivity", "airplane-mode", "enable")
    for _ in range(6):
        if shell("settings", "get", "global", "airplane_mode_on") == "1":
            break
        time.sleep(0.5)
    else:
        raise RuntimeError("AI fixture airplane mode did not activate")
    shell("svc", "wifi", "disable")
    for _ in range(6):
        airplane = shell("settings", "get", "global", "airplane_mode_on")
        wifi = shell("settings", "get", "global", "wifi_on")
        if airplane == "1" and wifi == "0":
            print("AI fixture isolation verified: virtual device, airplane=1, Wi-Fi=0", flush=True)
            return
        time.sleep(0.5)
    print(f"AI fixture isolation failed: airplane_enabled={airplane == '1'}, Wi-Fi_disabled={wifi == '0'}", flush=True)
    raise RuntimeError("Use only the fresh offline GitHub Actions smoke AVD")


def main():
    enforce_offline_fixture()
    pid = shell(f"pidof {APP} || true")
    if not pid.isdigit():
        raise RuntimeError("Run after android_smoke.py, with its synthetic maps open in the library")
    OUT.mkdir(parents=True, exist_ok=True)
    try:
        configure(pid)
        exercise(pid)
        clear_fixture(pid)
    except Exception:
        try:
            screenshot("15-ai-diagnostic-failure", optional=True)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
        raise
    finally:
        diagnostics(pid)


if __name__ == "__main__":
    main()
