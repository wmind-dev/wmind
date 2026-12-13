/**
 * 模板卡片外壳。
 *
 * 选择对话框与「模板」页两处都用它，因为两处的差异只在**预览来源**
 * （内置模板实时渲染 / 用户模板缩略图）与**有没有行内操作**（改名、删除）。
 * 复制一份卡片样式迟早会在圆角、悬停色或禁用态上分叉。
 */

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/utils';

export interface TemplateCardProps {
  title: string;
  structure?: string;
  onPreview?: () => void;
  /** 预览区内容。高度由调用方给，卡片不猜。 */
  preview: ReactNode;
  disabled?: boolean;
  onPick: () => void;
  /** 行内操作（改名 / 删除）。有它就说明这是「我的模板」。 */
  actions?: ReactNode;
}

export function TemplateCard({ title, structure, preview, disabled, onPick, onPreview, actions }: TemplateCardProps) {
  const { t } = useTranslation();

  return (
    <div className="group relative min-w-0 rounded-2xl border border-border/70 bg-card p-2.5 transition-colors hover:border-primary/60">
      <button
        type="button" disabled={disabled} onClick={onPick}
        aria-label={t('templates.actions.use', { title })}
        className="block w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        <div className="overflow-hidden rounded-xl bg-muted/40">{preview}</div>
        <div className="mt-2.5 flex items-center justify-between gap-2 px-1 pb-0.5">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{title}</span>
            {structure && structure !== title ? (
              <span className="block truncate text-xs text-muted-foreground">{structure}</span>
            ) : null}
          </span>
          <span className="shrink-0 rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary group-hover:bg-primary group-hover:text-primary-foreground">
            {t('templates.actions.create')}
          </span>
        </div>
      </button>
      {onPreview ? (
        <Button variant="outline" size="icon" className="absolute right-3 top-3 size-8 bg-background/90"
          onClick={onPreview} disabled={disabled} aria-label={t('templates.actions.preview', { title })}
          title={t('templates.actions.preview', { title })}>
          <Icon name="maximize" className="size-4" />
        </Button>
      ) : null}
      {actions ? <div className="mt-1 flex items-center justify-end gap-1">{actions}</div> : null}
    </div>
  );
}

/** 没有缩略图时的占位。 */
export function TemplatePlaceholder({ height }: { height: number }) {
  return (
    <div className="grid place-items-center" style={{ height }}>
      <Icon name="waypoints" className={cn('size-6 text-muted-foreground/50')} />
    </div>
  );
}
