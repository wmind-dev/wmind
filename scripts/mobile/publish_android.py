"""Validate and publish the three signed Android variants on an existing tag.

Run only for a trusted release commit, after the signing artifact has been verified.
Never create/move tags, overwrite assets, or make a mobile release Latest.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.parse
import urllib.request
import zipfile

REPOSITORY = "wmind-dev/wmind"
CERT_SHA256 = "e72412c2630a4c1482e527e0c510085f27f9acdf7d3db538a9613e7ac8ae9dfa"
FLAVORS = {
    "arm64-v8a": {"arm64-v8a"},
    "armeabi-v7a": {"armeabi-v7a"},
    "release": {"arm64-v8a", "armeabi-v7a"},
}
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_apk(path, abis, version, build, tools):
    def sdk(name, *args):
        return subprocess.check_output([str(tools / name), *args, str(path)], text=True)

    sdk("zipalign", "-c", "-P", "16", "4")
    report = sdk("apksigner", "verify", "--verbose", "--print-certs")
    signers = re.findall(r"^Number of signers:.*$", report, re.I | re.M)
    certificates = re.findall(r"^.*certificate SHA-256 digest:.*$", report, re.I | re.M)
    require(signers == ["Number of signers: 1"] and len(certificates) == 1
            and re.fullmatch(r"(?:V3\.0 Signer:|Signer #1) certificate SHA-256 digest: " + CERT_SHA256,
                             certificates[0], re.I), f"Unexpected signer: {path.name}")
    require(not re.search(r"CN\s*=\s*Android\s+Debug", report, re.I), "Debug signer")
    badging = sdk("aapt", "dump", "badging")
    package = f"package: name='app.wmind.mobile' versionCode='{build}' versionName='{version}'"
    require(badging.splitlines()[0].startswith(package + " ")
            or badging.splitlines()[0] == package, f"Wrong package/version metadata: {path.name}")
    require(not re.search(r"^application-debuggable", badging, re.M), "Debuggable APK")
    native = re.findall(r"^native-code:(.*)$", badging, re.M)
    require(len(native) == 1 and set(re.findall(r"'([^']+)'", native[0])) == abis,
            f"Wrong manifest ABI: {path.name}")
    with zipfile.ZipFile(path) as apk:
        actual = {name.split("/")[1] for name in apk.namelist()
                  if name.startswith("lib/") and name.endswith(".so") and len(name.split("/")) >= 3}
        require(actual == abis, f"Wrong archive ABI: {path.name}")
        require(apk.getinfo("assets/index.android.bundle").file_size > 0, "Missing JS bundle")


def verify_payload(directory, version, build, tools):
    require(re.fullmatch(VERSION, version) is not None, "Invalid release version")
    require(re.fullmatch(r"[1-9][0-9]{0,9}", build) and 10000 < int(build) <= 2100000000,
            "Invalid migrated build number")
    names = {f"Wmind-{version}-android-{flavor}.apk": abis for flavor, abis in FLAVORS.items()}
    require(not directory.is_symlink() and directory.is_dir(), "Missing payload directory")
    entries = {p.name: p for p in directory.iterdir()}
    require(set(entries) == set(names) | {"SHA256SUMS"}, "Unexpected or missing release files")
    for p in entries.values():
        require(p.is_file() and not p.is_symlink() and p.stat().st_size > 0, f"Invalid file: {p.name}")
    manifest = entries["SHA256SUMS"]
    require(manifest.stat().st_size <= 4096, "Invalid checksum file")
    checksums = {}
    for line in manifest.read_text(encoding="ascii").splitlines():
        row = re.fullmatch(r"([0-9a-f]{64})  (.+)", line)
        require(row and row[2] in names and row[2] not in checksums, "Invalid checksum entry")
        checksums[row[2]] = row[1]
    require(set(checksums) == set(names), "Incomplete checksums")
    expected = {}
    for name, path in entries.items():
        sha = digest(path)
        if name in names:
            require(sha == checksums[name], f"Checksum mismatch: {name}")
            verify_apk(path, names[name], version, build, tools)
        expected[name] = {"size": path.stat().st_size, "digest": "sha256:" + sha}
    return expected


class GitHub:
    def __init__(self, token):
        require(bool(token), "Missing GitHub token")
        self.token = token

    def request(self, path, method="GET", body=None, content_type=None, content_length=None,
                upload=False):
        origin = "https://uploads.github.com" if upload else "https://api.github.com"
        req = urllib.request.Request(origin + "/repos/" + REPOSITORY + path,
                                     method=method, data=body, headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "wmind-mobile-publisher",
        })
        # Never forward authorization to redirected hosts.
        req.add_unredirected_header("Authorization", "Bearer " + self.token)
        if content_type:
            req.add_header("Content-Type", content_type)
        if content_length is not None:
            req.add_header("Content-Length", str(content_length))
        with urllib.request.urlopen(req, timeout=180) as response:
            return json.load(response)

    def get(self, path):
        return self.request(path)

    def write(self, path, method, data):
        return self.request(path, method, json.dumps(data).encode(), "application/json")

    def releases(self):
        page = 1
        while True:
            rows = self.get(f"/releases?per_page=100&page={page}")
            require(isinstance(rows, list), "Invalid release list")
            yield from rows
            if len(rows) < 100:
                break
            page += 1

    def upload(self, release_id, path):
        query = urllib.parse.urlencode({"name": path.name})
        with path.open("rb") as stream:
            return self.request(f"/releases/{release_id}/assets?{query}", "POST",
                                stream, "application/octet-stream", path.stat().st_size, upload=True)


def verify_tag(api, tag, sha):
    require(re.fullmatch(r"[0-9a-f]{40}", sha), "Invalid commit")
    target = api.get("/git/ref/tags/" + tag)["object"]
    for _ in range(8):
        if target["type"] == "commit":
            require(target["sha"] == sha, "Release tag is not the build commit")
            return
        require(target["type"] == "tag" and re.fullmatch(r"[0-9a-f]{40}", target["sha"]),
                "Unexpected tag object")
        target = api.get("/git/tags/" + target["sha"])["object"]
    raise ValueError("Unresolved annotated tag")


def matching_release(api, tag):
    found = [r for r in api.releases() if r.get("tag_name") == tag]
    require(len(found) <= 1, "Duplicate release tag")
    return found[0] if found else None


def checked_assets(release, expected):
    require(release.get("prerelease") is False, "Unexpected prerelease")
    found = set()
    for asset in release["assets"]:
        name = asset["name"]
        require(name in expected and name not in found, "Unexpected or duplicate asset: " + name)
        entry = expected[name]
        require(asset["state"] == "uploaded" and asset["size"] == entry["size"]
                and asset.get("digest") == entry["digest"], "Existing asset does not match: " + name)
        found.add(name)
    return found


def publish(api, directory, expected, version, tag, commit):
    require(re.fullmatch(VERSION, version) and tag == "mobile-v" + version,
            "Tag must match release version")
    verify_tag(api, tag, commit)
    marker = f"<!-- wmind-mobile-publish: {tag} {commit} -->"
    release = matching_release(api, tag)
    if release is not None:
        existing = checked_assets(release, expected)
        if release["draft"] is False:
            require(existing == set(expected), "Published release is incomplete; refusing changes")
            print("All published assets already match; no changes")
            return release
        require(release["draft"] is True and marker in (release.get("body") or ""),
                "Unmanaged draft; refusing changes")
    else:
        # Creating a draft with an existing tag is safe only after verifying the tag.
        verify_tag(api, tag, commit)
        release = api.write("/releases", "POST", {
            "tag_name": tag, "target_commitish": commit,
            "name": f"Wmind Android {version}",
            "body": f"Wmind Android {version}\n\n"
                    "ARM64, ARMv7 and universal APKs, signed and verified. "
                    "Check downloads against SHA256SUMS.\n\n" + marker,
            "draft": True, "prerelease": False, "make_latest": "false",
        })
        require(release["tag_name"] == tag and release["draft"] is True
                and marker in release["body"], "Draft release was not created as expected")
        existing = checked_assets(release, expected)
    release_id = release["id"]
    for name in sorted(set(expected) - existing):
        api.upload(release_id, directory / name)
    # Re-fetch and verify GitHub's asset digests; do not publish a partial draft.
    release = matching_release(api, tag)
    require(release and release["id"] == release_id and release["draft"] is True
            and marker in (release.get("body") or ""), "Draft changed during upload")
    require(checked_assets(release, expected) == set(expected), "Incomplete draft assets")
    verify_tag(api, tag, commit)
    final = api.write(f"/releases/{release_id}", "PATCH",
                      {"draft": False, "prerelease": False, "make_latest": "false"})
    require(final["tag_name"] == tag and final["draft"] is False
            and checked_assets(final, expected) == set(expected), "Publication verification failed")
    verify_tag(api, tag, commit)
    print("Published:", final["html_url"])
    return final


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", required=True)
    parser.add_argument("--tools", type=Path, required=True)
    parser.add_argument("--tag")
    parser.add_argument("--commit")
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    expected = verify_payload(args.directory, args.version, args.build, args.tools)
    print(json.dumps(expected, sort_keys=True))
    if not args.verify_only:
        require(args.tag is not None and args.commit is not None, "Explicit tag and commit required")
        publish(GitHub(os.environ.get("GH_TOKEN")), args.directory, expected,
                args.version, args.tag, args.commit)


if __name__ == "__main__":
    main()
