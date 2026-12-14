import { trustedDownload, type Update } from './updates';

export class InvalidUpdate extends Error {}

// The workflow writes GNU sha256sum output for the three APKs in this release.
// Reject duplicates and malformed entries rather than guessing which line wins.
export function checksum(update: Update, text: string): string {
  if (!update.manifest || text.length !== update.manifest.size || text.length > 4096) throw new InvalidUpdate();
  const entries = new Map<string, string>();
  for (const line of text.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const row = /^([0-9a-fA-F]{64}) [ *](Wmind-(\d+\.\d+\.\d+)-android-(?:arm64-v8a|armeabi-v7a|release)\.apk)$/.exec(line);
    if (!row || row[3] !== update.version || entries.has(row[2])) throw new InvalidUpdate();
    entries.set(row[2], row[1].toLowerCase());
  }
  const digest = entries.get(update.name);
  if (!digest || (update.digest !== null && update.digest.toLowerCase() !== 'sha256:' + digest)) throw new InvalidUpdate();
  return digest;
}

export type UpdateCache = {
  readManifest(url: string, signal: AbortSignal): Promise<string>;
  valid(size: number, digest: string): Promise<boolean>;
  clear(): void;
  download(url: string, signal: AbortSignal, progress: (bytes: number) => void): Promise<void>;
};

export async function prepareApk(update: Update, cache: UpdateCache, signal: AbortSignal, progress: (bytes: number) => void) {
  const check = () => { if (signal.aborted) throw Error('Cancelled'); };
  check();
  if (!update.manifest || !trustedDownload(update)) throw new InvalidUpdate();
  const digest = checksum(update, await cache.readManifest(update.manifest.url, signal));
  check();
  const ready = await cache.valid(update.size, digest);
  check();
  if (ready) return digest;
  cache.clear();
  try {
    await cache.download(update.url, signal, progress);
    check();
    if (!await cache.valid(update.size, digest)) throw new InvalidUpdate();
    check();
    return digest;
  } catch (error) {
    // On Android cancelled transfers may still leave partial files.
    cache.clear();
    throw error;
  }
}
