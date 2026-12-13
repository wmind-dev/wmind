"""Guard the native build inputs and package an unsigned iPhone app. No credentials."""

import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

APPLICATION_ID = "app.wmind.mobile"
# 64-bit Mach-O and fat (universal) binaries in either byte order.
MACH_HEADERS = {bytes.fromhex(x) for x in (
    "feedfacf", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca",
    "feedface", "cefaedfe",
)}


def metadata(mobile, env):
    # The existing release tool reads VERSION and checks both root and web manifests.
    release = subprocess.check_output(
        ["node", "scripts/release.mjs", "version"], cwd=mobile.parent, text=True,
    ).strip()
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", release):
        raise ValueError("Invalid repository VERSION")
    version = release[1:]
    if env["GITHUB_REF"] not in (
        "refs/heads/feat/mobile-native", "refs/heads/main", f"refs/tags/mobile-{release}"
    ):
        raise ValueError("Use a trusted branch or a mobile-vX.Y.Z tag matching VERSION")
    build = env["WMIND_BUILD_NUMBER"]
    if not re.fullmatch(r"[1-9][0-9]*", build) or int(build) > 2_100_000_000:
        raise ValueError("Invalid native build number")

    # Evaluate the dependency-free Expo config before installing any packages.
    expo = json.loads(subprocess.check_output(
        ["node", "-e", """
const config = require('./app.json').expo;
const app = require('./app.config.js')({config});
process.stdout.write(JSON.stringify(app));
"""],
        cwd=mobile, env={"PATH": os.environ["PATH"], "WMIND_BUILD_NUMBER": build},
    ))
    if expo["version"] != version:
        raise ValueError("Expo version must match repository VERSION")
    if not expo["ios"]["bundleIdentifier"] == expo["android"]["package"] == APPLICATION_ID:
        raise ValueError("Unexpected mobile application ID")
    if expo["android"]["versionCode"] != int(build) or expo["ios"]["buildNumber"] != build:
        raise ValueError("Native build numbers must match the workflow run number")
    return version, build


def unsigned_android(gradle):
    """Keep normal ARM filters for the universal build; opt into splits separately."""
    source = gradle.read_text()
    release = re.compile(
        r"(^[ \t]*release[ \t]*\{[ \t]*\n(?:[ \t]*//[^\n]*\n)*)"
        r"[ \t]*signingConfig[ \t]+signingConfigs\.debug[ \t]*\n", re.M,
    )
    patched, matches = release.subn(r"\1", source)
    if matches != 1 or len(re.findall(r"^\s*signingConfig\b", patched, re.M)) != 1:
        raise ValueError("Expo release signing template changed; inspect before building")
    if re.search(r"\b(?:abiFilters|versionCodeOverride|splits)\b", source):
        raise ValueError("Unexpected existing ABI or version overrides in Expo template")
    # RN only applies -PreactNativeArchitectures to ndk.abiFilters without splits.
    # AGP's universalApk would also package x86 libraries from dependency AARs.
    splits = """android {
    if (project.hasProperty("wmindSplitApks")) {
        splits {
            abi {
                enable true
                reset()
                include "arm64-v8a", "armeabi-v7a"
                universalApk false
            }
        }
    }
"""
    patched, android = re.subn(r"^android \{\n", splits, patched, flags=re.M)
    if android != 1 or len(re.findall(r"^ +jniLibs \{\n", patched, re.M)) != 1:
        raise ValueError("Expo native packaging template changed")
    gradle.write_text(patched)


def stage_android(source, universal, output):
    """Name outputs by their real native libraries, not Gradle's filename convention."""
    variants = {
        frozenset(["arm64-v8a"]): "arm64-v8a",
        frozenset(["armeabi-v7a"]): "armeabi-v7a",
        frozenset(["arm64-v8a", "armeabi-v7a"]): "release",
    }
    files = {}
    for apk in (*universal.glob("*.apk"), *source.glob("*.apk")):
        if apk.is_symlink() or not apk.name.endswith("-unsigned.apk"):
            raise ValueError("Expected only unsigned Gradle outputs")
        with zipfile.ZipFile(apk) as archive:
            abis = frozenset(name.split("/")[1] for name in archive.namelist()
                             if name.startswith("lib/") and name.endswith(".so"))
            print(f"{apk.name}: {sorted(abis)}")
            if abis not in variants or variants[abis] in files:
                raise ValueError(f"Unexpected or duplicate APK ABI set: {sorted(abis)}")
            if (variants[abis] == "release") != (apk.parent == universal):
                raise ValueError("Unexpected APK in the universal or split build directory")
            files[variants[abis]] = apk
    if len(files) != len(variants):
        raise ValueError("Missing ARM or universal release APK")
    output.mkdir(parents=True)
    for name, apk in files.items():
        shutil.copyfile(apk, output / f"{name}.apk")


