import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Panel } from '@/components/ui/panel';
import type { SettingsMap } from '@/lib/api/types';
import { durationUnits, largestUnit, SESSION_PLATFORMS, SESSION_TOKENS, sessionKey, showSessionPlatform, type DurationUnit } from './session-policy';

function DurationInput({ label, seconds, change, error }: {
  label: string; seconds: number; change: (seconds: number) => void; error?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [preferred, setPreferred] = useState<DurationUnit>();
  const unit = preferred ?? largestUnit(seconds);
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(6rem,1fr)] gap-2">
        <Input id={id} type="number" inputMode="numeric" step={1} value={seconds === 0 ? '' : seconds / durationUnits[unit]}
          onChange={(event) => {
            setPreferred(unit);
            const count = event.currentTarget.valueAsNumber;
            change(Number.isNaN(count) ? 0 : count * durationUnits[unit]);
          }} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined} />
        <Select value={unit} onChange={(value) => setPreferred(value as DurationUnit)} aria-label={t('admin.settings.sessionPolicy.unit', { label })}
          options={(Object.keys(durationUnits) as DurationUnit[]).map((value) => ({
            value, label: t(`admin.settings.sessionPolicy.${value}`),
            disabled: seconds % durationUnits[value] !== 0,
          }))} />
      </div>
      {error && <p id={id + '-error'} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function SessionPolicyPanel({ initial, draft, errors, set }: {
  initial: SettingsMap; draft: SettingsMap; errors: Record<string, string>; set: (key: string, value: number) => void;
}) {
  const { t } = useTranslation();
  const platforms = SESSION_PLATFORMS.filter((platform) => showSessionPlatform(initial, platform));
  const policy = (key: string, opts?: { label: string }) => t(`admin.settings.sessionPolicy.${key}`, opts);
  if (!platforms.length) return null;
  return (
    <Panel title={policy('title')}>
      <p className="text-sm text-muted-foreground">{policy('hint')}</p>
      <p className="mt-2 text-sm text-muted-foreground">{policy('unitsHint')}</p>
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {platforms.map((platform) => (
          <fieldset className="min-w-0 space-y-3 rounded-xl border border-border p-4" key={platform}>
            <legend className="px-1 text-sm font-semibold">{policy(platform)}</legend>
            {SESSION_TOKENS.map((token) => {
              const key = sessionKey(platform, token);
              return <DurationInput key={key} label={policy(token)} seconds={Number(draft[key] ?? initial[key])}
                change={(value) => set(key, value)} error={errors[key]} />;
            })}
          </fieldset>
        ))}
      </div>
    </Panel>
  );
}
