import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/input';
import { desktopOAuth, type DesktopOAuthProvider } from '@/lib/desktop';

export function DesktopOAuth({ serverUrl, connected }: { serverUrl: string; connected: () => void }) {
  const { t } = useTranslation();
  const [providers, showProviders] = useState<DesktopOAuthProvider[]>([]);
  const [pair, showPair] = useState('');
  const [checkCode, showCode] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const active = useRef(false);
  const mounted = useRef(false);
  const sending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) void desktopOAuth('cancel').catch(() => {});
    };
  }, []);
  async function run(task: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true; setBusy(true); setNotice('');
    try { await task(); }
    catch { if (mounted.current) setNotice(t('desktopOAuth.failed')); }
    finally { sending.current = false; if (mounted.current) setBusy(false); }
  }
  const names = { google: 'Google', linuxdo: 'Linux DO' };
  return <div className="space-y-2 border-t pt-3">
    {!pair && <>
      <Button type="button" variant="outline" disabled={busy || !serverUrl.trim()} onClick={() => void run(async () => {
        const result = await desktopOAuth<unknown>('providers', { serverUrl });
        const allowed = Array.isArray(result) ? result.filter((name): name is DesktopOAuthProvider => name === 'google' || name === 'linuxdo') : [];
        if (!mounted.current) return;
        showProviders(allowed);
        if (!allowed.length) setNotice(t('desktopOAuth.none'));
      })}>{t('desktopOAuth.check')}</Button>
      <div className="flex flex-wrap gap-2">
        {providers.map(provider => <Button key={provider} type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
          active.current = true;
          const value = await desktopOAuth<{ userCode: string }>('start', { serverUrl, provider });
          if (mounted.current && /^[A-Z2-7]{8}$/.test(value.userCode)) showPair(value.userCode);
        })}>{t('desktopOAuth.continue', { provider: names[provider] })}</Button>)}
      </div>
    </>}
    {pair && <>
      <p className="text-sm">{t('desktopOAuth.pair')}</p>
      <p className="select-all font-mono text-lg" aria-label={pair.split('').join(' ')}>{pair}</p>
      {checkCode && <TextField label={t('twoFactor.code')} value={code} maxLength={80} autoComplete="one-time-code"
        onChange={e => setCode(e.target.value)} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => {
          await desktopOAuth('open');
        })}>{t('desktopOAuth.browser')}</Button>
        <Button type="button" disabled={busy || (checkCode && !code.trim())} onClick={() => void run(async () => {
          const response = await desktopOAuth<{ status: 'pending' | 'mfa' | 'success' }>('finish', checkCode ? { code: code.trim() } : {});
          if (!mounted.current) return;
          if (response.status === 'success') { active.current = false; setCode(''); connected(); }
          else if (response.status === 'mfa') showCode(true);
          else setNotice(t('desktopOAuth.wait'));
        })}>{t('desktopOAuth.finish')}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(async () => {
          await desktopOAuth('cancel');
          active.current = false; showPair(''); showCode(false); setCode('');
        })}>{t('common.cancel')}</Button>
      </div>
    </>}
    {providers.length > 0 && !checkCode && <p className="text-xs text-muted-foreground">{t('auth.oauthLinkFirst')}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </div>;
}
