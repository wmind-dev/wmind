import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync, type SharingOptions } from 'expo-sharing';
import { ulid } from '@/editor/model/ids';
import { ExportError, type ExportFile } from './file';

async function writeVerified(file: File, bytes: Uint8Array) {
  // SDK 58 File.write returns a Promise and writes on the native IO
  // dispatcher. Checking size or sharing before it resolves is a race.
  await file.write(bytes);
  if (file.size !== bytes.byteLength) throw new ExportError('write');
}

// Android's FileProvider grants the receiver a read-only URI to this private
// cache file; no device-wide storage permission is necessary. A receiver may
// still be reading when the chooser dismisses; don't delete it on return.
export async function shareCacheFile(name: string, bytes: Uint8Array, options: SharingOptions) {
  if (!(await isAvailableAsync())) throw new ExportError('unavailable');
  let file: File;
  try {
    const dir = new Directory(Paths.cache, 'wmind-export-' + ulid());
    dir.create({ overwrite: false });
    file = new File(dir, name);
    file.create({ overwrite: false });
    await writeVerified(file, bytes);
  } catch {
    throw new ExportError('write');
  }
  try {
    await shareAsync(file.uri, options);
  } catch {
    throw new ExportError('shareDialog');
  }
}

export async function shareFile(out: ExportFile, title: string, ios: boolean) {
  // UTType can change an unfamiliar extension (e.g. .opml -> .xml).
  // iOS infers these three from the real filename instead.
  const inferred = ios && ['opml', 'xmind', 'md'].includes(out.format);
  await shareCacheFile(out.name, out.bytes, inferred ? { dialogTitle: title } :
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
  try {
    if (!dir.uri.startsWith('content://')) throw new ExportError('write');
    const name = out.name.replace(/\.[a-z]+$/, ext => '-' + ulid().slice(-8) + ext);
    const file = dir.createFile(name, out.mimeType);
    if (file.uri === dir.uri || !file.uri.startsWith('content://') || file.size > 0) throw new ExportError('write');
    await writeVerified(file, out.bytes);
  } catch {
    throw new ExportError('write');
  }
  return true;
}
