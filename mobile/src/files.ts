import { Directory, File, Paths } from 'expo-file-system';
import { getDocumentAsync } from 'expo-document-picker';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import type { WmindDocument } from '@/editor/model/types';
import { ulid } from '@/editor/model/ids';
import { isImportError } from '@/editor/import/errors';
import { exportName, importMap, maxBytes, translations } from './documents';

const t = translations('zh');
export function message(e: unknown) {
  if (isImportError(e)) return t('import.error.' + e.code, { ...e.params, defaultValue: e.message });
  return e instanceof Error ? e.message : '操作未完成，请稍后重试。';
}

export async function loadFile(uri?: string) {
  let name: string, file: File;
  if (uri) {
    if (!/^(content|file):\/\//i.test(uri)) return;
    file = new File(uri);
    // For Android's content provider URI the ID is not necessarily the file name.
    name = '打开的导图.wmind';
  } else {
    const picked = await getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (picked.canceled) return;
    const asset = picked.assets[0];
    name = asset.name;
    file = new File(asset.uri);
  }
  if (file.size > maxBytes) throw Error('文件超过 12 MB，请先在桌面版拆分。');
  return importMap(name, await file.bytes());
}

export async function share(doc: WmindDocument) {
  if (!(await isAvailableAsync())) throw Error('本设备无法打开系统分享面板。');
  const dir = new Directory(Paths.cache, 'share-' + ulid());
  dir.create();
  const file = new File(dir, exportName(doc.title));
  file.create();
  file.write(JSON.stringify(doc));
  await shareAsync(file.uri, { UTI: 'app.wmind.document', mimeType: 'application/x-wmind', dialogTitle: '导出 Wmind 文件' });
}
