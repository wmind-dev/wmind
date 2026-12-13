"""Black-box smoke test for a fresh, offline CI AVD. No physical device targets."""

import os
from pathlib import Path
import re
import subprocess
import time
from xml.etree import ElementTree

APP = "app.wmind.mobile"
OUT = Path("dist/android-smoke")
ERRORS = (
    "无法显示内容", "文件库暂时无法打开", "导图暂时无法显示", "模板预览不可用",
    "操作未完成", "未保存", "点此重试", "保存失败",
)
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
        if text and bounds and node.get("enabled") != "false":
            left, top, right, bottom = map(int, bounds.groups())
            if right > left and bottom > top:
                nodes.append((text, ((left + right) // 2, (top + bottom) // 2)))
    return nodes


def scrub(log):
    log = re.sub(r"(?i)(?:https?|file|content)://\S+|[\w.-]+@[\w.-]+\.\w+", "[redacted]", log)
    log = re.sub(r"(?i)(?:bearer\s+|(?:token|password|secret)\s*[:=]\s*)\S+|[\w-]{32,}", "[redacted]", log)
    return "\n".join(line[:400] for line in log.splitlines()[-120:])


def screenshot(name):
    # Only this synthetic app, never the launcher, settings or another window.
    if not any(APP + "/" in line and "mCurrentFocus=" in line
               for line in shell("dumpsys", "window", "windows").splitlines()):
        return
    data = subprocess.check_output([*ADB, "exec-out", "screencap", "-p"], timeout=12)
    if data.startswith(b"\x89PNG"):
        (OUT / f"{name}.png").write_bytes(data)


def wait_for(pid, *expected):
    deadline = time.monotonic() + 40
    while time.monotonic() < deadline:
        if shell(f"pidof {APP} || true") != pid:
            raise RuntimeError("App process disappeared or restarted")
        # Ignore transient dumps during launch/modal transitions, not error labels.
        try:
            xml = shell("uiautomator dump /sdcard/wmind-smoke.xml >/dev/null && cat /sdcard/wmind-smoke.xml")
            nodes = labels(xml)
        except (ElementTree.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            time.sleep(0.5)
            continue
        if all(any(word in text for text, _ in nodes) for word in expected):
            return next(center for text, center in nodes if expected[0] in text)
        time.sleep(0.5)
    raise RuntimeError("Timed out waiting for: " + ", ".join(expected))


def tap(pid, *expected):
    x, y = wait_for(pid, *expected)
    shell("input", "tap", str(x), str(y))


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


def exercise(reopen):
    stage = "reopen" if reopen else "first-run"
    print(f"Checking {stage}", flush=True)
    pid = ""
    try:
        shell("am", "force-stop", APP)
        start = shell("am", "start", "-W", "-n", f"{APP}/.MainActivity")
        if "Status: ok" not in start:
            raise RuntimeError(f"{stage}: Android did not start MainActivity")
        pid = shell(f"pidof {APP} || true")
        if not pid.isdigit():
            raise RuntimeError(f"{stage}: missing app process")
        wait_for(pid, "新建导图", "导入文件", "从模板开始")
        screenshot(stage)
        if reopen:
            tap(pid, "未命名导图")
        else:
            tap(pid, "新建导图")
            tap(pid, "完成", "导图名称", "未命名导图")
            tap(pid, "子主题", "返回文件库", "适应画布")
            wait_for(pid, "添加子主题")
            shell("input", "text", CHILD)
            tap(pid, "完成", CHILD)
        wait_for(pid, "查找与大纲", "返回文件库", "已保存到本机")
        screenshot(f"{stage}-editor")
        tap(pid, "查找与大纲")
        wait_for(pid, CHILD, "查找与大纲")
        screenshot(f"{stage}-outline")
    except Exception:
        screenshot(f"{stage}-failure")
        raise
    finally:
        diagnostics(pid)


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true" or shell("getprop", "ro.kernel.qemu") != "1":
        raise RuntimeError("Run only on a fresh GitHub Actions emulator")
    OUT.mkdir(parents=True, exist_ok=True)
    exercise(reopen=False)
    exercise(reopen=True)
    print("Verified first launch, editing and persistence after process restart.")


if __name__ == "__main__":
    main()
