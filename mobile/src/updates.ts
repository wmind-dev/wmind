const owner = 'woliubang256/wmind';
const endpoint = 'https://api.github.com/repos/' + owner + '/releases?per_page=100';
const valid = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const partList = (v: string) => v.split('.').map(Number);
type Asset = { url: string; size: number };
export type Update = Asset & {
  version: string; name: string; notes: string; digest: string | null; manifest: Asset | null;
};
type JsonObject = Record<string, unknown>;
const record = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null;

const releaseRoot = (version: string) => 'https://github.com/' + owner + '/releases/download/mobile-v' + version + '/';
export const apkName = /^Wmind-(\d+\.\d+\.\d+)-android-(arm64-v8a|armeabi-v7a|release)\.apk$/;

export function trustedDownload(update: Update) {
  const prefix = releaseRoot(update.version);
  return valid.test(update.version) && apkName.exec(update.name)?.[1] === update.version &&
    update.url === prefix + update.name && update.manifest?.url === prefix + 'SHA256SUMS';
}

function uploaded(assets: unknown[], name: string, prefix: string, maximum: number) {
  const matching = assets.filter(record).filter(a => a.name === name);
  if (matching.length !== 1) return null;
  const { state, browser_download_url: url, size, digest } = matching[0];
  if (state !== 'uploaded' || url !== prefix + name || typeof size !== 'number' ||
    !Number.isSafeInteger(size) || size <= 0 || size > maximum) return null;
  return { url, size, digest: digest == null ? null : typeof digest === 'string' ? digest : 'invalid' };
}

function newer(candidate: string, current: string) {
  if (!valid.test(candidate) || !valid.test(current)) return false;
  const a = partList(candidate), b = partList(current);
  if (![...a, ...b].every(Number.isSafeInteger)) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// The repository also hosts unrelated desktop/server releases. Never trust arbitrary
// asset URLs and never fall back to /latest, workflow artifacts, drafts or prereleases.
type Architectures = readonly string[] | null;
export function findUpdate(releases: unknown, version: string, architectures: Architectures = null): Update | null {
  // Android lists its preferred ABI first. If the matching split isn't ready, choose universal
  // instead of changing the install's bitness. Nothing about the device is sent to GitHub.
  const abi = architectures?.[0];
  const suffixes = abi === 'arm64-v8a' || abi === 'armeabi-v7a' ? [abi, 'release'] : ['release'];
  if (!Array.isArray(releases)) throw Error('Invalid release response');
  let best: Update | null = null;
  for (const row of releases) {
    if (!record(row) || row.draft !== false || row.prerelease !== false || typeof row.tag_name !== 'string'
        || !row.tag_name.startsWith('mobile-v') || !Array.isArray(row.assets)) continue;
    const next = row.tag_name.slice(8);
    if (!newer(next, best?.version ?? version)) continue;
    const prefix = releaseRoot(next);
    for (const suffix of suffixes) {
      const name = 'Wmind-' + next + '-android-' + suffix + '.apk';
      const apk = uploaded(row.assets, name, prefix, 256 * 1024 * 1024);
      if (!apk) continue;
      const notes = typeof row.body === 'string' ? row.body.slice(0, 12000).replace(/\r\n?/g, '\n').trim() : '';
      best = { ...apk, version: next, name, notes, manifest: uploaded(row.assets, 'SHA256SUMS', prefix, 4096) };
      break;
    }
  }
  return best;
}

export const period = 6 * 60 * 60 * 1000;

type Fetcher = (url: string, options: { signal: AbortSignal; headers: Record<string, string> }) =>
  Promise<{ ok: boolean; json(): Promise<unknown> }>;

export function updateChecker(version: string, fetcher: Fetcher = fetch, now = Date.now, timeout = 8500,
  architectures: Architectures = null) {
  let checked = -Infinity;
  let inFlight: Promise<Update | null> | undefined;
  let previous: Update | null = null;
  return (manual = false) => {
    if (inFlight) return inFlight;
    if (!manual && now() - checked >= 0 && now() - checked < period) return Promise.resolve(previous);
    checked = now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    inFlight = (async () => {
      const response = await fetcher(endpoint, {
        signal: controller.signal, headers: { Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw Error('Release endpoint unavailable');
      previous = findUpdate(await response.json(), version, architectures);
      return previous;
    })().catch(e => {
      checked = now() - period + 15 * 60 * 1000;
      throw e;
    }).finally(() => { clearTimeout(timer); inFlight = undefined; });
    return inFlight;
  };
}