def xcrun(*args):
    return subprocess.check_output(["xcrun", *args], text=True)


def ensure_unsigned(path):
    if "arm64" not in xcrun("lipo", "-archs", path).split():
        raise ValueError(f"Missing device arm64 slice: {path}")
    if "LC_CODE_SIGNATURE" in xcrun("otool", "-l", path):
        # Some prebuilt frameworks contain a signature even when Xcode signing is off.
        subprocess.run(["/usr/bin/codesign", "--remove-signature", path], check=True)
        if "LC_CODE_SIGNATURE" in xcrun("otool", "-l", path):
            raise ValueError(f"Signature still present: {path}")


def prepare_app(app, version, build):
    expected = {
        "CFBundleIdentifier": APPLICATION_ID,
        "CFBundleExecutable": "Wmind",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": build,
        "DTPlatformName": "iphoneos",
        "CFBundleSupportedPlatforms": ["iPhoneOS"],
    }
    info = plistlib.loads((app / "Info.plist").read_bytes())
    for key, value in expected.items():
        if info.get(key) != value:
            raise ValueError(f"Unexpected {key} in iOS app")
    executable = app / "Wmind"
    bundle = app / "main.jsbundle"
    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise ValueError("Missing iOS executable or execute permission")
    if not bundle.is_file() or not bundle.stat().st_size:
        raise ValueError("Missing bundled JavaScript")
    device_platform = xcrun("vtool", "-show-build", executable)
    if not re.search(r"^\s*platform\s+IOS\s*$", device_platform, re.M):
        raise ValueError("Main executable is not built for an iOS device")
    for path in list(app.rglob("*")):
        if path.suffix == ".mobileprovision":
            raise ValueError("Unexpected embedded provisioning profile")
        if path.is_file():
            with path.open("rb") as stream:
                header = stream.read(4)
            if header in MACH_HEADERS:
                ensure_unsigned(path)
            elif path == executable:
                raise ValueError("Missing Mach-O header")
    for path in list(app.rglob("_CodeSignature")):
        shutil.rmtree(path)


def create_ipa(source, output, version, build):
    if source.name != "Wmind.app" or not source.is_dir():
        raise ValueError("Expected the Wmind.app device build")
    if source.is_symlink() or any(p.is_symlink() for p in source.rglob("*")):
        raise ValueError("Unexpected symlink in device app")
    output.mkdir(parents=True, exist_ok=True)
    ipa = output / f"Wmind-{version}-ios-unsigned.ipa"
    with tempfile.TemporaryDirectory() as tmp:
        app = Path(tmp) / "Payload" / "Wmind.app"
        shutil.copytree(source, app)
        prepare_app(app, version, build)
        with zipfile.ZipFile(ipa, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(app.rglob("*")):
                if path.is_file():
                    archive.write(path, path.relative_to(tmp))
    with zipfile.ZipFile(ipa) as archive:
        mode = archive.getinfo("Payload/Wmind.app/Wmind").external_attr >> 16
        if archive.testzip() or not mode & 0o111:
            raise ValueError("Invalid IPA or non-executable payload")
        for name in archive.namelist():
            if not name.startswith("Payload/Wmind.app/") or "_CodeSignature" in Path(name).parts:
                raise ValueError(f"Unexpected IPA member: {name}")
    digest = hashlib.sha256()
    with ipa.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    (output / "SHA256SUMS").write_text(f"{digest.hexdigest()}  {ipa.name}\n")
    return ipa


if __name__ == "__main__":
    mobile = Path("mobile")
    version, build = metadata(mobile, os.environ)
    if sys.argv[1:] == ["metadata"]:
        print(f"version={version}")
    elif sys.argv[1:] == ["unsigned-android"]:
        unsigned_android(mobile / "android/app/build.gradle")
    elif sys.argv[1:] == ["stage-android"]:
        stage_android(mobile / "android/app/build/outputs/apk/release",
                      Path(os.environ["RUNNER_TEMP"]) / "wmind-universal", Path("dist/unsigned"))
    elif len(sys.argv) == 3 and sys.argv[1] == "ios":
        print(create_ipa(Path(sys.argv[2]), Path("dist/ios"), version, build))
    else:
        sys.exit("Usage: packages.py metadata | unsigned-android | stage-android | ios path/to/Wmind.app")
