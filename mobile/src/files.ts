import { Directory, File, Paths } from 'expo-file-system';
import { getDocumentAsync } from 'expo-document-picker';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import type { WmindDocument } from '@/editor/model/types';
import { ulid } from '@/editor/model/ids';
import { DocumentParseError } from '@/editor/model/validate';
import { isImportError } from '@/editor/import/errors';
import { exportName, importMap, maxBytes, translations } from './documents';
import { strings } from './strings';
import type { Language } from './appearance';

export function message(e: unknown, lang: Language = 'zh') {
  const t = strings[lang];
  if (isImportError(e)) return translations(lang)('import.error.' + e.code, { ...e.params, defaultValue: t.invalidMap });
  if (e instanceof DocumentParseError) return e.message.includes('formatVersion') || e.message.includes('高于') ? t.laterFormat : t.invalidMap;
  if (e instanceof SyntaxError) return t.invalidMap;
  const code = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (/\bSQLITE_FULL\b/.test(code)) return t.full;
  if (Object.hasOwn(t, code)) return t[code as keyof typeof t];
  return t.tryAgain;
}

export async function loadFile(uri?: string, lang: Language = 'zh') {
  let name: string, file: File;
  if (uri) {
    if (!/^(content|file):\/\//i.test(uri)) return;
    file = new File(uri);
    // For Android's content provider URI the ID is not necessarily the file name.
    name = strings[lang].openFile;
  } else {
    const picked = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (picked.canceled) return;
    const asset = picked.assets[0];
    name = asset.name;
    file = new File(asset.uri);
  }
  if (file.size > maxBytes) throw Error('fileLimit');
  return importMap(name, await file.bytes(), lang);
}

export async function share(doc: WmindDocument, lang: Language = 'zh') {
  if (!(await isAvailableAsync())) throw Error('unavailable');
  const dir = new Directory(Paths.cache, 'share-' + ulid());
  dir.create();
  const file = new File(dir, exportName(doc.title));
  file.create();
  file.write(JSON.stringify(doc));
  await shareAsync(file.uri, { UTI: 'app.wmind.document', mimeType: 'application/x-wmind', dialogTitle: strings[lang].share });
}
