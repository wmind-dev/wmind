# Agent Note: Portable mobile file export

Status: implemented

## Problem
A mobile author needs editable maps and outlines without a browser or a cloud connection. A share should not resolve untrusted URLs or alter the source.

## Decision

Keep source/format loss warnings, not long descriptions of preview controls. The SVG preview and exported viewer may substitute fonts.
Keep the [desktop text format](../architecture/2026-10-20-wmind-export-text.md) and [XMind format](../architecture/2026-10-23-wmind-xmind-export.md) shared. The text core takes three translated labels rather than importing the browser language bootstrap. XMind accepts a device decoder so a missing atob never silently drops embedded images on Hermes. The native map keeps all sheets; XMind supports one or all, including collapsed descendants. Text outlines describe the active sheet. The [mobile document limits](../architecture/2026-12-13-wmind-mobile-offline.md) apply before export and to final UTF-8/binary bytes. Walk source trees, not only expanded layout boxes, for image inclusion. Do not fetch external URLs; indicate missing resources. Strip transient Wmind upload proofs.

## Alternatives considered
A forked serializer would eliminate browser initialization code but risks divergence on hierarchy and private extensions. Loading a WebView would reuse desktop UI but adds a second runtime with different permission and network boundaries.

## Consequences
Source formats may include embedded files and notes, even under collapsed branches. Other XMind clients need not recognize Wmind extensions. Retain the original when exporting a lossy format. Host tests inspect raw XMind styles/resources with browser atob disabled, re-import mixed Chinese and English sheets, and exercise filename and size boundaries.

## Static rendering
Use export content bounds and native measurements, not screen pixels. SVG serializes escaped vector shapes, paths and labels, with optional inline raster images, never external URLs, user-authored SVG or embedded attachment bytes. PDF uses the [desktop single-image encoding](../architecture/2026-10-21-wmind-pdf-export.md). PNG and JPEG replay the editor's actual Skia display list onto a bounded CPU surface, without the viewport, selection or collapse buttons. The shared export image budget reports corrupt, missing or oversized raster images rather than leaving unexplained placeholders. More than 6 million pixels or a side above 8192 pixels is rejected before surface allocation. SVG uses system fonts instead of desktop browser font embedding, so glyph fallback and spacing may differ.

The locked Skia CanvasKit full build enables a CPU host test with actual PNG and JPEG codecs plus the native JSI source contract. It is not a substitute for a device test of the mobile OS, fonts or share picker. A screenshot would need less memory but clip to the viewport and include editor controls.

## Native export preview

The graphics-only Preview action dismisses the options controller before opening a full-screen, read-only overlay over the editor. Back returns to the same options state rather than opening a second modal on top of a closing controller. While preview is active, the editor subtree stays mounted but its native host has `display: none`. An opaque overlay and accessibility importance alone leave covered controls in Android’s uncompressed UI hierarchy; hiding the native host also excludes those descendants from focus and input without losing the draft, camera or export settings. Panning, pinch zoom and fit only change the preview camera. The preview uses the selected canvas scope, resolution, padding and output background from the export plan. The checkerboard belongs only to the display.

PNG and JPEG preview decodes the actual export encoder’s bytes. PDF previews the same JPEG that goes into the single-page PDF. SVG validates the serialized size, then replays the whole vector layout through the bounded Skia drawing path, not the SVG XML. This avoids a WebView, external content, arbitrary SVG parsing and unbounded inline-image pixels; glyphs and small rendering details may differ in other SVG viewers. The preview holds one temporary in-memory result, uses the export limits and shows omissions rather than hiding them. Only the explicit share/save controls can write a file or present the OS chooser.

Host tests compare decoded raster pixels, the PDF JPEG stream, vector layers, transparency and omissions. Android smoke exercises the preview screen, its controls and the preserved option selections on both hardware back and the on-screen button. Host checks alone do not verify a device's pinch gestures, fonts or screen reader.

## Native handoff
The responsive themed export panel keeps review and failures in place in either language. Unavailable images require explicit confirmation before handoff. Android saves through the selected SAF directory using createFile, a randomized suffix and a byte-count check. Only new non-overwriting cache files are submitted to the system share dialog. iOS uses its share panel including Save to Files; avoid UTType hints that rename custom extensions. Returning from the chooser is not evidence of delivery. Keep granted cache files available to asynchronously reading receivers, subject to OS cache eviction.

Host-side file provider doubles exercise cancellation, preexisting data, short writes, names, permissions, and share metadata. Android SAF providers and the iOS share panel require actual device verification.

The locked Expo SDK 58 native `File.write` is asynchronous (Android dispatches the write to IO). Await the promise before checking byte count or passing the URI to the share sheet. The original synchronous test double masked a race that presented as a permission failure in the released Android app. Map copies, image and attachment shares all use the same private-cache handoff; SAF saves also wait before verifying the byte count. Tests defer the mock write, reject IO and chooser operations independently, and assert that no incomplete file reaches the chooser. Prefer awaiting the native API over a synchronous write that blocks the UI. The exporter does not request broad storage permissions: Expo shares a read-only FileProvider URI, and explicit folder saves are scoped to the SAF selection. A completed cache write followed by a chooser failure is reported separately from a write failure.

## Rich topic parity
The [touch editor](2026-12-13-wmind-native-touch-editor.md) and static exports share marker symbols and colors, attachment display names, line spacing and built-in artwork positions. Only exact local artwork assets qualify for nested SVGs. Formula source may contain arbitrary SVG, so static exports use a symbol and request confirmation rather than interpreting it. Keep a Wmind source copy for editable math and original attachments.

## Unsaved recovery
The failed-save exit action also strips temporary share proofs, uses the same filename rules and checks byte counts before handing a copy to the system. Reusing the regular export limits would be simpler, but it can block the last route to rescue changes after a size-limit save failure. Only this in-memory rescue copy may exceed the normal 12 MiB file budget; split such a file on desktop before bringing it back to mobile. A chooser dismissal is not consent to discard edits.
