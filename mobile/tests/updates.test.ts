import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { findUpdate, period, updateChecker } from '../src/updates';

function release(version: string) {
  const tag = 'mobile-v' + version;
  const name = 'Wmind-' + version + '-android-release.apk';
  const url = 'https://github.com/wmind-dev/wmind/releases/download/' + tag + '/' + name;
  return { tag_name: tag, draft: false, prerelease: false,
    assets: [{ name, size: 94000000, state: 'uploaded', browser_download_url: url }] };
}
test('version comes from root VERSION; CI build number cannot be invalid or overflow', () => {
  const config = require('../app.json').expo;
  const load = require('../app.config.js');
  const prior = process.env.WMIND_BUILD_NUMBER;
  try {
    assert.equal(config.version, undefined);
    assert.equal(require('../package.json').version, undefined);
    for (const invalid of ['0', '-1', '2100000001', '1.2', 'no']) {
      process.env.WMIND_BUILD_NUMBER = invalid;
      assert.throws(() => load({ config }));
    }
    process.env.WMIND_BUILD_NUMBER = '314';
    const actual = load({ config });
    assert.equal(actual.version, readFileSync('../VERSION', 'utf8').trim());
    assert.equal(actual.android.package, 'app.wmind.mobile');
    assert.equal(actual.android.versionCode, 314);
    assert.equal(actual.ios.buildNumber, '314');
  } finally {
    if (prior === undefined) delete process.env.WMIND_BUILD_NUMBER;
    else process.env.WMIND_BUILD_NUMBER = prior;
  }
});

test('accept only a higher stable release and an exact uploaded APK from this repository', () => {
  const item = release('1.4.0');
  const bad = (props: object) => ({ ...item, assets: [{ ...item.assets[0], ...props }] });
  assert.equal(findUpdate([], '1.3.0'), null);
  assert.equal(findUpdate([release('1.3.0'), release('1.2.99'),
    { ...item, draft: true }, { ...item, prerelease: true }, { ...item, tag_name: 'v9.0.0' },
    { ...item, assets: [] }, release('10.0.0-rc.1'), release('0.010.0'),
    bad({ state: 'starter' }), bad({ size: 0 }), bad({ name: 'desktop.apk' }),
    bad({ browser_download_url: 'https://github.com/other/wmind/releases/download/mobile-v1.4.0/' + item.assets[0].name }),
    null, {}], '1.3.0'), null);
  const result = findUpdate([release('1.9.0'), release('1.10.0'), item], '1.3.0');
  assert.equal(result?.version, '1.10.0');
  assert.equal(result?.url, release('1.10.0').assets[0].browser_download_url);
  assert.equal(result?.manifest, null);
});

test('startup/foreground checks are throttled and manual taps coalesce', async () => {
  let calls = 0, clock = 0;
  const check = updateChecker('1.3.0', async url => {
    assert.equal(url, 'https://api.github.com/repos/wmind-dev/wmind/releases?per_page=100');
    calls++;
    return { ok: true, json: async () => [release('1.3.1')] };
  }, () => clock);
  await Promise.all([check(), check(), check(true)]);
  assert.equal(calls, 1);
  clock = period - 1;
  assert.equal((await check())?.version, '1.3.1');
  assert.equal(calls, 1);
  clock = period;
  await check();
  await check(true);
  assert.equal(calls, 3);
});

test('offline and timeout leave the last result alone, allowing manual retry', async () => {
  let calls = 0;
  const check = updateChecker('1.3.0', async (_, { signal }) => {
    calls++;
    if (calls === 1) return { ok: true, json: async () => [release('1.4.0')] };
    if (calls === 2) return { ok: false, json: async () => null };
    return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(Error('timeout'))));
  }, () => 0, 12);
  await check();
  await assert.rejects(check(true), /unavailable/);
  assert.equal((await check())?.version, '1.4.0');
  await assert.rejects(check(true), /timeout/);
});

test('Android release chooses the exact uploaded split for the device, else a compatible universal APK', async () => {
  const row = release('1.6.0');
  const universal = row.assets[0];
  const split = (abi: string) => ({ ...universal, name: universal.name.replace('release.apk', abi + '.apk'),
    browser_download_url: universal.browser_download_url.replace('release.apk', abi + '.apk') });
  const arm64 = split('arm64-v8a'), arm = split('armeabi-v7a');
  row.assets = [universal, arm, arm64];
  const chosen = (abis: string[] | null) => findUpdate([row], '1.3.0', abis)?.url;
  assert.equal(chosen(['arm64-v8a', 'armeabi-v7a']), arm64.browser_download_url);
  assert.equal(chosen(['armeabi-v7a']), arm.browser_download_url);
  assert.equal(chosen(['x86_64', 'x86']), universal.browser_download_url);
  assert.equal(chosen(null), universal.browser_download_url);
  assert.equal(chosen([]), universal.browser_download_url);
  row.assets = [arm64];
  assert.equal(chosen(['armeabi-v7a']), undefined);
  assert.equal(chosen(null), undefined);
  row.assets = [{ ...arm64, state: 'starter' }, arm, universal];
  assert.equal(chosen(['arm64-v8a', 'armeabi-v7a']), universal.browser_download_url);
  row.assets = [{ ...arm64, browser_download_url: 'https://invalid.example/arm64-v8a.apk' }, universal];
  assert.equal(chosen(['arm64-v8a']), universal.browser_download_url);
  row.assets = [universal, arm64];
  const check = updateChecker('1.3.0', async (url, opts) => {
    assert.equal(url, 'https://api.github.com/repos/wmind-dev/wmind/releases?per_page=100');
    assert.ok(!JSON.stringify(opts).includes('arm64'));
    return { ok: true, json: async () => [row, release('1.5.0')] };
  }, Date.now, 1000, ['arm64-v8a']);
  assert.equal((await check())?.url, arm64.browser_download_url);
});

test('updates reject both previous repository URLs even when GitHub redirects them', () => {
  const canonical = release('1.3.3');
  for (const owner of ['getwmind', 'woliubang256']) {
    const alternate = { ...canonical, assets: canonical.assets.map(asset => ({
    ...asset, browser_download_url: asset.browser_download_url.replace('wmind-dev/', owner + '/'),
  })) };
    assert.equal(findUpdate([alternate], '1.3.2'), null);
  }
  assert.equal(findUpdate([canonical], '1.3.2')?.url, canonical.assets[0].browser_download_url);
});
