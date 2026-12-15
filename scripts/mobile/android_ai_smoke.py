"""Supplemental black-box AI UI check on the clean, offline Android smoke AVD."""

from dataclasses import dataclass
import math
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
DRAFT_PARTS = (
    ("single", "native"),
    ("grown", " wrap regression on small screens"),
    ("capped", " another line for clamp brings plenty of text into the small box and keeps the send button visible"),
    ("continued", " the final words still fit in this draft"),
)
COMPOSER_IDS = ("ai-chat-input", "ai-chat-mode", "ai-chat-send")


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


def composer_limits(density_output, font_scale):
    densities = re.findall(r"(?im)^(?:Physical|Override) density: (\d+)\s*$", density_output)
    density = int(densities[-1]) / 160 if densities else 0
    scale = 1 if font_scale == "null" else float(font_scale)
    if not density or not math.isfinite(scale) or scale <= 0:
        raise RuntimeError("Could not read native portrait density/font scale")
    line = math.ceil(22 * max(1, scale))
    return round(max(44, line + 16) * density), round((4 * line + 16) * density)


def same_composer_row(xml):
    try:
        composer, mode, send = [view_bounds(xml, control) for control in COMPOSER_IDS]
    except RuntimeError:
        return False
    x, top, right, bottom = composer
    return (mode[2] <= x and right <= send[0]
            and top <= (mode[1] + mode[3]) / 2 <= bottom
            and top <= (send[1] + send[3]) / 2 <= bottom)


def record_composer(stage, xml, expected):
    # Store only the three synthetic composer nodes, never the full device UI
    # tree or settings fields. Copy the text only if it exactly matches our seed.
    tree = ElementTree.Element("composer", stage=stage, expected_length=str(len(expected)))
    field = input_box(xml)
    if field:
        tail = expected[-24:]
        matches = field.text == expected
        tree.attrib.update(height=str(field.height), actual_length=str(len(field.text)),
                           exact_text=str(matches), same_row=str(same_composer_row(xml)), expected_tail=tail,
                           tail_matches=str(bool(tail) and field.text.endswith(tail)))
    for control in COMPOSER_IDS:
        node = node_for(xml, control)
        if node is not None:
            attrs = {k: node.get(k, "") for k in ("package", "resource-id", "class", "bounds", "enabled", "focused")}
            if control == "ai-chat-input" and field and field.text == expected:
                attrs["text"] = field.text
            ElementTree.SubElement(tree, "node", attrs)
    ElementTree.ElementTree(tree).write(OUT / f"ai-composer-{stage}.xml", encoding="utf-8")
    print("AI native composer", stage, tree.attrib, flush=True)


def observe_composer(stage, expected, height_ok, *, focused=True):
    deadline = time.monotonic() + 12
    last = None
    latest_xml = "<hierarchy />"
    while time.monotonic() < deadline:
        try:
            xml = xml_dump()
            field = input_box(xml)
            latest_xml = xml
            node = node_for(xml, "ai-chat-input")
            valid = (field is not None and field.text == expected and height_ok(field.height)
                     and same_composer_row(xml) and (not focused or node.get("focused") == "true"))
            if valid:
                if last == field:  # Two native layouts, not the first intermediate reflow.
                    record_composer(stage, xml, expected)
                    return field
                last = field
            else:
                last = None
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            last = None
        time.sleep(0.25)
    record_composer(stage + "-failed", latest_xml, expected)
    raise RuntimeError(f"AI composer {stage}: native text, stable height or aligned controls did not match")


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


def record_ai_field(name, node, expected):
    # Only native geometry and equality/length for the synthetic profile. The
    # protected field never contributes its value to logs or artifacts.
    attrs = {"field": name, "visible": str(node is not None)}
    if node is not None:
        attrs.update({k: node.get(k, "") for k in ("class", "bounds", "enabled", "focused")})
        if name != "ai-local-apiKey" and expected is not None:
            text = node.get("text", "")
            attrs.update(expected_length=str(len(expected)), actual_length=str(len(text)),
                         exact_text=str(text == expected), prefix_length=str(len(os.path.commonprefix((text, expected)))))
    print("AI native fixture field", attrs, flush=True)
    ElementTree.ElementTree(ElementTree.Element("field", attrs)).write(
        OUT / f"ai-composer-fixture-{name}.xml", encoding="utf-8")


