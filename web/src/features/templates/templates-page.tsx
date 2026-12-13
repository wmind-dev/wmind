import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { TextField } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { PageHeader } from '@/components/ui/panel';
import { templateApi, type TemplateSummary } from '@/lib/api/templates';
import { TemplateLibrary } from './template-library';
import { useTemplateCreate } from './use-template-create';
import { templateKeys } from './queries';

export function TemplatesPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const create = useTemplateCreate();

  const [renaming, setRenaming] = useState<TemplateSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: templateKeys.root });
  };

  const rename = useMutation({
    mutationFn: (input: { uid: string; name: string }) => templateApi.rename(input.uid, input.name),
    onSuccess: () => {
      toast.success(t('templates.renamed'));
      setRenaming(null);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const remove = useMutation({
    mutationFn: (uid: string) => templateApi.remove(uid),
    onSuccess: () => {
      toast.success(t('templates.deleted'));
      setDeleting(null);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <div className="space-y-5">
      <PageHeader title={t('templates.title')} />
      <TemplateLibrary create={create} mineActions={(item) => (
        <>
          <Button size="sm" variant="ghost" disabled={create.busy}
            onClick={() => { setRenaming(item); setRenameValue(item.name); }}>
            <Icon name="pencil" className="size-3.5" />
            {t('templates.actions.rename')}
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" disabled={create.busy} onClick={() => setDeleting(item)}>
            <Icon name="trash" className="size-3.5" />
            {t('templates.actions.delete')}
          </Button>
        </>
      )} />

      {/* ── 改名 ─────────────────────────────────────────────────── */}
      <Modal
        open={renaming !== null}
        title={t('templates.rename.title')}
        onClose={() => setRenaming(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setRenaming(null)} disabled={rename.isPending}>
              {t('common.cancel')}
            </Button>
            <Button loading={rename.isPending}
              onClick={() => {
                if (renaming) rename.mutate({ uid: renaming.uid, name: renameValue });
              }}
              disabled={rename.isPending || renameValue.trim() === ''}
            >
              {rename.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('templates.rename.label')}
          value={renameValue}
          autoFocus
          onChange={(event) => setRenameValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && renaming && renameValue.trim() !== '') {
              rename.mutate({ uid: renaming.uid, name: renameValue });
            }
          }}
        />
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        title={t('templates.deleteConfirm.title')}
        description={t('templates.deleteConfirm.body')}
        confirmLabel={t('templates.actions.delete')}
        cancelLabel={t('common.cancel')}
        destructive
        pending={remove.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.uid);
        }}
      />
    </div>
  );
}
