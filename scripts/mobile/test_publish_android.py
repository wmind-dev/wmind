"""Offline tests of Android publishing and its fail-closed gates."""
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import publish_android as pub

VERSION = "1.4.1"
TAG = "mobile-v" + VERSION
COMMIT = "a" * 40
BUILD = "10002"
TOOLS = Path("/unused")


class PayloadTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for flavor, abis in pub.FLAVORS.items():
            with zipfile.ZipFile(self.root / f"Wmind-{VERSION}-android-{flavor}.apk", "w") as apk:
                apk.writestr("assets/index.android.bundle", "bundled")
                for abi in abis:
                    apk.writestr(f"lib/{abi}/libtest.so", "native")
        self.sums()

    def sums(self):
        (self.root / "SHA256SUMS").write_text("".join(
            f"{pub.digest(p)}  {p.name}\n" for p in sorted(self.root.glob("*.apk"))
        ))

    def fake_sdk(self, command, text):
        tool, *_, file = command
        if tool.endswith("apksigner"):
            return "Number of signers: 1\nV3.0 Signer: certificate SHA-256 digest: " + pub.CERT_SHA256
        elif tool.endswith("aapt"):
            flavor = next(k for k in pub.FLAVORS if file.endswith(k + ".apk"))
            return (f"package: name='app.wmind.mobile' versionCode='{BUILD}' versionName='{VERSION}'"
                    " platformBuildVersionName='17'\nnative-code: "
                    + " ".join(f"'{abi}'" for abi in sorted(pub.FLAVORS[flavor])))
        return ""

    def verify(self, version=VERSION, build=BUILD):
        return pub.verify_payload(self.root, version, build, TOOLS)

    @patch("publish_android.subprocess.check_output")
    def test_complete_payload(self, output):
        output.side_effect = self.fake_sdk
        expected = self.verify()
        self.assertEqual(len(expected), 4)
        self.assertEqual(output.call_count, 9)
        for name, asset in expected.items():
            self.assertEqual(asset["digest"], "sha256:" + pub.digest(self.root / name))

    @patch("publish_android.subprocess.check_output")
    def test_invalid_payloads(self, output):
        output.side_effect = self.fake_sdk
        manifest = self.root / "SHA256SUMS"
        original = manifest.read_text()
        for value in (original + original, original.splitlines()[0] + "\n",
                      original.replace("Wmind", "../Wmind"), original.replace(original[:64], "0" * 64)):
            manifest.write_text(value)
            with self.assertRaises(ValueError):
                self.verify()
        manifest.write_text(original)
        extra = self.root / "stray.txt"
        extra.write_text("unexpected")
        with self.assertRaises(ValueError):
            self.verify()
        extra.unlink()
        apk = self.root / f"Wmind-{VERSION}-android-release.apk"
        with zipfile.ZipFile(apk, "a") as z:
            z.writestr("lib/x86/libtest.so", "wrong ABI")
        self.sums()
        with self.assertRaises(ValueError):
            self.verify()
        with self.assertRaises(ValueError):
            self.verify(build="43")
        apk.unlink()
        with self.assertRaises(ValueError):
            self.verify()

    @patch("publish_android.subprocess.check_output")
    def test_signature_and_metadata_fail_closed(self, output):
        for old, new in (("Number of signers: 1", "Number of signers: 2"),
                         (pub.CERT_SHA256, "0" * 64),
                         (pub.CERT_SHA256, pub.CERT_SHA256 + "\nCN=Android Debug"),
                         ("versionCode='10002'", "versionCode='43'"),
                         ("versionName='1.4.1'", "versionName='1.4.0'"),
                         ("app.wmind.mobile", "app.other"),
                         ("platformBuildVersionName='17'", "platformBuildVersionName='17'\napplication-debuggable"),
                         ("'arm64-v8a'", "'x86'")):
            output.side_effect = lambda *a, **kw: self.fake_sdk(*a, **kw).replace(old, new)
            with self.subTest(old=old), self.assertRaises(ValueError):
                self.verify()