def verify_value(name, value, *, focused=False, partial_from=None):
    expected = (value,) if isinstance(value, str) else value
    deadline = time.monotonic() + 12
    previous = None
    node = None
    while time.monotonic() < deadline:
        try:
            native = node_for(xml_dump(), name)
            node = native
            if node is not None and (not focused or node.get("focused") == "true"):
                text = node.get("text", "")
                if text in expected:
                    return text
                # A fixture-only short key burst can be truncated on a busy
                # software emulator. Confirm the exact partial prefix twice,
                # then return it so the caller can send only the missing keys.
                if partial_from is not None and len(partial_from) <= len(text) < len(value) and value.startswith(text):
                    if previous == text and keyboard_visible():
                        return text
                    previous = text
                else:
                    previous = None
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            previous = None
        time.sleep(0.25)
    record_ai_field(name, node, expected[0])
    raise RuntimeError(f"The synthetic value did not reach #{name}")


def wait_field_focus(name):
    wait_keyboard(True)
    deadline = time.monotonic() + 12
    node = None
    while time.monotonic() < deadline:
        try:
            xml = xml_dump()
            node = node_for(xml, name)
            if node is not None and node.get("focused") == "true" and node.get("enabled") == "true":
                view_bounds(xml, name)
                if keyboard_visible():
                    return node
        except (RuntimeError, ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
        time.sleep(0.25)
    record_ai_field(name, node, None)
    raise RuntimeError(f"No visible, focused native field and IME for #{name}")


def type_observed(name, prefix, suffix):
    recovered = False
    for offset in range(0, len(suffix), 12):
        part = suffix[offset:offset + 12]
        value = prefix + part
        shell("input", "text", part.replace(" ", "%s"))
        verified = verify_value(name, value, focused=True, partial_from=None if recovered else prefix)
        if verified != value:
            # Do not clear, retype complete fields, move focus or accept an
            # incorrect value. Allow one bounded repair of an observed prefix.
            print(f"AI native fixture #{name}: appending an observed missing synthetic suffix", flush=True)
            shell("input", "text", value[len(verified):].replace(" ", "%s"))
            verify_value(name, value, focused=True)
            recovered = True
        prefix = value
    return prefix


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
        focused = wait_field_focus(name)
        if control != "apiKey":
            type_observed(name, "", seed)
            record_ai_field(name, node_for(xml_dump(), name), seed)
        else:
            record_ai_field(name, focused, None)
            shell("input", "text", seed)  # Masked by Android's secure field; validate through save/reopen.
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
    wait_for(pid, "#ai-chat-page", "#ai-chat-back", "#ai-chat-input", "#ai-chat-mode", "#ai-chat-menu",
             absent=("发送范围", "#panel-close", "#editor-back", "#ai-chat-history"))
    tap(pid, "#ai-chat-menu")
    wait_for(pid, "#ai-chat-device", "发送范围")
    tap(pid, "#ai-chat-menu")
    wait_for(pid, "#ai-chat-input", "#ai-chat-mode", absent=("发送范围", "#ai-chat-device"))
    tap(pid, "#ai-chat-mode")
    wait_for(pid, "编辑导图", selected=("ai-chat-mode",))
    tap(pid, "#ai-chat-mode")
    wait_for(pid, "问答")

    tap(pid, "#ai-chat-input")
    wait_field_focus("ai-chat-input")
    low, cap = composer_limits(shell("wm", "density"), shell("settings", "get", "system", "font_scale"))
    size = {}
    draft = ""
    for stage, part in DRAFT_PARTS:
        # Short, distinct appends: no 300-character interleaved key burst; every
        # real native draft must exactly match before we send more keys.
        draft = type_observed("ai-chat-input", draft, part)
        if stage == "single":
            height_ok = lambda height: abs(height - low) <= 3
        elif stage == "grown":
            height_ok = lambda height: size["single"] + 24 <= height < cap - 3
        else:
            height_ok = lambda height: abs(height - cap) <= 3
        size[stage] = observe_composer(stage, draft, height_ok).height
        wait_keyboard(True)
        if stage in ("single", "grown", "continued"):
            screenshot("13-zh-ai-keyboard-" + stage)
    if abs(size["capped"] - size["continued"]) > 3:
        raise RuntimeError("AI native composer changed height after its cap")
    wait_for(pid, "#ai-chat-send", "#ai-chat-mode")
    hide_keyboard()
    wait_keyboard(False)
    wait_for(pid, "#ai-chat-send", "#ai-chat-input")
    tap(pid, "#ai-chat-send")
    wait_for(pid, "没有完成请求", "#ai-chat-send")
    observe_composer("offline-draft", draft, lambda height: height >= size["continued"] - 3, focused=False)
    screenshot("14-zh-ai-offline-error-draft-retained")
    tap(pid, "#ai-chat-back")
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
