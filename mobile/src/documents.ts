import { fromByteArray } from 'base64-js';
import { createInstance } from 'i18next';
import { BUILTIN_TEMPLATES, buildTemplateDocument, type BuiltinTemplate } from '@/features/templates/builtin';
import zh from '@/lib/i18n/locales/zh-CN.json';
import en from '@/lib/i18n/locales/en-US.json';
import { importRegistry } from '@/editor/import/builtins';
import { finalizeImport } from '@/editor/import/finalize';
import { createDocument } from '@/editor/model/create';
import { parseDocument } from '@/editor/model/validate';
import type { WmindDocument, Topic } from '@/editor/model/types';

export const templates = BUILTIN_TEMPLATES;

export function translations(language: 'zh' | 'en') {
  const i18n = createInstance();
  void i18n.init({ lng: language, fallbackLng: 'zh', initAsync: false, showSupportNotice: false,
    interpolation: { escapeValue: false },
    resources: { zh: { translation: zh }, en: { translation: en } } });
  return i18n.getFixedT(language);
}

const t = translations('zh');
export const templateName = (def: BuiltinTemplate) => t(def.nameKey);
export const categoryName = (category: string) => t('templates.tab.' + category);
export function newMap(title: string, def?: BuiltinTemplate) {
  if (!def) return createDocument({ title });
  const doc = buildTemplateDocument(def, t);
  return { ...doc, title };
}

export const maxBytes = 12 * 1024 * 1024;
const limits = { maxInputBytes: maxBytes, maxEntryBytes: maxBytes,
  maxTotalUncompressedBytes: 2 * maxBytes, maxTopics: 5000, maxEntries: 2048 };
export const maxDepth = 80;
export const maxTopics = limits.maxTopics;
export const maxSheets = 64;
const tooLarge = '文件过大或层级太深，请先在桌面版拆分导图。';

// Bound recursion before the shared normalizer visits a native file.
function checkDepth(json: string) {
  let depth = 0, quoted = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (quoted && c === '\\') i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '{' || c === '[')) {
      if (++depth > 3 * maxDepth + 20) throw Error(tooLarge);
    } else if (!quoted && (c === '}' || c === ']')) depth--;
  }
}

export function checkDocument(doc: WmindDocument) {
  if (doc.sheets.length > maxSheets) throw Error(tooLarge);
  const sheetIds = new Set<string>();
  const topicIds = new Set<string>();
  for (const sheet of doc.sheets) {
    if (!sheet.id || sheetIds.has(sheet.id)) throw Error('重复或缺少画布编号。');
    sheetIds.add(sheet.id);
    const stack: [Topic, number][] = [[sheet.rootTopic, 0]];
    for (const floating of sheet.floatingTopics) stack.push([floating, 0]);
    while (stack.length) {
      const [node, depth] = stack.pop()!;
      if (depth > maxDepth || topicIds.size >= maxTopics || node.title.length > 2000) throw Error(tooLarge);
      if (topicIds.has(node.id)) throw Error('文件中有重复的主题编号。');
      topicIds.add(node.id);
      for (const child of node.children.attached) stack.push([child, depth + 1]);
      for (const child of node.children.detached) stack.push([child, depth + 1]);
    }
  }
  return topicIds.size;
}

export function decodeMap(json: string) {
  checkDepth(json);
  const raw: unknown = JSON.parse(json);
  if (!raw || typeof raw !== 'object' || !('sheets' in raw) || !Array.isArray(raw.sheets) ||
      !raw.sheets.length || raw.sheets.some(s => !s?.rootTopic)) throw Error('不是有效的 Wmind 导图。');
  const result = parseDocument(raw);
  checkDocument(result.document);
  return result;
}

// Embedded raster images stay portable; never post attachments to a service.
export async function importMap(fileName: string, bytes: Uint8Array) {
  if (bytes.length > maxBytes) throw Error(tooLarge);
  if (/\.wmind$/i.test(fileName)) {
    const result = decodeMap(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''));
    return { document: result.document, warnings: result.warnings };
  }
  const parsed = importRegistry.run({ fileName, bytes, limits });
  let budget = 5 * 1024 * 1024;
  const { result } = await finalizeImport(parsed, {
    upload: async ({ mime, bytes: image }) => {
      if (image.length > budget || !/^image\/(png|jpeg|webp|gif)$/.test(mime)) throw Error('跳过图片');
      budget -= image.length;
      return { url: 'data:' + mime + ';base64,' + fromByteArray(image) };
    },
  });
  checkDocument(result.document);
  const warnings = result.warnings.map(({ code, params }) =>
    t('import.warning.' + code, { ...params, defaultValue: code }));
  if (Object.keys(result.unsupported).length) warnings.push('部分原软件专有内容无法转换。');
  return { document: result.document, warnings };
}

export function exportName(title: string) {
  return (title.replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0, 64) || 'Wmind') + '.wmind';
}
