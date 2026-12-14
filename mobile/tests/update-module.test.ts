import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = 'modules/wmind-updater/android/src/main/';
test('Expo autolinks the local installer only into Android builds', () => {
  const resolve = (platform: string) => {
    const raw = execFileSync(process.execPath, [require.resolve('expo/bin/autolinking'),
      'resolve', '--platform', platform, '--json'], { encoding: 'utf8' });
    return JSON.parse(raw).modules.find((m: { packageName: string }) => m.packageName === 'wmind-updater');
  };
  assert.equal(resolve('android')?.projects[0].modules[0].classifier, 'app.wmind.updater.WmindUpdaterModule');
  assert.equal(resolve('ios'), undefined);
  const manifest = readFileSync(root + 'AndroidManifest.xml', 'utf8');
  assert.deepEqual([...manifest.matchAll(/<uses-permission android:name="([^"]+)"/g)].map(m => m[1]),
    ['android.permission.REQUEST_INSTALL_PACKAGES']);
  const blocked: string[] = require('../app.json').expo.android.blockedPermissions;
  for (const permission of ['READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE']) {
    assert.ok(blocked.includes('android.permission.' + permission));
  }
});

test('the Android updater pins the exact production APK certificate from the signing workflow', () => {
  const workflow = readFileSync('../.github/workflows/mobile-build.yml', 'utf8');
  const pin = workflow.match(/CERT_SHA256: ([a-f0-9]{64})\s/)?.[1];
  assert.ok(pin);
  const source = readFileSync(root + 'java/app/wmind/updater/WmindUpdaterModule.kt', 'utf8');
  assert.equal(source.match(/releaseCert = "([a-f0-9]{64})"/)?.[1], pin);
});
