# Agent Note: Wmind mobile offline editor

Status: implemented

## Problem
A native touch editor must exchange real multi-sheet .wmind files without putting a server, credentials or a web runtime on the editing path.

## Decision
Keep mobile/ independently locked and prebuildable with Expo. Metro and TS resolve the same portable editor files that the desktop uses. Native Skia draws their geometry; SQLite copies each import under a fresh local key, with compare-and-swap revisions separate from the server version. Share explicit files, never overwrite the source or issue cloud writes.

## Alternatives considered
A WebView would reuse the entire editor but would not provide native text and gesture handling. A forked model could simplify bundling but would diverge on file format, command history and layouts. Automatic cloud uploads could improve convenience but require secure login and conflict handling first.

## Consequences
Native touch controls and on-device QA are separate from the web renderer. Web editor changes must keep the shared subset portable. Revisions protect against local stale saves; users exchange copies until cloud conflict handling is ready.

## Distribution boundary
Use root VERSION as the sole marketing version. Prefer Android's native build number from CI over independent package versions. The Android updater inspects public repository releases for a newer non-draft, non-prerelease mobile tag with its exact uploaded APK, not the overall latest release, which may be desktop-only. Automatic checks are silent and bounded; the owner decides whether to open the system browser.
