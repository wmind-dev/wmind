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

## Android cold start: native drawing contracts
The first template preview measures text through Skia. The 2.14.0 TypeScript declarations promise dispose() on builders but the JSI ParagraphBuilder installs no such method. Only dispose the built Paragraph; release the short-lived builder via the native object's lifetime. Test against methods installed in the pinned native package, not a permissive mock of its declarations. Isolate optional previews and identify database, library and editor errors separately. Diagnostics are local, contain only allow-listed codes and stack coordinates, and offer retry without recreating the library file. A blanket exception handler would keep the home page visible but hide an unusable editor, so it does not replace a real measurement and drawing test.
