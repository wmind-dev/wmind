import { toByteArray, byteLength } from 'base64-js';
import { buildExportContext, DEFAULT_EXPORT_OPTIONS, type ExportFormat } from '@/editor/export/context';
import { exportMarkdown, exportOpml } from '@/editor/export/text-core';
import { buildXmind } from '@/editor/export/xmind';
import { withoutShareCredentials } from '@/editor/export/assets';
import { walkSheet } from '@/editor/model/traverse';
import type { WmindDocument } from '@/editor/model/types';
import { checkDocument, maxBytes, translations } from '../documents';

export type Format = 'wmind' | ExportFormat;
export type DocumentFormat = 'wmind' | 'md' | 'opml' | 'xmind';
export type Language = 'zh' | 'en';
export type Scope = 'all' | 'current';
export const formats = {
  wmind: ['Wmind', 'application/x-wmind', 'app.wmind.document'],
  xmind: ['XMind', 'application/vnd.xmind.workbook', 'public.data'],
  md: ['Markdown', 'text/markdown', 'net.daringfireball.markdown'],
  opml: ['OPML', 'text/x-opml', 'public.xml'],
  svg: ['SVG', 'image/svg+xml', 'public.svg-image'],
  png: ['PNG', 'image/png', 'public.png'],
  jpeg: ['JPEG', 'image/jpeg', 'public.jpeg'],
  pdf: ['PDF', 'application/pdf', 'com.adobe.pdf'],
} as const satisfies Record<Format, readonly [string, string, string]>;

export class ExportError extends Error {
  constructor(readonly reason: 'size' | 'dimensions' | 'render' | 'unavailable' | 'write' | 'shareDialog') {
    super(reason);
  }
}
const encoder = new TextEncoder();

export function checked(bytes: Uint8Array) {
  if (bytes.byteLength > maxBytes) throw new ExportError('size');
  if (bytes.byteLength === 0) throw new ExportError('render');
  return bytes;
}

export function encode(text: string) {
  if (text.length > maxBytes) throw new ExportError('size');
  return checked(encoder.encode(text));
}

export function fileName(title: string, format: Format, suffix = '') {
  // Keep the path a single leaf, even for Windows recipients or non-BMP names.
  let base = Array.from(title.replace(/[^\p{L}\p{N} _-]/gu, '_').trim()).slice(0, 48).join('').trim() || 'Wmind';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = '_' + base;
  return base + suffix + '.' + (format === 'jpeg' ? 'jpg' : format);
}

function filePayload(doc: WmindDocument, format: Format, bytes: Uint8Array, missingImages = 0) {
  const [label, mimeType, UTI] = formats[format];
  return { format, name: fileName(doc.title, format), label, mimeType, UTI, bytes, missingImages };
}
export function packageFile(doc: WmindDocument, format: Format, bytes: Uint8Array, missingImages = 0) {
  return filePayload(doc, format, checked(bytes), missingImages);
}
export type ExportFile = ReturnType<typeof packageFile>;

// Never fetch document-supplied URLs or embed authored SVG/XML as active content.
export function inlineImage(src: string) {
  return src.length < 7_000_000 &&
    /^data:image\/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(src) &&
    (src.length - src.indexOf(',') - 1) % 4 === 0;
}

// Temporary share proofs are transport details, not part of a portable map.
// Leave all user text, third-party links and embedded files alone.
function serialize(doc: WmindDocument) {
  return JSON.stringify(doc, (key, value) =>
    (key === 'src' || key === 'href') && typeof value === 'string' ? withoutShareCredentials(value) : value);
}

// Save itself may have failed because the live document exceeds mobile limits.
// The last-chance copy is for desktop recovery; never drop user content to make it fit.
export function recoveryFile(doc: WmindDocument): ExportFile {
  return filePayload(doc, 'wmind', encoder.encode(serialize(doc)));
}

export function documentFile(doc: WmindDocument, sheetId: string, format: DocumentFormat, lang: Language, scope: Scope) {
  checkDocument(doc);
  const source = encode(serialize(doc));
  if (format === 'wmind') return packageFile(doc, format, source);

  const copy: WmindDocument = JSON.parse(new TextDecoder().decode(source));
  if (scope === 'current' || format !== 'xmind') {
    copy.sheets = copy.sheets.filter(sheet => sheet.id === sheetId);
    if (!copy.sheets.length) throw new ExportError('render');
  }
  const images = new Map<string, string>();
  let remaining = 5 * 1024 * 1024;
  let skipped = 0;
  for (const sheet of copy.sheets) {
    // Include collapsed descendants. Layout only sees the expanded topics.
    walkSheet(sheet, topic => {
      const src = topic.image?.src;
      if (!src || format === 'opml') return;
      if (inlineImage(src)) {
        if (format === 'xmind' && !images.has(src)) {
          const size = byteLength(src.slice(src.indexOf(',') + 1));
          if (size > remaining || images.size >= 100) return;
          remaining -= size;
          images.set(src, src);
        }
      } else if (format === 'md') {
        topic.image = null;
        skipped++;
      }
    });
  }
  if (format === 'xmind') {
    const ctx = buildExportContext(copy, sheetId, { ...DEFAULT_EXPORT_OPTIONS, format, scope, brand: false });
    const out = buildXmind(copy, ctx, images, toByteArray);
    return packageFile(doc, format, out.bytes, out.skippedImages);
  }
  const t = translations(lang);
  const labels = {
    untitledTopic: t('editor.export.untitledTopic'),
    untitledMap: t('editor.untitledMap'),
    floatingSection: t('editor.export.floatingSection'),
  };
  const outline = format === 'md' ? exportMarkdown : exportOpml;
  return packageFile(doc, format, encode(outline(copy, sheetId, labels)), skipped);
}
