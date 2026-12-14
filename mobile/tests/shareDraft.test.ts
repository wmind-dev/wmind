import test from 'node:test';
import assert from 'node:assert/strict';
import { editShare, linkStatus, shareChanges } from '../src/cloud/shareDraft';
import { shareText } from '../src/cloud/shareText';
import type { OwnedShareLink } from '../src/cloud/ownedLinks';

const link: OwnedShareLink = {
  uid: 'share', mapUid: 'map', mapTitle: 'Demo', url: 'https://example.test/s/link',
  hasPassword: true, password: null, allowDownload: false, showNotes: true,
  createdAt: '2025-01-01T00:00:00Z', expiresAt: '2026-05-04T12:34:56Z', revokedAt: null,
  viewCount: 0, lastViewedAt: null,
};
const draft = editShare(link);

test('mobile share editor updates only touched fields, preserving an old password and exact expiry', () => {
  assert.deepEqual(shareChanges(link, draft), { patch: {} });
  assert.deepEqual(shareChanges(link, { ...draft, showNotes: false }), { patch: { showNotes: false } });
  assert.deepEqual(shareChanges(link, { ...draft, protect: false }), { patch: { password: null } });
  assert.deepEqual(shareChanges(link, { ...draft, password: '访问密码', days: '0' }),
    { patch: { password: '访问密码', expiresInDays: 0 } });
  assert.deepEqual(shareChanges(link, { ...draft, days: '3650', allowDownload: true }),
    { patch: { expiresInDays: 3650, allowDownload: true } });
  assert.equal(editShare({ ...link, password: 'old-password' }).password, '');
});

test('share editor rejects unsafe truncation, invalid days and missing new password', () => {
  for (const days of [' ', '-1', '01', '00', '1.5', '3651', '10x']) {
    assert.equal(shareChanges(link, { ...draft, days }).error, 'badDays');
  }
  for (const password of ['abc', ' abcd', 'abcd ', 'a'.repeat(65), '密'.repeat(25)]) {
    assert.equal(shareChanges(link, { ...draft, password }).error, 'shareInvalid');
  }
  assert.equal(shareChanges({ ...link, hasPassword: false }, draft).error, 'shareInvalid');
});

test('expiry is exclusive, revocation wins, and both languages include every operation', () => {
  const end = Date.parse(link.expiresAt!);
  assert.equal(linkStatus(link, end - 1), 'active');
  assert.equal(linkStatus(link, end), 'expiredLink');
  assert.equal(linkStatus({ ...link, expiresAt: null }, end), 'active');
  const revoked = { ...link, revokedAt: link.createdAt };
  assert.equal(linkStatus(revoked, end), 'revoked');
  assert.equal(shareChanges(revoked, draft).error, 'revoked');
  assert.deepEqual(Object.keys(shareText.en).sort(), Object.keys(shareText.zh).sort());
});
