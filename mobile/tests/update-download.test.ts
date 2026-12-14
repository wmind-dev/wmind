import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { findUpdate, type Update } from '../src/updates';
import { checksum, prepareApk, type UpdateCache } from '../src/updateDownload';

const tag = 'mobile-v1.4.1';
const prefix = 'https://github.com/woliubang256/wmind/releases/download/' + tag + '/';
const arm64 = 'Wmind-1.4.1-android-arm64-v8a.apk';
const other = 'Wmind-1.4.1-android-armeabi-v7a.apk';
const apk = Buffer.from('signed package placeholder for hash tests');
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const sha = hash(apk);
const sums = sha + '  ' + arm64 + '\n' + 'b'.repeat(64) + '  ' + other + '\n';
function asset(name: string, size: number) {
  return { state: 'uploaded', name, size, browser_download_url: prefix + name };
}
const binary = { ...asset(arm64, apk.length), digest: 'sha256:' + sha };
const manifest = asset('SHA256SUMS', sums.length);
function release(pkg: object = binary, listing: object = manifest) {
  return findUpdate([{ tag_name: tag, body: '## 修复\r\n- 分享导图', draft: false, prerelease: false,
    assets: [pkg, listing] }], '1.4.0', ['arm64-v8a']);
}
const item = release()!;

test('a release keeps notes, exact APK filename, size and trusted checksum URL', () => {
  assert.equal(item.notes, '## 修复\n- 分享导图');
  assert.equal(item.name, arm64);
  assert.equal(item.size, apk.length);
  assert.equal(item.manifest?.url, prefix + 'SHA256SUMS');
  assert.equal(checksum(item, sums), sha);
  assert.equal(checksum(item, sums.replace(sha, sha.toUpperCase())), sha);
  assert.equal(release({ ...binary, size: Number.NaN }), null);
  assert.equal(release({ ...binary, size: 2 ** 31 }), null);
  assert.equal(release({ ...binary, browser_download_url: prefix.replace('https:', 'http:') + arm64 }), null);
  assert.equal(release(asset(other, apk.length)), null);
  for (const listing of [{ ...manifest, state: 'starter' }, { ...manifest, size: 999999 },
    { ...manifest, browser_download_url: prefix + 'SHA256SUMS?next=evil' },
    { ...manifest, browser_download_url: prefix.replace('https:', 'http:') + 'SHA256SUMS' },
    { ...manifest, browser_download_url: prefix.replace('mobile-v1.4.1', 'mobile-v1.4.0') + 'SHA256SUMS' },
    { ...manifest, browser_download_url: 'https://example.org/SHA256SUMS' }]) {
    assert.equal(release(binary, listing)?.manifest, null);
  }
});

test('reject wrong size, other ABI, duplicate lines, traversal, invalid digest or disagreement with asset metadata', () => {
  assert.throws(() => checksum(item, sums.trimEnd()));
  for (const text of [sums.replace(arm64, other), sums + sums, sums + 'bad\n', sums.replace(arm64, '../' + arm64),
    sums.replace(sha, 'f'.repeat(64)), sums.replace(sha, 'g'.repeat(64)), sums.replace(arm64, arm64.replace('1.4.1', '1.4.2'))]) {
    const update = release(binary, { ...manifest, size: text.length })!;
    assert.throws(() => checksum(update, text));
  }
  assert.throws(() => checksum(release({ ...binary, digest: 'sha1:' + sha })!, sums));
});

function fixture(bytes = apk) {
  const events: string[] = [];
  let cached: Buffer | undefined;
  const cache: UpdateCache = {
    async readManifest(url) { events.push('sums'); assert.equal(url, prefix + 'SHA256SUMS'); return sums; },
    async valid(size, digest) { return cached?.length === size && hash(cached) === digest; },
    clear() { cached = undefined; events.push('clear'); },
    async download(url, signal, progress) {
      assert.equal(url, prefix + arm64);
      events.push('apk');
      cached = bytes;
      progress(bytes.length);
    },
  };
  return { cache, events, data: () => cached };
}
function run(update: Update, cache: UpdateCache, controller = new AbortController()) {
  return prepareApk(update, cache, controller.signal, () => {});
}

test('verify actual bytes before handoff, reuse a verified cache, clean damage and allow retry', async () => {
  const f = fixture();
  assert.equal(await run(item, f.cache), sha);
  assert.equal(await run(item, f.cache), sha);
  assert.equal(f.events.filter(e => e === 'apk').length, 1);
  for (const data of [Buffer.alloc(apk.length), apk.subarray(1), Buffer.concat([apk, apk])]) {
    const bad = fixture(data);
    await assert.rejects(run(item, bad.cache));
    assert.equal(bad.data(), undefined);
  }
  const failing = fixture();
  const retry = failing.cache.download;
  failing.cache.download = async () => { throw Error('network'); };
  await assert.rejects(run(item, failing.cache));
  assert.equal(await run(item, { ...failing.cache, download: retry }), sha);
});

test('abort before transfer or during an uncooperative download cannot leave installable state', async () => {
  const early = new AbortController();
  early.abort();
  const f = fixture();
  await assert.rejects(run(item, f.cache, early));
  assert.equal(f.events.length, 0);
  const during = new AbortController();
  await assert.rejects(prepareApk(item, f.cache, during.signal, () => during.abort()));
  assert.equal(f.data(), undefined);
});

test('missing or untrusted manifest never starts an APK transfer', async () => {
  const f = fixture();
  await assert.rejects(run({ ...item, manifest: null }, f.cache));
  await assert.rejects(run({ ...item, manifest: { ...item.manifest!, url: 'https://example.org/SHA256SUMS' } }, f.cache));
  await assert.rejects(run({ ...item, url: item.url.replace('https:', 'http:') }, f.cache));
  assert.equal(f.events.length, 0);
  await assert.rejects(run(item, { ...f.cache, readManifest: async () => '<html>not a manifest</html>' }));
  assert.ok(!f.events.includes('apk'));
});
