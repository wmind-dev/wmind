import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { apkName, type Update } from './updates';
import { InvalidUpdate, prepareApk, type UpdateCache } from './updateDownload';

type Installer = {
  configured(): boolean;
  install(name: string, sha256: string): Promise<'invalid' | 'permission' | 'unavailable' | 'opened'>;
  openPermission(): Promise<void>;
};
export const installer = Platform.OS === 'android' ? requireOptionalNativeModule<Installer>('WmindUpdater') : null;

export function updaterReady() {
  try { return installer?.configured() === true; }
  catch { return false; }
}

// Confine cleanup to our own cache. Never touch a user-chosen folder or document.
let active = false;
export async function downloadUpdate(update: Update, cancel: AbortSignal, progress: (bytes: number) => void) {
  if (active || cancel.aborted || !installer || !apkName.test(update.name)) throw Error('Unavailable');
  const dir = new Directory(Paths.cache, 'wmind-updates');
  dir.create({ idempotent: true });
  const file = new File(dir, update.name);
  const request = new AbortController();
  const abort = () => request.abort();
  const cache: UpdateCache = {
    async readManifest(url, signal) {
      const response = await fetch(url, { signal });
      if (!response.ok) throw Error('Cannot load checksums');
      if (Number(response.headers.get('content-length')) > 4096) throw new InvalidUpdate();
      return response.text();
    },
    async valid(size, digest) {
      return file.exists && file.size === size && await file.digest('SHA-256') === digest;
    },
    clear() { if (file.exists) file.delete(); },
    async download(url, signal, report) {
      await File.downloadFileAsync(url, file, {
        signal, onProgress: ({ bytesWritten, totalBytes }) => {
          if (bytesWritten > update.size || totalBytes > update.size) abort();
          else report(bytesWritten);
        },
      });
    },
  };
  active = true;
  cancel.addEventListener('abort', abort);
  const timer = setTimeout(abort, 5 * 60 * 1000);
  try {
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.name !== update.name && apkName.test(entry.name)) entry.delete();
    }
    return await prepareApk(update, cache, request.signal, progress);
  } finally {
    clearTimeout(timer);
    cancel.removeEventListener('abort', abort);
    active = false;
  }
}
