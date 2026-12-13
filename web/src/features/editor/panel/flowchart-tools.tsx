import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { flowStyle, type FlowShape } from '@/editor/model/flowchart';
import type { ShapeClass } from '@/editor/model/types';
import { Field, Section, SelectField } from './controls';

const shapes: FlowShape[] = ['capsule', 'rect', 'diamond', 'parallelogram'];

function FlowGlyph({ shape }: { shape: FlowShape }) {
  const { fill, borderColor } = flowStyle(shape);
  return (
    <svg aria-hidden="true" viewBox="0 0 30 24" className="h-5 w-6 shrink-0" fill={fill ?? 'none'} stroke={borderColor} strokeWidth="1.6">
      {shape === 'diamond' ? <path d="M15 2 28 12 15 22 2 12Z" />
        : shape === 'parallelogram' ? <path d="M7 4H28L23 20H2Z" />
        : <rect x="2" y="4" width="26" height="16" rx={shape === 'capsule' ? 8 : 0} />}
    </svg>
  );
}

interface FlowchartToolsProps {
  selection: number;
  shape: ShapeClass;
  onAdd: (shape: FlowShape, label: string) => void;
  onShape: (shape: FlowShape) => void;
  onConnect: () => void;
}

export function FlowchartTools({ selection, shape, onAdd, onShape, onConnect }: FlowchartToolsProps) {
  const { t } = useTranslation();
  const choices = shapes.map(value => ({ value, label: t(`editor.flow.${value}`) }));
  return (
    <Section title={t('editor.flow.title')}>
      <div className="grid grid-cols-2 gap-1.5">
        {choices.map(({ value, label }) => (
          <Button key={value} variant="outline" size="sm" className="justify-start gap-1 px-1.5 text-xs"
            aria-label={t('editor.flow.add', { label })} disabled={selection > 1} onClick={() => onAdd(value, label)}>
            <FlowGlyph shape={value} />
            <span className="truncate">{label}</span>
          </Button>
        ))}
      </div>
      <Button size="sm" variant="secondary" className="h-8 text-xs" disabled={selection !== 2} onClick={onConnect}>
        <Icon name="relationship" className="size-4" />{t('editor.flow.connect')}
      </Button>
      <p className="text-xs leading-relaxed text-muted-foreground">{t('editor.flow.hint')}</p>
      {selection === 1 ? (
        <Field label={t('editor.flow.type')}>
          <SelectField label={t('editor.flow.type')} value={shape as FlowShape} options={choices} onChange={onShape} />
        </Field>
      ) : null}
    </Section>
  );
}
