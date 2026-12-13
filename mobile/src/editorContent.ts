import { fromByteArray, toByteArray } from 'base64-js';
import { sanitizeNotesHtml } from '@/editor/import/html';
import { ulid } from '@/editor/model/ids';
import { safeTopicHref } from '@/editor/model/topic-content';
import type { EmbeddedFile, Topic, TopicImage, TopicTask } from '@/editor/model/types';
import { editorStrings, shared, type Language } from './editorStrings';

export function problem(err: unknown, lang: Language) {
  const key = err instanceof Error ? err.message : '';
  const t = editorStrings[lang];
  if (key === 'labels') return t.limitLabels;
  if (key === 'task') return t.invalidTask;
  if (key === 'image') return t.invalidImage;
  if (key === 'size') return t.limit;
  if (['document-too-large','file-too-large','invalid-file','invalid-link','target','sheet-changed'].includes(key))
    return shared(lang, 'content.error.' + key);
  return t.failed;
}

export function noteText(notes: Topic['notes']): string {
  if (notes.plain || !notes.html) return notes.plain;
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"', nbsp: ' ' };
  // Only produce plain text. Preserve imported HTML until a user actually changes the note.
  let input: string;
  try { input = sanitizeNotesHtml(notes.html); } catch { input = notes.html; }
  return input.replace(/<br\s*\/?\s*>|<\/(?:p|div|li|tr|h[1-6])>/gi, '\n').replace(/<[^>]*>/g,'')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|apos|quot|nbsp);/gi, (value, token: string) => {
      if (token[0] !== '#') return entities[token.toLowerCase()] ?? value;
      const n = Number.parseInt(token.slice(token[1].toLowerCase() === 'x' ? 2 : 1), token[1].toLowerCase() === 'x' ? 16 : 10);
      return n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : value;
    }).trim();
}

export function parseLabels(text: string) {
  const labels = [...new Set(text.split(/[,\n，]/).map(s => s.trim()).filter(Boolean))];
  if (labels.length > 30) throw Error('labels');
  return labels;
}

export function validTask(progress: string, priority: number, assignee: string, start: string, due: string): TopicTask {
  const goodDate = (s: string) => !s || (/^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s))
    && new Date(s).toISOString().slice(0,10) === s);
  if (!/^\d{1,3}$/.test(progress) || Number(progress) > 100 || assignee.length > 100 ||
      !goodDate(start) || !goodDate(due) || (start && due && start > due)) throw Error('task');
  return { progress: Number(progress), priority, assignee:assignee.trim(), start, due };
}

export function externalHref(value: string) {
  if (!/^(https?:\/\/|mailto:|tel:)/i.test(value) || !safeTopicHref(value)) throw Error('invalid-link');
  return value;
}

export function markerVisual(id: string) {
  const [group, kind] = id.split('-');
  const icons: Record<string,string> = {
    'task-start':'○', 'task-quarter':'◔', 'task-half':'◑', 'task-three-quarter':'◕', 'task-done':'✓',
    'task-pause':'Ⅱ', 'task-cancel':'×', 'symbol-plus':'+', 'symbol-minus':'−', 'symbol-exclamation':'!',
    'symbol-info':'i', 'symbol-smile':'☺', 'symbol-cry':'☹', 'symbol-question':'?', 'symbol-warning':'⚠',
  };
  const colors: Record<string,string> = { red:'#C63B40', orange:'#BC5A17', yellow:'#947000', green:'#147E53', blue:'#3666BB', purple:'#855BAA', gray:'#596478' };
  const color = Object.hasOwn(colors, kind) ? colors[kind] : group === 'task' ? '#187552' : group === 'people' ? '#286CB0' : '#AD4930';
  const symbol = Object.hasOwn(icons,id) ? icons[id] : group === 'flag' ? '⚑' : group === 'star' ? '★' : id.match(/\d+$/)?.[0] ?? '•';
  return { color, symbol };
}

export const fileLimit = 2 * 1024 * 1024, imageLimit = 5 * 1024 * 1024;
export function attachment(name: string, bytes: Uint8Array): EmbeddedFile {
  if (bytes.length > fileLimit) throw Error('file-too-large');
  if (!name.trim() || name.length > 255 || /[\/\\\0]/.test(name)) throw Error('invalid-file');
  return { id:ulid(), name, data:fromByteArray(bytes), bytes:bytes.length, kind:'file' };
}
export function attachmentBytes(file: EmbeddedFile) {
  if (file.bytes > fileLimit || file.data.length > 3*1024*1024 || file.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(file.data)) throw Error('invalid-file');
  const bytes = toByteArray(file.data);
  if (bytes.length !== file.bytes) throw Error('invalid-file');
  return bytes;
}
export function safeName(name: string) {
  return name.replace(/[^\p{L}\p{N}_. -]/gu,'_').replace(/^[. ]+/, '').trim().slice(0,80) || 'attachment';
}

export function rasterType(bytes: Uint8Array) {
  if (bytes.length < 12 || bytes.length > imageLimit) throw Error('image');
  const header = String.fromCharCode(...bytes.subarray(0,12));
  if (header.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (header.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (/^GIF8[79]a/.test(header)) return 'gif';
  if (header.startsWith('RIFF') && header.endsWith('WEBP')) return 'webp';
  throw Error('image');
}

export function embeddedImage(bytes: Uint8Array, width: number, height: number): TopicImage {
  if (![width,height].every(n => Number.isFinite(n) && n > 0 && n <= 8192) || width * height > 8_000_000) throw Error('image');
  const scale = Math.min(1,240/width,180/height);
  return { src: 'data:image/' + rasterType(bytes) + ';base64,' + fromByteArray(bytes),
    width:Math.max(1, Math.round(scale * width)), height:Math.max(1, Math.round(scale * height)) };
}

export function localRaster(src: string) {
  const match = src.length < 7_000_000 && /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length % 4) return;
  const bytes = toByteArray(match[2]);
  if (rasterType(bytes) === match[1]) return { bytes, format:match[1] };
}
