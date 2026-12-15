"""Black-box smoke test for a fresh, offline CI AVD. No physical device targets."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from xml.etree import ElementTree

APP = "app.wmind.mobile"
OUT = Path("dist/android-smoke")
ERRORS = (
    "文件未能完整保存", "文件已生成，但无法打开系统分享面板",
    "Could not save the complete file", "system share sheet could not open",
    "无法显示内容", "文件库暂时无法打开", "导图暂时无法显示", "模板预览不可用",
    "操作未完成", "未保存", "点此重试", "保存失败", "语言偏好无法保存",
    "Cannot open the library", "Cannot display this map", "Preview unavailable",
    "Action failed", "Could not save", "Not saved", "Tap to retry",
    "导出失败", "未能写入或分享文件", "未能生成文件", "无法打开系统分享面板",
    "Export failed", "Could not save or share", "Could not create the file", "Sharing is not available",
)
HOME = {
    "en": ("New", "Import", "Recent maps ("),
    "zh": ("新建", "导入", "最近导图 ("),
}
CHECKERBOARD_NOTICE = "棋盘格不导出。"
HOME_TEMPLATE = {"en": "From a template", "zh": "从模板开始"}
CHILD = "WmindSmoke"
ADB = ["adb", "-s", "emulator-5554"]


def shell(*args):
    return subprocess.check_output([*ADB, "shell", *args], text=True, timeout=18).strip()


def labels(xml):
    """React Native may expose a button's child text as a combined content-desc."""
    nodes = []
    for node in ElementTree.fromstring(xml).iter("node"):
        if node.get("package") != APP:
            continue
        text = " ".join(node.get(key, "") for key in ("text", "content-desc")).strip()
        for error in ERRORS:
            if error in text:
                raise RuntimeError("Error screen: " + error)
        bounds = re.fullmatch(r"\[(\d+),(\d+)]\[(\d+),(\d+)]", node.get("bounds", ""))
        if bounds and node.get("enabled") != "false":
            left, top, right, bottom = map(int, bounds.groups())
            if right > left and bottom > top:
                center = ((left + right) // 2, (top + bottom) // 2)
                if text:
                    nodes.append((text, center))
                # RN exposes testID as a raw resource-id or an Android-qualified path.
                test_id = node.get("resource-id", "").rsplit("/", 1)[-1]
                if test_id:
                    nodes.append(("#" + test_id, center))
    return nodes


def scrub(log):
    log = re.sub(r"(?i)(?:https?|file|content)://\S+|[\w.-]+@[\w.-]+\.\w+", "[redacted]", log)
    log = re.sub(r"(?i)(?:bearer\s+|(?:token|password|secret)\s*[:=]\s*)\S+|[\w-]{32,}", "[redacted]", log)
    return "\n".join(line[:400] for line in log.splitlines()[-120:])


def frame_stats(png):
    # Read the original screencap with Expo's locked pngjs dependency. No upload
    # of modified images and no additional Python or npm installation on the runner.
    return json.loads(subprocess.check_output(["node", "-e", """
const {width, height, data} = require('pngjs').PNG.sync.read(require('node:fs').readFileSync(0));
const samples = [];
for (let y = Math.floor(height / 10); y < height * 0.9; y += 12) {
  for (let x = 0; x < width; x += 12) {
    const i = 4 * (y * width + x);
    samples.push(Math.round((data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10));
  }
}
samples.sort((a, b) => a - b);
console.log(JSON.stringify([width, height, samples[Math.floor(samples.length / 2)]]));
"""], input=png, cwd="mobile", timeout=12))


def check_frame(stats, *, dark, wide):
    width, height, median = stats
    if (width > height) != wide:
        raise RuntimeError(f"Unexpected orientation: {width}x{height}; wide={wide}")
    if (dark and median > 115) or (not dark and median < 155):
        raise RuntimeError(f"Wrong rendered home theme: median={median}; dark={dark}")


def screenshot(name, *, dark=None, wide=False, optional=False):
    print(f"Capturing {name}", flush=True)
    # Never capture the launcher, keyboard settings or another app's window.
    focus = shell("dumpsys window | grep 'mCurrentFocus=' || true")
    if APP + "/" not in focus:
        if optional:
            return
        raise RuntimeError(f"{name}: Wmind does not have window focus")
    data = subprocess.check_output([*ADB, "exec-out", "screencap", "-p"], timeout=12)
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise RuntimeError(f"{name}: no PNG returned")
    (OUT / f"{name}.png").write_bytes(data)
    if dark is not None:
        stats = frame_stats(data)
        print(f"{name}: {stats[0]}x{stats[1]}, median luminance={stats[2]}", flush=True)
        check_frame(stats, dark=dark, wide=wide)


def xml_dump():
    return shell(": >/sdcard/wmind-smoke.xml && uiautomator dump /sdcard/wmind-smoke.xml "
                 ">/dev/null && cat /sdcard/wmind-smoke.xml")


def wait_for(pid, *expected, absent=(), selected=()):
    deadline = time.monotonic() + 40
    missing = list(expected)
    visible = []
    print("Waiting for", *expected, flush=True)
    while time.monotonic() < deadline:
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App process disappeared or restarted")
        # Ignore transient dumps during launch/modal transitions, not error labels.
        try:
            xml = xml_dump()
            nodes = labels(xml)
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            time.sleep(0.5)
            continue
        visible = [text for text, _ in nodes if text.startswith("#")]
        matches = {word: center for word in expected for text, center in nodes
                   if (word == text if word.startswith("#") else word in text)}
        missing = [word for word in expected if word not in matches]
        if not missing and selected:
            active = {node.get("resource-id", "").rsplit("/", 1)[-1]
                      for node in ElementTree.fromstring(xml).iter("node")
                      if node.get("package") == APP and
                      (node.get("selected") == "true" or node.get("checked") == "true")}
            missing.extend("selected:" + control for control in selected if control not in active)
        if not missing:
            unexpected = [word for word in absent if any(
                word == text if word.startswith("#") else word in text for text, _ in nodes)]
            if unexpected:
                raise RuntimeError(f"Unexpected controls: {unexpected}")
            return matches[expected[0]]
        time.sleep(0.5)
    raise RuntimeError(f"Timed out waiting for {missing}; visible test IDs: {visible}")


def tap(pid, *expected):
    x, y = wait_for(pid, *expected)
    shell("input", "tap", str(x), str(y))


def cancel_system_share(pid):
    # A system chooser (not Wmind, a permission dialog, or a recipient app) must own
    # the foreground first. Verify the Android 35 component, not translated labels.
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App process disappeared or restarted while sharing")
        focus = shell("dumpsys window | grep 'mCurrentFocus=' || true")
        if re.search(r"(?:^|\s)(?:com\.android\.intentresolver/(?:com\.android\.intentresolver)?"
                     r"\.ChooserActivity(?:Launcher)?|android/com\.android\.internal\.app\.ChooserActivity)(?=[}\s]|$)",
                     focus):
            # Never interact with an external recipient.
            shell("input", "keyevent", "KEYCODE_BACK")
            return
        if APP + "/" in focus:
            try:
                labels(xml_dump())  # Fail on the underlying export error, not a generic timeout.
            except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
                pass
        time.sleep(0.5)
    raise RuntimeError("Android system sharesheet did not open")


def choose_library_layout(pid, new, *, current):
    buttons = ("#home-view-list", "#home-view-grid", "#home-view-large")
    tap(pid, "#home-view")
    wait_for(pid, *buttons, selected=("home-view-" + current,))
    tap(pid, "#home-view-" + new, *buttons)
    wait_for(pid, "#home-view", absent=buttons)


def account_page(pid):
    # Signed-out "My" is a route, not a sheet laid over a hittable library.
    tap(pid, "#cloud-account", "#home-new")
    wait_for(pid, "#cloud-account-page-back", absent=("#home-new", "#home-import", "#home-search", "#home-view", "#panel-close"))
    screenshot("06e-my-account")
    tap(pid, "#cloud-account-page-back")
    wait_for(pid, "#cloud-account", "#home-new", absent=("#cloud-account-page-back",))


def open_after_menu(pid):
    # The first run chose grid. After restart verify both the persisted mode and the actual map count.
    x, y = wait_for(pid, "#home-open-0", "#home-more-0", "#home-count", "最近导图 (1)", "#home-view")
    shell("input", "swipe", str(x), str(y), str(x), str(y), "750")
    wait_for(pid, "#home-menu-open", "#home-menu-rename", "#home-menu-sync", "#home-menu-share", "#home-menu-delete")
    screenshot("08-zh-grid-menu")
    tap(pid, "#home-menu-share", "分享 .wmind 文件")
    cancel_system_share(pid)
    wait_for(pid, "#home-open-0", "未命名导图", "最近导图 (1)", absent=("#home-menu-share",))
    screenshot("09-zh-grid-after-share")
    # The chooser makes the previously persisted grid mode explicit, not inferred
    # from a translated toggle label; both the added large view and list still
    # display the same original map with its contextual actions.
    choose_library_layout(pid, "large", current="grid")
    wait_for(pid, "#home-open-0", "#home-more-0", "未命名导图", "最近导图 (1)")
    screenshot("09b-zh-large-after-restart")
    choose_library_layout(pid, "list", current="large")
    tap(pid, "#home-open-0", "未命名导图")


def diagnostics(pid):
    # Do not retain a raw logcat, UI dump, source map or test APK.
    scope = [f"--pid={pid}"] if pid else ["-b", "crash"]
    log = subprocess.check_output([
        *ADB, "logcat", "-d", "-v", "brief", *scope,
        "ReactNativeJS:W", "ReactNative:E", "AndroidRuntime:E", "libc:F", "*:S",
    ], text=True, errors="replace", timeout=10)
    with (OUT / "diagnostics.txt").open("a") as stream:
        print(scrub(log), file=stream)
    if re.search(r"FATAL EXCEPTION|Fatal signal|\[Wmind\].*(?:Error|failed)", log, re.I):
        raise RuntimeError("Native or JS failure in filtered app log")


def home(pid, name, lang, *, dark, wide=False):
    for attempt in range(3):
        import_x, _ = wait_for(pid, "#home-import", "#home-new", "#settings", *HOME[lang],
                               absent=(HOME_TEMPLATE[lang], "#new-template-mindmap", "#language-settings", "#my-shares"))
        try:
            # A wide display with a centered portrait-only app is not a wide layout.
            if wide and import_x < 1920 * 2 // 3:
                raise RuntimeError(f"Expected wide layout; home-import center x={import_x}")
            screenshot(name, dark=dark, wide=wide)
            return
        except RuntimeError:
            # uiMode/resizing can briefly retain the old surface after the tree changes.
            if attempt == 2:
                raise
            time.sleep(0.5)


def viewport(*, wide):
    # AOSP headless AVDs can accept a rotation request but stay portrait.
    # Use logical window dimensions: 1024 x 640 dp or 346 x 768 dp.
    shell("wm", "size", "1920x1200" if wide else "1080x2400")
    shell("wm", "density", "300" if wide else "500")
    print(shell("wm", "size"), shell("wm", "density"), flush=True)


def appearance(pid):
    home(pid, "01-en-light-narrow", "en", dark=False)
    shell("cmd", "uimode", "night", "yes")
    home(pid, "02-en-dark-narrow", "en", dark=True)
    tap(pid, "#settings")
    tap(pid, "#language-settings", "#settings-ai", "#settings-update")
    tap(pid, "#language-zh", "#language-system", "#language-en", "简体中文")
    tap(pid, "#settings-page-back", "#language-settings", "简体中文", "AI 设置")
    home(pid, "03-zh-dark-narrow", "zh", dark=True)
    viewport(wide=True)
    home(pid, "04-zh-dark-wide", "zh", dark=True, wide=True)
    shell("cmd", "uimode", "night", "no")
    home(pid, "05-zh-light-wide", "zh", dark=False, wide=True)
    viewport(wide=False)
    home(pid, "06-zh-light-phone", "zh", dark=False)


def signed_out_ai(pid):
    # This clean offline AVD has no account. Do not enter a URL, request a model,
    # expose credentials or take screenshots of the authentication form.
    wait_for(pid, "连接自托管服务", "只连接你信任的 Wmind 服务器。", absent=("#ai-mode-server", "#ai-mode-local", "#ai-mode-select"))
    shell("input", "keyevent", "KEYCODE_BACK")
    wait_for(pid, "#home-new", "#settings", absent=("连接自托管服务",))

def settings(pid):
    version = (Path(__file__).resolve().parents[2] / "VERSION").read_text().strip()
    tap(pid, "#settings", "设置")
    tap(pid, "#settings-update", "#settings-ai", "软件更新", "AI 设置")
    # The production UI displays update-unavailable if the installed app lacks the
    # native module, its provider or its permission declaration. Never request access.
    wait_for(pid, "#update-version", "当前版本", "Wmind " + version, "#update-check", "检查更新",
             absent=("#update-unavailable", "此构建不支持应用内安装", "#update-install"))
    screenshot("06a-zh-settings")
    tap(pid, "#settings-ai")
    tap(pid, "#ai-mode-select", "选择 AI 服务")
    tap(pid, "#ai-mode-server", "#ai-mode-local")
    wait_for(pid, "#ai-mode-select", "连接自托管服务", "只连接你信任的 Wmind 服务器。")
    tap(pid, "#ai-mode-select", "连接自托管服务")
    tap(pid, "#ai-mode-local", "#ai-mode-server", "选择 AI 服务")
    wait_for(pid, "#ai-local-baseUrl", "#ai-local-model", "#ai-local-apiKey", "API 地址（仅 HTTPS）",
             absent=("连接自托管服务",))
    # Restore the server preference for the clean offline generation check.
    tap(pid, "#ai-mode-select", "#ai-local-baseUrl")
    tap(pid, "#ai-mode-server", "#ai-mode-local")
    wait_for(pid, "#ai-mode-select", "连接自托管服务", absent=("#ai-local-apiKey",))
    shell("input", "keyevent", "KEYCODE_BACK")
    wait_for(pid, "#settings-page-back", "#settings-ai", absent=("#ai-local-apiKey",))
    tap(pid, "#settings-page-back")
    wait_for(pid, "#home-new", "#settings", absent=("#settings-page",))


def animated_panels(pid):
    # Leave the rest of the suite in Reduce Motion; this path enables the real
    # app transition on the AVD and exercises button/outside/back + handoffs.
    shell("settings", "put", "global", "transition_animation_scale", "1")
    try:
        tap(pid, "#settings")
        tap(pid, "#settings-about", "#settings-page-back")
        wait_for(pid, "#about-page-back", "#about-version", "#about-github", "#about-website", "关于 Wmind",
                 absent=("#settings-about", "#home-new", "#panel-close"))
        screenshot("06d-zh-about")
        shell("input", "keyevent", "KEYCODE_BACK")
        tap(pid, "#settings-page-back", "#settings-about")
        wait_for(pid, "#home-new", "#settings", absent=("#settings-page-back",))
        settings(pid)
    finally:
        shell("settings", "put", "global", "transition_animation_scale", "0")


def inspect_export_preview(pid):
    tap(pid, "#export-open")
    tap(pid, "#export-png")
    tap(pid, "#export-scale-1")
    tap(pid, "#export-pad-24")
    tap(pid, "#export-transparent")
    tap(pid, "#export-preview")
    outside_preview = ("#export-share", "#editor-back", "#editor-outline", "#export-open")
    wait_for(pid, "#export-preview-details", "PNG ·", "当前画布", "#export-preview-fit",
             CHECKERBOARD_NOTICE, absent=outside_preview)
    screenshot("10-zh-png-export-preview")
    tap(pid, "#export-preview-plus")
    tap(pid, "#export-preview-fit")
    shell("input", "keyevent", "KEYCODE_BACK")
    wait_for(pid, "#export-preview", "#export-share", absent=("#export-preview-back",),
             selected=("export-png", "export-scale-1", "export-pad-24", "export-transparent"))
    tap(pid, "#export-jpeg")
    tap(pid, "#export-preview")
    wait_for(pid, "#export-preview-details", "JPEG ·", absent=(*outside_preview, CHECKERBOARD_NOTICE))
    tap(pid, "#export-preview-back")
    wait_for(pid, "#export-preview", selected=("export-jpeg", "export-scale-1", "export-pad-24"))


def view_bounds(xml, control):
    for node in ElementTree.fromstring(xml).iter("node"):
        if (node.get("package") != APP or node.get("resource-id", "").rsplit("/", 1)[-1] != control):
            continue
        match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds", ""))
        if match:
            x0, y0, x1, y1 = map(int, match.groups())
            if x1 > x0 and y1 > y0:
                return (x0, y0, x1, y1)
    raise RuntimeError(f"No visible native bounds for #{control}")


def check_header_geometry(pid, *, quick):
    ids = ("home-logo", "home-header-tools", *(("home-search-quick",) if quick else ()))
    wait_for(pid, *("#" + item for item in ids), absent=() if quick else ("#home-search-quick",))
    snapshot = xml_dump()
    logo, toolbar, *search = [view_bounds(snapshot, item) for item in ids]
    for x0, y0, x1, y1 in (logo, *search):
        if abs((y1 - y0) - (toolbar[3] - toolbar[1])) > 2 or abs((y0 + y1) - (toolbar[1] + toolbar[3])) > 4:
            raise RuntimeError(f"Header control height/center mismatch: logo={logo}, toolbar={toolbar}, search={search}")
        if abs((x1 - x0) - (y1 - y0)) > 2:
            raise RuntimeError(f"Header logo/search box is not square: {(x0, y0, x1, y1)}")
    return toolbar


def wait_compact_input(pid, value=None):
    deadline = time.monotonic() + 16
    focused = keyboard = valid_text = False
    while time.monotonic() < deadline:
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App restarted while opening the compact search")
        try:
            snapshot = ElementTree.fromstring(xml_dump())
            box = next((node for node in snapshot.iter("node")
                        if node.get("package") == APP and
                        node.get("resource-id", "").rsplit("/", 1)[-1] == "home-search-compact-input"), None)
            focused = box is not None and box.get("focused") == "true" and box.get("enabled") == "true"
            valid_text = box is not None and (value is None or box.get("text") == value)
            if focused:
                keyboard = "mInputShown=true" in shell("dumpsys input_method | grep -F mInputShown= || true")
                if keyboard and valid_text:
                    print("Compact search native focus/IME verified", flush=True)
                    return
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            pass
        time.sleep(0.25)
    raise RuntimeError(f"Compact search did not reach expected focus/IME/text: focused={focused}, "
                       f"keyboard={keyboard}, value_matches={valid_text}")


def compact_search(pid):
    tap(pid, "#home-search-quick", "#home-fab")
    wait_for(pid, "#home-search-compact-input", "#home-search-compact-scope", "#home-search-compact-close")
    # No tap into TextInput: opening the pill must focus it and show the real
    # keyboard, even if the headless emulator is slow to finish the animation.
    wait_compact_input(pid)
    screenshot("11a-compact-search-autofocus")
    shell("input", "text", CHILD)
    wait_compact_input(pid, CHILD)
    wait_for(pid, "搜索结果 (0)", "#home-search-compact-input")
    tap(pid, "#home-search-compact-scope")
    tap(pid, "#home-search-scope-content", "#home-search-scope-name")
    wait_for(pid, "搜索结果 (1)", "#home-open-0", "#home-search-compact-input", absent=("#home-search",))
    wait_compact_input(pid, CHILD)
    screenshot("11a-scrolled-content-query")
    tap(pid, "#home-search-compact-clear")
    wait_for(pid, "最近导图 (13)")
    tap(pid, "#home-search-compact-close")
    wait_for(pid, "#home-header", absent=("#home-search-compact-input", "#home-search-compact-close"))


def capture_mode_lines(log):
    # BackdropApi.sdkFull in vendor 2.2.1 is rendered as major.minor ("35.0").
    pattern = r"(?:^|:\s+)(effect=liquid(?:-blur)? mode=CAPTURE applied=true sdk=\d+\.\d+ error=null)$"
    return [match[1] for line in log.splitlines() if (match := re.search(pattern, line.strip()))]


def vendor_statuses(log):
    # Preserve only the public backend/mode/error type, not free-form log content.
    pattern = (r"(?:^|:\s+)(effect=[a-z-]+ mode=(?:CAPTURE|FLAT|PLATFORM|MEMBER) "
               r"applied=(?:true|false) sdk=\d+\.\d+ error=)"
               r"(null|[A-Za-z]+(?:Error|Exception))(?:$|:)")
    return [match[1] + match[2] for line in log.splitlines() if (match := re.search(pattern, line.strip()))]


def require_vendor_capture(pid):
    app_records = subprocess.check_output([
        *ADB, "logcat", "-d", "-v", "brief", f"--pid={pid}", "GlassLab:I", "*:S",
    ], text=True, errors="replace", timeout=10)
    lines = capture_mode_lines(app_records)
    with (OUT / "diagnostics.txt").open("a") as stream:
        print("Filtered vendor renderer states:", json.dumps(vendor_statuses(app_records)[-16:]), file=stream)
        if lines:
            print("Vendor glass shader:", lines[-1], file=stream)
    if not lines:
        raise RuntimeError("Missing successful vendor AGSL capture; a flat or blur-only fallback is not optical evidence")


def compare_roi(previous, following, bounds):
    raw = subprocess.check_output(["node", "scripts/mobile/compare_glass.mjs",
                                   str(previous), str(following), *map(str, bounds)], text=True, timeout=12)
    return json.loads(raw)


def fab_accent(frame, bounds):
    return json.loads(subprocess.check_output([
        "node", "scripts/mobile/compare_glass.mjs", "--fab-accent", str(frame), *map(str, bounds),
    ], text=True, timeout=12))


def drag_with_snapshot(pid, x, y):
    # One continuous native gesture. A slow software renderer can present the
    # initial movement after the fixed one-second point. Keep only frames for
    # which the input command was still holding the pointer after the capture.
    dock = view_bounds(xml_dump(), "home-fab")
    args = [*ADB, "shell", "input", "swipe", str(x), str(y), str(x - 360), str(y - 490), "4200"]
    frames = []
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as finger:
        started = time.monotonic()
        for index, offset in enumerate((0.8, 1.65, 2.5, 3.35)):
            time.sleep(max(0, started + offset - time.monotonic()))
            if finger.poll() is not None:
                break
            name = f"11c-held-fab-drag-{index}"
            before = round((time.monotonic() - started) * 1000)
            screenshot(name)
            after = round((time.monotonic() - started) * 1000)
            if finger.poll() is not None:
                (OUT / f"{name}.png").unlink(missing_ok=True)
                break
            frames.append((name, before, after))
        try:
            finger.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            finger.kill()
            finger.communicate()
            raise
        if finger.returncode != 0:
            raise RuntimeError("Android could not finish the synthetic swipe")
    wait_for(pid, "#home-fab", absent=("#home-fab-import", "#home-fab-new", "#editor-back"))
    if view_bounds(xml_dump(), "home-fab") != dock:
        raise RuntimeError("FAB did not return to its original dock")
    if not frames:
        return "No screenshot was captured while the FAB pointer was still held"
    size = max(6, (dock[2] - dock[0]) // 10)
    origin = [x - size, y - size, x + size, y + size]
    # The list is idle and held at the same scroll offset; measure both the
    # original red + and the region where the displaced button should show up.
    corridor = [max(0, x - 285), max(0, y - 375), x - 55, y - 115]
    baseline = OUT / "11-frosted-scrolled-library.png"
    # Also record the actual red icon centroid while held for interpretation.
    # This does not replace either of the two independent pixel assertions.
    path = [max(0, x - 430), max(0, y - 580), dock[2], dock[3]]
    baseline_accent = fab_accent(baseline, path)
    accepted = None
    with (OUT / "diagnostics.txt").open("a") as stream:
        for name, before, after in frames:
            held = OUT / f"{name}.png"
            original = compare_roi(baseline, held, origin)
            moved = compare_roi(baseline, held, corridor)
            print("Held FAB changed pixels:", json.dumps({"screen": name, "held_ms": [before, after],
                  "baseline_accent": baseline_accent, "held_accent": fab_accent(held, path),
                  "dock": original, "drag path": moved}), file=stream)
            if accepted is None and original["fraction"] >= 0.06 and original["meanDelta"] >= 0.6 and moved["fraction"] >= 0.004:
                accepted = held
    if accepted is None:
        return "No live screenshot showed the FAB leave its dock and appear in the drag path"
    shutil.copyfile(accepted, OUT / "11c-held-fab-drag.png")
    return None


def restore_library_top(pid, cards=13, max_swipes=14):
    """Drive real scroll gestures until the start of the library is observable."""
    required = {"#home-count", "#home-search", "#home-view", "#home-import", "#home-new", "#home-open-0"}
    forbidden = {"#home-fab", "#home-search-quick", "#home-search-compact-input"}
    count_text = f"最近导图 ({cards})"
    seen = set()
    for attempt in range(max_swipes + 1):
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App process disappeared while returning to the library start")
        try:
            labels_now = [word for word, _ in labels(xml_dump())]
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            labels_now = []
        seen = set(labels_now)
        # Merely seeing the first card during a fling is not enough: the count
        # and genuine inline toolbar must return, and the folded controls must hide.
        if required <= seen and not (seen & forbidden) and any(count_text in word for word in seen):
            print(f"Library start observed after {attempt} downward swipes", flush=True)
            return
        if attempt < max_swipes:
            shell("input", "swipe", "490", "590", "490", "2080", "450")
    raise RuntimeError(f"Library did not reach its expanded start in {max_swipes} swipes; first row: "
                       f"{'#home-open-0' in seen}, folded toolbar: {bool(seen & forbidden)}")


def observe_folded_library(pid, max_swipes=6):
    """Swipe until the native folded controls appear, not a guessed distance."""
    expected = {"#home-header", "#home-search-quick", "#home-fab", "#home-header-tools"}
    hidden = {"#home-search", "#home-search-compact-input", "#home-fab-import", "#home-fab-new"}
    seen = set()
    for attempt in range(max_swipes + 1):
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App process disappeared while folding the library")
        try:
            seen = {word for word, _ in labels(xml_dump())}
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            seen = set()
        if expected <= seen and not (seen & hidden):
            print(f"Library fold observed after {attempt} upward swipes", flush=True)
            return
        if attempt < max_swipes:
            shell("input", "swipe", "490", "1740", "490", "920", "650")
    raise RuntimeError(f"Library did not expose its folded controls in {max_swipes} swipes: "
                       f"missing {sorted(expected - seen)}; unexpectedly visible {sorted(seen & hidden)}")


def glass_pixels(pid):
    # Change cards and text beneath the fixed polymer while keeping the actual
    # native chrome, orientation, locale and theme fixed. Large cards present
    # much stronger contrast (white mind-map backgrounds on the dark library).
    shell("cmd", "uimode", "night", "yes")
    failure = False
    try:
        wait_for(pid, "#home-view", "最近导图 (13)")
        choose_library_layout(pid, "large", current="list")
        observe_folded_library(pid)
        fixed = check_header_geometry(pid, quick=True)
        x0, y0, x1, y1 = fixed
        # Leave the translucent antialias/shadow fringe outside the ROI; changes
        # outside the fixed pill therefore cannot pass this assertion.
        pad = max(2, (y1 - y0) // 5)
        roi = [str(v) for v in (x0 + pad, y0 + pad, x1 - pad, y1 - pad)]
        shell("dumpsys", "gfxinfo", APP, "reset")
        probes = []
        # Traverse more than one phone-sized preview boundary even if the
        # fold started in the middle of a white tile, not near its edge.
        for n, distance in enumerate((0, 120, 205, 285, 430)):
            if distance:
                shell("input", "swipe", "490", "1420", "490", str(1420 - distance), "580")
            if view_bounds(xml_dump(), "home-header-tools") != fixed:
                raise RuntimeError("Can only compare glass pixels in a stationary header")
            name = f"11b-glass-motion-{n}"
            screenshot(name)
            probes.append(OUT / f"{name}.png")
            if n == 0:
                # A stationary pair measures render noise; not evidence of motion.
                screenshot("11b-glass-static")
        # Exercise more than a first reactive frame before accepting the lens.
        for _ in range(5):
            shell("input", "swipe", "490", "1420", "490", "920", "760")
        wait_for(pid, "#home-fab", "#home-search-quick")
        static = compare_roi(probes[0], OUT / "11b-glass-static.png", roi)
        evidence = [compare_roi(a, b, roi) for a, b in zip(probes, probes[1:])]
        # The dark theme stays active while white synthetic previews cross the
        # stationary two-icon capsule. Measure both rendered foreground icons.
        contrasts = [json.loads(subprocess.check_output([
            "node", "scripts/mobile/compare_glass.mjs", "--icon-contrast", str(probe), *map(str, fixed),
        ], text=True, timeout=12)) for probe in probes]
        with (OUT / "diagnostics.txt").open("a") as stream:
            print("Stationary glass ROI:", json.dumps(static), file=stream)
            print("Real moving glass ROI (adjacent frames):", json.dumps(evidence), file=stream)
            print("Dark fixed-capsule icon contrast:", json.dumps(contrasts), file=stream)
            # Emulator gfxinfo is diagnostic only, not a hardware frame-time gate.
            stats = shell("dumpsys", "gfxinfo", APP)
            pattern = r"^(?:Total frames rendered|Janky frames(?: \([^)]+\))?|(?:50|90|95|99)th percentile): [0-9.]+[^\r\n]*$"
            for line in re.findall(pattern, stats, re.MULTILINE):
                print(line, file=stream)
        # Preserve the independent motion PNGs and metrics even if status parsing
        # fails. Both successful native capture and the pixel test remain required.
        require_vendor_capture(pid)
        if not any(frame["fraction"] >= 0.04 and frame["meanDelta"] >= max(0.5, static["meanDelta"] + 0.25)
                   for frame in evidence):
            raise RuntimeError(f"Scrolled map pixels did not measurably affect the fixed glass interior: {evidence}")
        if any(sample["contrast"] < 3 for pair in contrasts for sample in pair):
            raise RuntimeError(f"Dark capsule icons below 3:1: {contrasts}")
    except Exception:
        failure = True
        raise
    finally:
        try:
            shell("cmd", "uimode", "night", "no")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if not failure:
                raise
    restore_library_top(pid)
    choose_library_layout(pid, "list", current="large")


def library_gestures(pid):
    # Add enough synthetic local list items after restart assertions to scroll
    # the toolbar right out. Never open cloud, provider, or external links.
    tap(pid, "#panel-close", "查找与大纲")
    tap(pid, "#editor-back")
    for _ in range(12):
        tap(pid, "#home-new")
        tap(pid, "#new-blank")
        tap(pid, "#prompt-done")
        tap(pid, "#editor-back", "已保存到本机")
    wait_for(pid, "#home-count", "最近导图 (13)", "#home-search")
    check_header_geometry(pid, quick=False)
    observe_folded_library(pid)
    x, y = wait_for(pid, "#home-fab", "#home-header", absent=("#home-fab-import", "#home-fab-new"))
    check_header_geometry(pid, quick=True)
    screenshot("11-frosted-scrolled-library", dark=False)
    # Drag and release. A native tap at the original dock then expands the two
    # actions. If the swipe itself generated a tap the absence check fails.
    drag_error = drag_with_snapshot(pid, x, y)
    tap(pid, "#home-fab")
    wait_for(pid, "#home-fab-import", "#home-fab-new")
    screenshot("12-floating-library-actions", dark=False)
    shell("input", "keyevent", "KEYCODE_BACK")
    wait_for(pid, "#home-fab", absent=("#home-fab-import", "#home-fab-new"))
    compact_search(pid)
    restore_library_top(pid)
    check_header_geometry(pid, quick=False)
    glass_pixels(pid)
    if drag_error:
        raise RuntimeError(drag_error)


def with_library_motion(pid):
    # RN reads transition_animation_scale for Reduce Motion, while Reanimated
    # follows Android animator preferences. Turn on both for this bounded test.
    keys = ("transition_animation_scale", "animator_duration_scale")
    for key in keys:
        shell("settings", "put", "global", key, "1")
    failed = False
    try:
        library_gestures(pid)
    except Exception:
        failed = True
        raise
    finally:
        try:
            for key in reversed(keys):
                shell("settings", "put", "global", key, "0")
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if not failed:
                raise


def exercise(reopen):
    stage = "reopen" if reopen else "first-run"
    print(f"Checking {stage}", flush=True)
    pid = ""
    failed = False
    try:
        shell("am", "force-stop", APP)
        start = shell("am", "start", "-W", "-n", f"{APP}/.MainActivity")
        if "Status: ok" not in start:
            raise RuntimeError(f"{stage}: Android did not start MainActivity")
        pid = shell(f"pidof {APP} || true")
        if not pid.isdigit():
            raise RuntimeError(f"{stage}: missing app process")
        if reopen:
            # System is still English; do not choose Chinese again after restart.
            home(pid, "07-zh-after-restart", "zh", dark=False)
            # The fresh AVD has one map. Its sync button also contains the title.
            open_after_menu(pid)
        else:
            appearance(pid)
            animated_panels(pid)
            account_page(pid)
            choose_library_layout(pid, "grid", current="list")
            tap(pid, "#home-new")
            tap(pid, "#new-ai", "AI 生成导图", "#new-blank", "#new-template-mindmap", "从模板开始")
            signed_out_ai(pid)
            tap(pid, "#home-new")
            wait_for(pid, "#new-blank", "#new-ai", "#new-template-mindmap", "从模板开始")
            screenshot("06b-new-template-picker")
            tap(pid, "#new-template-mindmap", "思维导图")
            tap(pid, "关闭", "#prompt-input", "导图名称", "思维导图")
            wait_for(pid, "#home-new", "最近导图 (0)", absent=("#new-template-mindmap",))
            tap(pid, "#home-new")
            tap(pid, "#new-blank", "空白导图")
            tap(pid, "#prompt-done", "#prompt-input", "导图名称", "未命名导图", "完成")
            tap(pid, "#editor-add-child", "#editor-back", "#editor-fit")
            tap(pid, "#prompt-input", "添加子主题")
            shell("input", "text", CHILD)
            tap(pid, "#prompt-done", CHILD)
        wait_for(pid, "#editor-outline", "#editor-back", "已保存到本机")
        screenshot(f"{stage}-editor")
        if reopen:
            inspect_export_preview(pid)
            tap(pid, "#export-wmind")
            tap(pid, "#export-share", "#export-wmind")
            cancel_system_share(pid)
            wait_for(pid, "#editor-back", "#editor-outline", "#export-open", "未命名导图", "已保存到本机",
                     absent=("#export-share", "#export-preview-back"))
        tap(pid, "#editor-outline")
        wait_for(pid, CHILD, "查找与大纲")
        screenshot(f"{stage}-outline")
        if reopen:
            with_library_motion(pid)
    except Exception as err:
        failed = True
        with (OUT / "diagnostics.txt").open("a") as stream:
            print(f"{stage}: {scrub(str(err))}", file=stream)
        try:
            screenshot(f"{stage}-failure", optional=True)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            print("Cannot capture: emulator transport unavailable.", flush=True)
        raise
    finally:
        try:
            diagnostics(pid)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            print("Cannot read app diagnostics: emulator transport unavailable.", flush=True)
            if not failed:
                raise


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or shell("getprop", "ro.kernel.qemu") != "1":
        raise RuntimeError("Run only on a fresh GitHub Actions emulator")
    OUT.mkdir(parents=True, exist_ok=True)
    shell("wm", "fixed-to-user-rotation", "enabled")
    shell("wm", "user-rotation", "lock", "0")
    viewport(wide=False)
    shell("cmd", "uimode", "night", "no")
    exercise(reopen=False)
    exercise(reopen=True)
    print("Verified English, Chinese, light/dark, narrow/wide, editing and persisted data/settings.")


if __name__ == "__main__":
    main()
