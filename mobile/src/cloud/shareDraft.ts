import type { OwnedLinkUpdate, OwnedShareLink } from './ownedLinks';

export function linkStatus(link: OwnedShareLink, now = Date.now()) {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && Date.parse(link.expiresAt) <= now) return 'expiredLink';
  return 'active';
}

export function editShare(link: OwnedShareLink) {
  return { protect: link.hasPassword, password: '', days: '', allowDownload: link.allowDownload, showNotes: link.showNotes };
}

// A blank field always means "unchanged". In particular a legacy hash with
// no recoverable password must survive unrelated edits, as must the exact expiry.
export function shareChanges(link: OwnedShareLink, draft: ReturnType<typeof editShare>) {
  const patch: OwnedLinkUpdate = {};
  if (link.revokedAt) return { error: 'revoked' } as const;
  if (draft.protect && (draft.password || !link.hasPassword)) {
    const length = [...draft.password].length;
    if (length < 4 || length > 64 || draft.password !== draft.password.trim() ||
      new TextEncoder().encode(draft.password).length > 72) return { error: 'shareInvalid' } as const;
    patch.password = draft.password;
  } else if (!draft.protect && link.hasPassword) patch.password = null;
  if (draft.days !== '') {
    if (!/^(0|[1-9]\d{0,3})$/.test(draft.days) || Number(draft.days) > 3650) return { error: 'badDays' } as const;
    patch.expiresInDays = Number(draft.days);
  }
  if (draft.allowDownload !== link.allowDownload) patch.allowDownload = draft.allowDownload;
  if (draft.showNotes !== link.showNotes) patch.showNotes = draft.showNotes;
  return { patch } as const;
}
