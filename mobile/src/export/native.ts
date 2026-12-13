import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ulid } from '@/editor/model/ids';
import { ExportError, type ExportFile } from './file';

// Android grants the receiver a read-only URI to this cache file. It may
// still be reading when the chooser dismisses; don't delete it on return.
export async function shareFile(out: ExportFile, title: string, ios: boolean) {
  if (!(await isAvailableAsync())) throw new ExportError('unavailable');
  const dir = new Directory(Paths.cache, 'wmind-export-' + ulid());
  dir.create({ overwrite: false });
  const file = new File(dir, out.name);
  file.create({ overwrite: false });
  file.write(out.bytes);
  if (file.size !== out.bytes.byteLength) throw new ExportError('write');
  // UTType can change an unfamiliar extension (e.g. .opml -> .xml).
  // iOS infers these three from the real filename instead.
  const inferred = ios && ['opml', 'xmind', 'md'].includes(out.format);
  await shareAsync(file.uri, inferred ? { dialogTitle: title } :
    { UTI: out.UTI, mimeType: out.mimeType, dialogTitle: title });
}

// Only create a new SAF child. Never write to a picked source file or
// construct a child path in a directory where the app already has access.
export async function saveCopy(out: ExportFile) {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch (e) {
    if ((e as { code?: string })?.code === 'ERR_PICKER_CANCELLED') return false;
    throw new ExportError('write');
  }
  if (!dir.uri.startsWith('content://')) throw new ExportError('write');
  const name = out.name.replace(/\.[a-z]+$/, ext => '-' + ulid().slice(-8) + ext);
  const file = dir.createFile(name, out.mimeType);
  if (file.uri === dir.uri || !file.uri.startsWith('content://') || file.size > 0) throw new ExportError('write');
  file.write(out.bytes);
  if (file.size !== out.bytes.byteLength) throw new ExportError('write');
  return true;
}
