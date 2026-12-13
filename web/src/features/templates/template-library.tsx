import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { LoadingImage } from '@/components/ui/loading-image';
import { LoadingState } from '@/components/ui/loading-state';
import { Modal } from '@/components/ui/modal';
import { EmptyState } from '@/components/ui/panel';
import { useSiteConfig } from '@/features/site/use-site-config';
import { templateApi, type TemplateSummary } from '@/lib/api/templates';
import { cn } from '@/lib/utils';
import {
  asStructureClass, BUILTIN_TEMPLATES, TEMPLATE_CATEGORIES, templateSearchText, type BuiltinTemplate,
} from './builtin';
import { TemplatePreview } from './preview';
import { templateKeys } from './queries';
import { TemplateCard, TemplatePlaceholder } from './template-card';
import type { useTemplateCreate } from './use-template-create';

const TABS = ['all', ...TEMPLATE_CATEGORIES, 'user'] as const;
type Tab = typeof TABS[number];

interface LibraryProps {
  create: ReturnType<typeof useTemplateCreate>;
  compact?: boolean;
  mineActions?: (item: TemplateSummary) => ReactNode;
}

/** 新建对话框和模板管理页共用的浏览入口。 */
export function TemplateLibrary({ create, compact, mineActions }: LibraryProps) {
  const { t } = useTranslation();
  const { config, isLoading } = useSiteConfig();
  const [tab, setTab] = useState<Tab>('all');
  const [keyword, setKeyword] = useState('');
  const [preview, setPreview] = useState<BuiltinTemplate | null>(null);
  const [actualSize, setActualSize] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [tab, keyword]);

  const mine = useQuery({
    queryKey: templateKeys.list(),
    queryFn: templateApi.list,
    enabled: !isLoading && config.userTemplateEnabled,
    retry: false,
  });

  const index = useMemo(() => BUILTIN_TEMPLATES.map((def) => ({
    def, text: templateSearchText(def, t),
  })), [t]);
  const query = keyword.trim().toLowerCase();
  const words = query.split(/\s+/);
  const matches = (text: string) => words.every((word) => text.includes(word));
  const builtins = index.filter(({ def, text }) =>
    (tab === 'all' || tab === def.category) && matches(text));
  const includeMine = tab === 'all' || tab === 'user';
  const personal = includeMine && config.userTemplateEnabled
    ? (mine.data ?? []).filter((item) => matches(item.name.toLowerCase()))
    : [];
  const grid = cn('grid gap-3 sm:grid-cols-2', !compact && 'lg:grid-cols-3 xl:grid-cols-4');
  const showMine = includeMine && (
    config.userTemplateEnabled
      ? !query || personal.length > 0 || !mine.isSuccess
      : tab === 'user' || !query
  );

  const failure = create.error && (
    <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{create.error}</p>
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label={t('templates.picker.category')} className="flex flex-wrap gap-1">
          {TABS.map((key, i) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key}
              id={`${panelId}-${key}`} aria-controls={panelId} tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}
              onKeyDown={(event) => {
                const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[event.key];
                if (next === undefined) return;
                event.preventDefault();
                const target = TABS[(next + TABS.length) % TABS.length]!;
                setTab(target);
                document.getElementById(`${panelId}-${target}`)?.focus();
              }}
              className={cn('rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                tab === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
            >
              {t(`templates.tab.${key}`)}
            </button>
          ))}
        </div>
        <div className="relative min-w-0 grow basis-44 sm:ml-auto sm:max-w-64">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={keyword} onChange={(event) => setKeyword(event.target.value)}
            placeholder={t('templates.picker.search')} aria-label={t('templates.picker.search')}
            className="h-9 px-9 text-sm" />
          {keyword && (
            <Button variant="ghost" size="icon" className="absolute right-0 top-0 size-9"
              aria-label={t('common.reset')} onClick={() => setKeyword('')}>
              <Icon name="x" className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {!preview && failure}
      <div ref={panel} role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${tab}`}
        className={cn('space-y-5', compact && 'h-[min(46vh,28rem)] overflow-y-auto pr-1')}>
        {builtins.length > 0 && (
          <section className={grid}>
            {builtins.map(({ def }) => (
              <TemplateCard
                key={def.uid} title={t(def.nameKey)} disabled={create.busy}
                structure={'diagram' in def ? undefined : t(`editor.structures.${def.structure}`)}
                onPick={() => create.pick(def)}
                onPreview={() => { create.clearError(); setPreview(def); setActualSize(false); }}
                preview={<TemplatePreview def={def} />}
              />
            ))}
          </section>
        )}
        {!showMine && builtins.length === 0 && <EmptyState icon="search" title={t('templates.picker.noMatch')} />}
        {showMine && (
          <section className="space-y-3">
            {tab === 'all' && personal.length > 0 && (
              <h2 className="text-sm font-medium">
                {t('templates.section.mine')}
                <span className="ml-2 text-xs text-muted-foreground">
                  {t('templates.section.mineHint', { count: personal.length })}
                </span>
              </h2>
            )}
            {!config.userTemplateEnabled ? (
              <EmptyState icon="lock" title={t('templates.disabled.title')} description={t('templates.disabled.body')} />
            ) : mine.isPending ? (
              <LoadingState small className="min-h-32" />
            ) : mine.isError ? (
              <EmptyState icon="alert" title={t('templates.error')}
                action={<Button size="sm" variant="outline" onClick={() => void mine.refetch()}>{t('common.retry')}</Button>} />
            ) : personal.length === 0 ? (
              <EmptyState icon="waypoints" title={t('templates.empty.title')} description={t('templates.picker.emptyMineHint')} />
            ) : (
              <div className={grid}>
                {personal.map((item) => (
                  <TemplateCard
                    key={item.uid} title={item.name} structure={t(`editor.structures.${asStructureClass(item.structure)}`)}
                    disabled={create.busy} onPick={() => create.pick(item)} actions={mineActions?.(item)}
                    preview={item.thumbnailUrl ? (
                      <LoadingImage src={item.thumbnailUrl} alt="" containerClassName="h-36 w-full" className="size-full object-contain" />
                    ) : <TemplatePlaceholder height={144} />}
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {preview && (
        <Modal open title={t(preview.nameKey)} size="xl" onClose={() => { create.clearError(); setPreview(null); }} dismissible={!create.busy}
          footer={
            <>
              <Button size="sm" variant="outline" onClick={() => setActualSize(!actualSize)}>
                <Icon name={actualSize ? 'maximize' : 'zoom-in'} className="size-4" />
                {actualSize ? t('templates.actions.fit') : t('templates.actions.actualSize')}
              </Button>
              <Button size="sm" loading={create.busy} onClick={() => create.pick(preview)}>
                {t('templates.actions.create')}
              </Button>
            </>
          }
        >
          {failure}
          <TemplatePreview def={preview} expanded actualSize={actualSize} />
        </Modal>
      )}
    </div>
  );
}