class FakeGitHub:
    def __init__(self):
        self.rows = []
        self.operations = []
        self.sha = COMMIT
        self.fail_upload = False

    def get(self, path):
        if path.startswith("/git/ref/tags/"):
            return {"object": {"type": "tag", "sha": "b" * 40}}
        if path == "/git/tags/" + "b" * 40:
            return {"object": {"type": "commit", "sha": self.sha}}
        raise AssertionError(path)

    def releases(self):
        yield from copy.deepcopy(self.rows)

    def write(self, path, method, data):
        self.operations.append((path, method, data))
        if method == "POST":
            self.rows.append(dict(data, id=123, assets=[], html_url="https://github.com/wmind-dev/wmind/releases/tag/" + TAG))
        else:
            self.rows[0].update(data)
        return copy.deepcopy(self.rows[0])

    def upload(self, release_id, path):
        self.operations.append(("upload", release_id, path.name))
        if self.fail_upload:
            raise RuntimeError("network failure")
        self.rows[0]["assets"].append({"name": path.name, "state": "uploaded",
                                      "size": path.stat().st_size, "digest": "sha256:" + pub.digest(path)})


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.expected = {}
        for name in ["SHA256SUMS"] + [f"Wmind-{VERSION}-android-{a}.apk" for a in pub.FLAVORS]:
            p = self.root / name
            p.write_text(name)
            self.expected[name] = {"size": p.stat().st_size, "digest": "sha256:" + pub.digest(p)}
        self.api = FakeGitHub()

    def publish(self, tag=TAG):
        return pub.publish(self.api, self.root, self.expected, VERSION, tag, COMMIT)

    def test_draft_upload_verify_publish_and_idempotence(self):
        release = self.publish()
        self.assertFalse(release["draft"])
        self.assertFalse(release["prerelease"])
        self.assertEqual(release["make_latest"], "false")
        self.assertEqual(len(release["assets"]), 4)
        self.assertEqual([o[0] for o in self.api.operations],
                         ["/releases"] + ["upload"] * 4 + ["/releases/123"])
        self.api.operations.clear()
        self.publish()
        self.assertEqual(self.api.operations, [])

    def test_partial_managed_draft_may_resume(self):
        self.api.fail_upload = True
        with self.assertRaises(RuntimeError):
            self.publish()
        self.assertTrue(self.api.rows[0]["draft"])
        self.api.fail_upload = False
        self.api.upload(123, self.root / "SHA256SUMS")
        self.api.operations.clear()
        self.publish()
        self.assertEqual(len([o for o in self.api.operations if o[0] == "upload"]), 3)

    def test_tag_mismatch_and_wrong_commit_never_write(self):
        for tag, sha in (("mobile-v1.4.2", COMMIT), (TAG, "c" * 40)):
            self.api.sha = sha
            with self.assertRaises(ValueError):
                self.publish(tag)
        self.assertFalse(self.api.operations)

    def test_existing_conflicts_not_changed(self):
        self.publish()
        original = copy.deepcopy(self.api.rows[0])
        for mutate in (
            lambda r: r["assets"].pop(),
            lambda r: r["assets"][0].update(digest="sha256:wrong"),
            lambda r: r["assets"][0].update(state="starter"),
            lambda r: r["assets"][0].update(size=0),
            lambda r: r["assets"].append(dict(r["assets"][0], name="unrelated")),
            lambda r: r.update(draft=True, body="unmanaged"),
            lambda r: r.update(prerelease=True),
        ):
            self.api.rows[0] = copy.deepcopy(original)
            mutate(self.api.rows[0])
            self.api.operations.clear()
            with self.assertRaises(ValueError):
                self.publish()
            self.assertFalse(self.api.operations)

    def test_incomplete_upload_stays_draft(self):
        original_upload = self.api.upload
        self.api.upload = lambda release_id, path: None if path.name == "SHA256SUMS" else original_upload(release_id, path)
        with self.assertRaises(ValueError):
            self.publish()
        self.assertTrue(self.api.rows[0]["draft"])
        self.assertFalse(any(o[1] == "PATCH" for o in self.api.operations))


class WorkflowTests(unittest.TestCase):
    def test_release_gate_and_isolation(self):
        workflow = Path(".github/workflows/mobile-build.yml").read_text()
        publish = workflow.split("\n  publish:\n")[1]
        signing = workflow.split("\n  sign:\n")[1].split("\n  ios:\n")[0]
        for guard in ("github.repository == 'wmind-dev/wmind'", "github.actor == 'wmind-dev'",
                      "github.triggering_actor == 'wmind-dev'", "github.event_name == 'push'",
                      "github.event.created == true", "github.event.deleted != true",
                      "github.ref == format('refs/tags/mobile-v{0}', needs.check.outputs.version)",
                      "needs.sign.result == 'success'", "needs: [check, sign]",
                      "artifact-ids: ${{ needs.sign.outputs.signed }}", "digest-mismatch: error",
                      "persist-credentials: false"):
            self.assertIn(guard, publish)
        self.assertEqual(workflow.count("contents: write"), 1)
        self.assertIn("contents: write", publish)
        self.assertIn("permissions: {}", signing)
        self.assertIn("signed: ${{ steps.signed.outputs.artifact-id }}", signing)
        self.assertNotIn("secrets.", publish)
        self.assertNotIn("npm", publish)
        self.assertNotIn("Gradle", publish)


if __name__ == "__main__":
    unittest.main()
