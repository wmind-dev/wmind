# Agent Note: Portable mobile file export

Status: implemented

## Problem
A mobile author needs editable maps and outlines without a browser or a cloud connection. A share should not resolve untrusted URLs or alter the source.

## Decision
Keep the [desktop text format](../architecture/2026-10-20-wmind-export-text.md) and [XMind format](../architecture/2026-10-23-wmind-xmind-export.md) shared. The text core takes three translated labels rather than importing the browser language bootstrap. XMind accepts a device decoder so a missing atob never silently drops embedded images on Hermes. The native map keeps all sheets; XMind supports one or all, including collapsed descendants. Text outlines describe the active sheet. The [mobile document limits](../architecture/2026-12-13-wmind-mobile-offline.md) apply before export and to final UTF-8/binary bytes. Walk source trees, not only expanded layout boxes, for image inclusion. Do not fetch external URLs; indicate missing resources. Strip transient Wmind upload proofs.

## Alternatives considered
A forked serializer would eliminate browser initialization code but risks divergence on hierarchy and private extensions. Loading a WebView would reuse desktop UI but adds a second runtime with different permission and network boundaries.

## Consequences
Source formats may include embedded files and notes, even under collapsed branches. Other XMind clients need not recognize Wmind extensions. Retain the original when exporting a lossy format. Host tests inspect raw XMind styles/resources with browser atob disabled, re-import mixed Chinese and English sheets, and exercise filename and size boundaries.
