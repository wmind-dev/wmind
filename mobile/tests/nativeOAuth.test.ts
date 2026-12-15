import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { CloudClient, type Saved } from '../src/cloud/client';

test('native proof stays on the authenticated server backchannel', async () => {
  let challenge = '';
  let saved: Saved | null = null;
  const hash = (value: string) => createHash('sha256').update(value).digest('base64url');
  const client = new CloudClient({
    platform: 'Android', random: async size => new Uint8Array(size).fill(27), oauthDigest: async value => hash(value),
    send: async (url, init) => {
      assert.equal(new URL(url).origin, 'https://fixture.example');
      assert.equal(init.redirect, 'error');
      const request = JSON.parse(init.body ?? '{}');
      if (url.endsWith('/start')) {
        assert.equal(request.verifier, undefined);
        assert.equal(request.userCode, undefined);
        challenge = request.challenge;
        return Response.json({ data: { attemptId: 'test_attempt_123456789', userCode: 'ABCDEFG2', expiresIn: 300, authorizationUrl: 'https://fixture.example/api/v1/auth/oauth/native/open?attempt=test_attempt_123456789' } });
      }
      if (url.endsWith('/exchange')) {
        assert.equal(hash(request.verifier), challenge);
        assert.equal(request.userCode, undefined);
        return Response.json({ data: request.code ? { status: 'success', session: { user: {
          uid: '01JX0000000000000000000001', username: 'fixture' }, refreshToken: 'x'.repeat(43), accessToken: 'fixture', expiresIn: 900 } } : { status: 'mfa' } });
      }
      return Response.json({ data: { available: true, nativeAvailable: url.endsWith('/google') } });
    },
  }, { read: async () => saved, write: async value => { saved = value; } });
  assert.deepEqual(await client.oauthProviders('https://fixture.example'), ['google']);
  const pairing = await client.beginOAuth('https://fixture.example', 'google');
  assert.equal(pairing.userCode, 'ABCDEFG2');
  assert.equal(client.openOAuth('https://fixture.example'),
    'https://fixture.example/api/v1/auth/oauth/native/open?attempt=test_attempt_123456789');
  await assert.rejects(client.finishOAuth('https://other.example'));
  assert.equal(await client.finishOAuth('https://fixture.example'), 'mfa');
  assert.equal(saved, null);
  assert.equal(await client.finishOAuth('https://fixture.example', '111111'), 'success');
  assert.equal(client.identity()?.username, 'fixture');
  await assert.rejects(client.finishOAuth('https://fixture.example', '111111'));
});
