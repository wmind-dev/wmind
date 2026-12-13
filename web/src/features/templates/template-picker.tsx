import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Modal } from '@/components/ui/modal';
import { TemplateLibrary } from './template-library';
import { useTemplateCreate } from './use-template-create';

export interface TemplatePickerProps {
  open: boolean;
  onClose: () => void;
  onCreateBlank?: () => void;
}

export function TemplatePicker({ open, onClose, onCreateBlank }: TemplatePickerProps) {
  const { t } = useTranslation();
  const create = useTemplateCreate({ beforeNavigate: onClose });
  const close = () => {
    create.clearError();
    onClose();
  };

  return (
    <Modal
      open={open}
      title={t('templates.picker.title')}
      size="lg"
      onClose={close}
      dismissible={!create.busy}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close} disabled={create.busy}>
            {t('common.cancel')}
          </Button>
          {onCreateBlank ? (
            <Button size="sm" onClick={onCreateBlank} disabled={create.busy}>
              <Icon name="file-plus" className="size-4" />
              {t('templates.picker.blank')}
            </Button>
          ) : null}
        </>
      }
    >
      {open && <TemplateLibrary create={create} compact />}
    </Modal>
  );
}
