import type { Language } from './appearance';
import { strings } from './strings';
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

function translator(language: Language) {
  const i18n = createInstance();
  void i18n.init({ lng: language, fallbackLng: 'zh', initAsync: false, showSupportNotice: false,
    interpolation: { escapeValue: false },
    resources: { zh: { translation: zh }, en: { translation: en } } });
  return i18n.getFixedT(language);
}

const cache: Partial<Record<Language, ReturnType<typeof translator>>> = {};
export function translations(language: Language) {
  return cache[language] ??= translator(language);
}
export const templateName = (def: BuiltinTemplate, lang: Language = 'zh') => translations(lang)(def.nameKey);
export const categoryName = (category: string, lang: Language = 'zh') => translations(lang)('templates.tab.' + category);
export function newMap(title: string, def?: BuiltinTemplate, lang: Language = 'zh') {
  const t = translations(lang);
  if (!def) {
    const doc = createDocument({ title });
    doc.sheets[0].title = t('editor.sheets.defaultTitle', { index: 1 });
    return doc;
  }
  const doc = buildTemplateDocument(def, t);
  return { ...doc, title };
}

export const maxBytes = 12 * 1024 * 1024;
const limits = { maxInputBytes: maxBytes, maxEntryBytes: maxBytes,
  maxTotalUncompressedBytes: 2 * maxBytes, maxTopics: 5000, maxEntries: 2048 };
export const maxDepth = 80;
export const maxTopics = limits.maxTopics;
export const maxSheets = 64;
const tooLarge = 'tooLarge';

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
    if (!sheet.id || sheetIds.has(sheet.id)) throw Error('duplicateSheet');
    sheetIds.add(sheet.id);
    const stack: [Topic, number][] = [[sheet.rootTopic, 0]];
    for (const floating of sheet.floatingTopics) stack.push([floating, 0]);
    while (stack.length) {
      const [node, depth] = stack.pop()!;
      if (depth > maxDepth || topicIds.size >= maxTopics || node.title.length > 2000) throw Error(tooLarge);
      if (topicIds.has(node.id)) throw Error('duplicateNode');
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
      !raw.sheets.length || raw.sheets.some(s => !s?.rootTopic)) throw Error('invalidMap');
  const result = parseDocument(raw);
  checkDocument(result.document);
  return result;
}

// Embedded raster images stay portable; never post attachments to a service.
export async function importMap(fileName: string, bytes: Uint8Array, lang: Language = 'zh') {
  const t = translations(lang);
  if (bytes.length > maxBytes) throw Error(tooLarge);
  if (/\.wmind$/i.test(fileName)) {
    const result = decodeMap(new TextDecoder().decode(bytes).replace(/^\uFEFF/, ''));
    const warnings = result.warnings.length
      ? [t('import.warning.document-normalized', { count: result.warnings.length })] : [];
    return { document: result.document, warnings };
  }
  const parsed = importRegistry.run({ fileName, bytes, limits });
  let budget = 5 * 1024 * 1024;
  const { result } = await finalizeImport(parsed, {
    upload: async ({ mime, bytes: image }) => {
      if (image.length > budget || !/^image\/(png|jpeg|webp|gif)$/.test(mime)) throw Error('image-skipped');
      budget -= image.length;
      return { url: 'data:' + mime + ';base64,' + fromByteArray(image) };
    },
  });
  checkDocument(result.document);
  const warnings = result.warnings.map(({ code, params }) =>
    t('import.warning.' + code, { ...params, defaultValue: code }));
  if (Object.keys(result.unsupported).length) warnings.push(strings[lang].unsupported);
  return { document: result.document, warnings };
}

export function exportName(title: string) {
  return (title.replace(/[^\p{L}\p{N} _-]/gu, '_').trim().slice(0, 64) || 'Wmind') + '.wmind';
}
