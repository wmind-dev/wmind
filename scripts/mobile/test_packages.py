"""Run from repository root with python3 scripts/mobile/test_packages.py."""

import base64
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile
import textwrap
import unittest
from unittest.mock import patch
import zipfile

import packages


class PackageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def version_fixture(self):
        mobile = self.root / "mobile"
        mobile.mkdir()
        (self.root / "web").mkdir()
        (self.root / "scripts").mkdir()
        (self.root / "scripts/release.mjs").write_bytes(Path("scripts/release.mjs").read_bytes())
        (self.root / "VERSION").write_text("2.9.9\n")
        for file in ("package.json", "web/package.json"):
            (self.root / file).write_text('{"version":"2.9.9"}')
        (mobile / "package.json").write_text('{"private":true}')
        (mobile / "app.json").write_text(json.dumps({"expo": {
            "ios": {"bundleIdentifier": "app.wmind.mobile"},
            "android": {"package": "app.wmind.mobile"},
        }}))
        (mobile / "app.config.js").write_text("""
module.exports = ({config}) => ({
  version: require("node:fs").readFileSync("../VERSION", "utf8").trim(),
  android: {...config.android, versionCode: Number(process.env.WMIND_BUILD_NUMBER)},
  ios: {...config.ios, buildNumber: process.env.WMIND_BUILD_NUMBER},
});
""")
        return mobile, dict(GITHUB_REF="refs/tags/mobile-v2.9.9", WMIND_BUILD_NUMBER="15")

    def test_ci_preflight_passes_calculated_build_to_metadata_in_a_fresh_runner(self):
        _, env = self.version_fixture()
        env.pop("WMIND_BUILD_NUMBER")
        tools = self.root / "scripts/mobile"
        tools.mkdir()
        (tools / "packages.py").write_bytes(Path(packages.__file__).read_bytes())
        # The real suite is this parent process; keep the job's nested invocation inert.
        (tools / "test_packages.py").touch()
        workflow = Path(".github/workflows/mobile-build.yml").read_text()
        step = workflow.split("- name: Validate version and packaging contracts\n", 1)[1]
        step = step.split("\n      - name:", 1)[0]
        script = textwrap.dedent(step.split("\n        run: |\n", 1)[1])
        output = self.root / "github-output"
        result = subprocess.run(
            ["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script],
            cwd=self.root, capture_output=True, text=True,
            env=dict(env, PATH=os.environ["PATH"], GITHUB_OUTPUT=str(output),
                     WMIND_RUN_NUMBER="1", WMIND_BUILD_NUMBER_BASE="10000"),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(output.read_text().splitlines(), ["build_number=10001", "version=2.9.9"])

    def test_mobile_follows_root_version_without_a_separate_bump(self):
        mobile, env = self.version_fixture()
        self.assertEqual(packages.metadata(mobile, env), ("2.9.9", "15"))
        subprocess.check_output(["node", "scripts/release.mjs", "bump"], cwd=self.root)
        with self.assertRaises(ValueError):
            packages.metadata(mobile, env)  # stale tag
        env.update(GITHUB_REF="refs/tags/mobile-v3.0.0", WMIND_BUILD_NUMBER="16")
        self.assertEqual(packages.metadata(mobile, env), ("3.0.0", "16"))
        self.assertNotIn("version", json.loads((mobile / "package.json").read_text()))
        self.assertNotIn("version", json.loads((mobile / "app.json").read_text())["expo"])

    def test_reject_wrong_refs_config_and_build_numbers(self):
        mobile, env = self.version_fixture()
        for ref in ("refs/tags/mobile-v2.9.8", "refs/tags/v2.9.9", "refs/pull/2/merge"):
            with self.assertRaises(ValueError):
                packages.metadata(mobile, dict(env, GITHUB_REF=ref))
        for build in ("0", "2100000001", "5beta"):
            with self.assertRaises(ValueError):
                packages.metadata(mobile, dict(env, WMIND_BUILD_NUMBER=build))
        config = mobile / "app.config.js"
        source = config.read_text()
        for before, after in (
            ("version:", "version: '2.9.8', ignored:"),
            ("versionCode:", "versionCode: 1, ignored:"),
            ("buildNumber:", "buildNumber: '9', ignored:"),
            ("...config.android,", "package: 'other.app',"),
        ):
            config.write_text(source.replace(before, after))
            with self.assertRaises(ValueError):
                packages.metadata(mobile, env)

    def test_expo_splits_keep_identical_versions_and_remove_only_release_signing(self):
        debug = "debug {\n    signingConfig signingConfigs.debug\n}\n"
        release = "release {\n    // Caution!\n    signingConfig signingConfigs.debug\n}\n"
        source = ("android {\n    defaultConfig { versionCode 15 }\n    buildTypes {\n"
                  + debug + release + "    }\n    packagingOptions {\n        jniLibs {\n"
                  "            useLegacyPackaging false\n        }\n    }\n}\n")
        gradle = self.root / "build.gradle"
        gradle.write_text(source)
        packages.unsigned_android(gradle)
        actual = gradle.read_text()
        self.assertIn(debug, actual)
        self.assertEqual(actual.count("signingConfig signingConfigs.debug"), 1)
        self.assertIn('include "arm64-v8a", "armeabi-v7a"', actual)
        self.assertIn('if (project.hasProperty("wmindSplitApks"))', actual)
        self.assertIn("universalApk false", actual)
        self.assertNotIn("universalApk true", actual)
        self.assertIn("versionCode 15", actual)
        self.assertNotIn("versionCodeOverride", actual)
        for drift in (source.replace(release, ""), source + release, source.replace(".debug", ".other"),
                      source + "splits {}", source + "abiFilters", source.replace("jniLibs", "unknown")):
            gradle.write_text(drift)
            with self.assertRaises(ValueError):
                packages.unsigned_android(gradle)
            self.assertEqual(gradle.read_text(), drift)

    def test_keep_ordinary_arm_apk_outside_split_build(self):
        workflow = Path(".github/workflows/mobile-build.yml").read_text()
        step = workflow.split("- name: Remove Expo debug signing")[1].split("- name:")[0]
        script = "cd mobile/android\n" + textwrap.dedent(step.split("cd mobile/android\n")[1])
        project = self.root / "mobile/android"
        project.mkdir(parents=True)
        wrapper = project / "gradlew"
        wrapper.write_text("""#!/bin/bash
set -eu
[[ "$*" == *"-PreactNativeArchitectures=arm64-v8a,armeabi-v7a"* ]] || exit 1
out=app/build/outputs/apk/release
mkdir -p "$out"
if [[ "$*" == *"-PwmindSplitApks=true"* ]]; then
  [[ -s "$RUNNER_TEMP/wmind-universal/app-release-unsigned.apk" ]] || exit 1
  [[ ! -e "$out/app-release-unsigned.apk" ]] || exit 1
  for abi in arm64-v8a armeabi-v7a; do echo "$abi" > "$out/$abi-unsigned.apk"; done
else
  echo both > "$out/app-release-unsigned.apk"
fi
""")
        wrapper.chmod(0o755)
        helper = self.root / "scripts/mobile/build_smoke_apk.sh"
        helper.parent.mkdir(parents=True)
        helper.write_bytes(Path("scripts/mobile/build_smoke_apk.sh").read_bytes())
        subprocess.run(["bash", "-e", "-c", script], cwd=self.root, check=True,
                       env={"JAVA_HOME_17_X64": "/usr", "RUNNER_TEMP": str(self.root), "PATH": "/usr/bin:/bin"})
        self.assertEqual((self.root / "wmind-universal/app-release-unsigned.apk").read_text(), "both\n")
        self.assertEqual(len(list((project / "app/build/outputs/apk/release").glob("*.apk"))), 2)

    def test_stage_uses_native_libraries_not_filenames(self):
        source = self.root / "release"
        source.mkdir()
        universal = self.root / "universal"
        universal.mkdir()
        output = self.root / "staged"

        def build(name, *abis):
            directory = universal if name == "c" else source
            with zipfile.ZipFile(directory / f"{name}-unsigned.apk", "w") as apk:
                for abi in abis:
                    apk.writestr(f"lib/{abi}/libhermesvm.so", b"test")

        build("a", "arm64-v8a")
        build("b", "armeabi-v7a")
        for third in ((), ("arm64-v8a",), ("arm64-v8a", "armeabi-v7a", "x86_64"),
                      ("arm64-v8a", "armeabi-v7a", "x86", "x86_64")):
            build("c", *third)
            with self.assertRaises(ValueError):
                packages.stage_android(source, universal, output)
            self.assertFalse(output.exists())
        build("c", "arm64-v8a", "armeabi-v7a")
        with self.assertRaises(ValueError):
            packages.stage_android(universal, source, output)
        packages.stage_android(source, universal, output)
        for before, after in (("a", "arm64-v8a"), ("b", "armeabi-v7a"), ("c", "release")):
            directory = universal if before == "c" else source
            self.assertEqual((directory / f"{before}-unsigned.apk").read_bytes(),
                             (output / f"{after}.apk").read_bytes())

    def device_app(self):
        app = self.root / "Wmind.app"
        app.mkdir()
        (app / "Info.plist").write_bytes(plistlib.dumps(dict(
            CFBundleIdentifier="app.wmind.mobile", CFBundleExecutable="Wmind",
            CFBundleShortVersionString="2.9.9", CFBundleVersion="15",
            DTPlatformName="iphoneos", CFBundleSupportedPlatforms=["iPhoneOS"],
        )))
        (app / "Wmind").write_bytes(bytes.fromhex("cffaedfe"))
        (app / "Wmind").chmod(0o755)
        (app / "main.jsbundle").write_bytes(b"bundled")
        return app

    @patch("packages.subprocess.run")
    @patch("packages.xcrun")
    def test_ipa_layout_checksum_and_nested_signature(self, xcrun, run):
        app = self.device_app()
        fw = app / "Frameworks" / "Lib.framework"
        (fw / "_CodeSignature").mkdir(parents=True)
        (fw / "_CodeSignature" / "CodeResources").write_text("old")
        (fw / "Lib").write_bytes(bytes.fromhex("cffaedfe"))

        def apple_tool(tool, flag, path):
            if tool == "otool" and path.name == "Lib" and not run.called:
                return "cmd LC_CODE_SIGNATURE"
            return {"vtool": "  platform IOS\n", "lipo": "arm64", "otool": ""}[tool]

        xcrun.side_effect = apple_tool
        ipa = packages.create_ipa(app, self.root / "out", "2.9.9", "15")
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][1], "--remove-signature")
        self.assertTrue((fw / "_CodeSignature" / "CodeResources").is_file())
        with zipfile.ZipFile(ipa) as archive:
            self.assertEqual(set(archive.namelist()), {"Payload/Wmind.app/" + path for path in (
                "Wmind", "Info.plist", "main.jsbundle", "Frameworks/Lib.framework/Lib")})
            self.assertTrue(archive.getinfo("Payload/Wmind.app/Wmind").external_attr >> 16 & 0o111)
        digest = hashlib.sha256(ipa.read_bytes()).hexdigest()
        self.assertEqual((ipa.parent / "SHA256SUMS").read_text(), f"{digest}  {ipa.name}\n")

    @patch("packages.subprocess.run")
    @patch("packages.xcrun")
    def test_reject_invalid_ipa(self, xcrun, run):
        app = self.device_app()

        def reject():
            with self.assertRaises(ValueError):
                packages.create_ipa(app, self.root / "out", "2.9.9", "15")

        for responses in (["platform IOSSIMULATOR"], ["platform IOS", "x86_64"],
                          ["platform IOS", "arm64", "LC_CODE_SIGNATURE", "LC_CODE_SIGNATURE"]):
            xcrun.side_effect = responses
            reject()
        with self.assertRaises(ValueError):
            packages.create_ipa(app, self.root / "out", "2.9.9", "14")
        (app / "asset").symlink_to(app / "Wmind")
        reject()
        (app / "asset").unlink()
        (app / "Wmind").chmod(0o644)
        reject()
        (app / "Wmind").chmod(0o755)
        xcrun.side_effect = ["platform IOS", "arm64", ""]
        (app / "embedded.mobileprovision").write_bytes(b"profile")
        reject()
        (app / "main.jsbundle").unlink()
        reject()


class SigningTests(unittest.TestCase):
    workflow = Path(".github/workflows/mobile-build.yml").read_text()
    signing_job = workflow.split("\n  sign:\n")[1].split("\n  ios:\n")[0]
    validate, sign, verify = [textwrap.dedent(step) for step in re.findall(
        r"^        run: \|\n((?:          .*\n)+)", signing_job, re.M
    )]

    def test_macos_requires_explicit_manual_opt_in(self):
        trigger, jobs = self.workflow.split("\njobs:\n")
        self.assertIn("build_ios:", trigger)
        self.assertIn("type: boolean", trigger)
        self.assertIn("default: false", trigger)
        self.assertEqual(jobs.count("runs-on: macos-"), 1)
        ios = jobs.split("\n  ios:\n")[1]
        self.assertIn("runs-on: macos-", ios)
        self.assertIn("if: github.event_name == 'workflow_dispatch' && inputs.build_ios == true", ios)
        self.assertIn("-sdk iphoneos", ios)
        self.assertIn("CODE_SIGNING_ALLOWED=NO", ios)

    def test_secrets_never_passed_to_build_or_checkout(self):
        self.assertNotIn("pull_request", self.workflow)
        self.assertNotIn("checkout@", self.signing_job)
        self.assertNotIn("build_smoke_apk.sh", self.signing_job)
        android = self.workflow.split("\n  android:\n")[1].split("\n  sign:\n")[0]
        self.assertIn("bash ../../scripts/mobile/build_smoke_apk.sh", android)
        self.assertNotIn("secrets.", android)
        self.assertIn("github.actor == 'wmind-dev'", self.workflow)
        self.assertIn("github.triggering_actor == 'wmind-dev'", self.workflow)
        self.assertEqual(self.workflow.count("secrets."), 4)
        step = self.signing_job.split("- name: Sign with")[1].split("- name: Verify")[0]
        self.assertEqual(step.count("secrets.WMIND_ANDROID_"), 4)
        self.assertRegex(self.signing_job, r"CERT_SHA256: [a-f0-9]{64}\n")

    def test_signing_contract_with_fake_tools_and_no_real_keystore(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tools = root / "build-tools" / "37.0.0"
            tools.mkdir(parents=True)
            for name, script in [
                ("aapt", """
echo "$BADGING"
case "$3" in
  *arm64-v8a.apk) echo "native-code: 'arm64-v8a'" ;;
  *armeabi-v7a.apk) echo "native-code: '$ABI32'" ;;
  *release.apk) echo "native-code: 'arm64-v8a' 'armeabi-v7a'$EXTRA_ABI" ;;
esac
if [[ $3 == *signed-release.apk && $CHANGED == yes ]]; then echo tampered; fi
"""),
                ("keytool", "printf fixture-cert"),
                ("zipalign", 'exit "$ALIGN_STATUS"'),
                ("apksigner", """
if [[ $1 = sign ]]; then
  [[ -s $3 && $SIGN_OK = yes ]] || exit 1
  printf signed > "${@: -2:1}"
elif [[ $2 = --verbose ]]; then
  if [[ $4 == *signed-release.apk && $WRONG_CERT == yes ]]; then DIGEST=invalid; fi
  echo "Number of signers: $COUNT"
  echo "$LABEL certificate DN: CN=$SIGNER"
  echo "$LABEL certificate SHA-256 digest: $DIGEST"
  echo "$LABEL public key SHA-256 digest: $CERT_SHA256"
  echo "$EXTRA"
  exit "$VERIFY_STATUS"
else
  [[ $PRESIGNED = yes ]]
fi"""),
            ]:
                target = tools / name
                target.write_text("#!/bin/bash\n" + script + "\n")
                target.chmod(0o755)
            (root / "input").mkdir()
            flavors = ("arm64-v8a", "armeabi-v7a", "release")
            for flavor in flavors:
                with zipfile.ZipFile(root / "input" / f"{flavor}.apk", "w") as apk:
                    apk.writestr("assets/index.android.bundle", b"bundled")
            env = dict(
                PATH=f"{tools}:/usr/bin:/bin", ANDROID_HOME=tmp, RUNNER_TEMP=tmp,
                VERSION="2.9.9", WMIND_BUILD_NUMBER="15", SIGNER="Wmind", SIGN_OK="yes",
                ABI32="armeabi-v7a",
                BADGING="package: name='app.wmind.mobile' versionCode='15' versionName='2.9.9'",
                CERT_SHA256=hashlib.sha256(b"fixture-cert").hexdigest(),
            )
            env.update(DIGEST=env["CERT_SHA256"], LABEL="V3.0 Signer:", COUNT="1",
                       ALIGN_STATUS="0", VERIFY_STATUS="0", EXTRA="")
            dummy = dict(KEYSTORE_BASE64=base64.b64encode(b"fixture").decode(),
                         KEY_ALIAS="wmind-release", STORE_PASSWORD="dummy", KEY_PASSWORD="dummy")

            def succeeds(script, **overrides):
                result = subprocess.run(
                    ["bash", "-c", script], env={**env, **overrides},
                    cwd=root, capture_output=True, text=True,
                )
                self.assertFalse(list(root.glob("wmind-*")), "keystore was not cleaned up")
                return result.returncode == 0

            self.assertFalse(succeeds(self.validate, PRESIGNED="yes"))
            self.assertFalse(succeeds(self.validate, VERSION="2.9.8"))
            self.assertFalse(succeeds(self.validate, WMIND_BUILD_NUMBER="16"))
            self.assertFalse(succeeds(self.validate, BADGING=env["BADGING"] + "\napplication-debuggable"))
            self.assertFalse(succeeds(self.validate, ABI32="arm64-v8a"))
            self.assertFalse(succeeds(self.validate, EXTRA_ABI=" 'x86_64'"))
            self.assertTrue(succeeds(self.validate))
            for name in dummy:
                self.assertFalse(succeeds(self.sign, **{**dummy, name: ""}))
            self.assertFalse(succeeds(self.sign, **dummy, CERT_SHA256="wrong"))
            self.assertFalse(succeeds(self.sign, **dummy, SIGN_OK="no"))
            self.assertTrue(succeeds(self.sign, **dummy))
            for bad in (
                dict(SIGNER="Android Debug"), dict(COUNT="2"), dict(LABEL="Signer #2"),
                dict(ALIGN_STATUS="1"), dict(VERIFY_STATUS="1"),
                dict(WRONG_CERT="yes"), dict(CHANGED="yes"),
                dict(DIGEST="0" * 64), dict(DIGEST=env["DIGEST"] + "abc"),
                dict(EXTRA="Number of signers: 1"),
                dict(EXTRA="Signer #2 certificate SHA-256 digest: " + env["DIGEST"]),
            ):
                with self.subTest(bad=bad):
                    self.assertFalse(succeeds(self.verify, **bad))
            # SDK 37.0.0 emits "V3.0 Signer:"; older tools emit "Signer #1".
            self.assertTrue(succeeds(self.verify))
            self.assertTrue(succeeds(self.sign, **dummy))
            self.assertTrue(succeeds(self.verify, LABEL="Signer #1"))
            files = {p.name for p in (root / "dist/android").iterdir()}
            names = {f"Wmind-2.9.9-android-{flavor}.apk" for flavor in flavors}
            self.assertEqual(files, names | {"SHA256SUMS"})
            sums = (root / "dist/android/SHA256SUMS").read_text().splitlines()
            self.assertEqual(len(sums), 3)
            self.assertEqual({row.split()[1] for row in sums}, names)
            subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=root / "dist/android", check=True)


if __name__ == "__main__":
    unittest.main()
