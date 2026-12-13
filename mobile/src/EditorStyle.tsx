import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { changeTopicShapeCommand, resetStyleCommand, updateStyleCommand } from '@/editor/commands/style';
import type { EditorCommand } from '@/editor/commands/types';
import type { ComputedStyle, ShapeClass, Style } from '@/editor/model/types';
import { editorStrings, shared } from './editorStrings';
import { Panel, useUI, type Icon } from './ui';

type Props = { label: string; active?: boolean; disabled?: boolean; onPress: () => void; icon?: Icon; testID?: string };
export function Chip({ label, active, disabled, onPress, icon, testID }: Props) {
  const { s, colors } = useUI();
  const color = active ? colors.accent : colors.ink;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: !!active, disabled: !!disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [s.row, { borderRadius: 16, paddingHorizontal: 12,
      gap: 7, minHeight: 44, backgroundColor: active ? colors.tint : colors.field, opacity: disabled ? 0.38 : pressed ? 0.65 : 1,
      borderWidth: 1, borderColor: active ? colors.accent : 'transparent' }]}>
    {icon && <Feather name={icon} color={color} size={17} />}
    <Text style={[s.body, { color, fontSize: 14, flexShrink: 1 }]}>{label}</Text>
  </Pressable>;
}

export function Wrap({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>{children}</View>;
}

export function Choices<T extends string | number>({ title, items, value, label = String, choose }: {
  title?: string; items: readonly T[]; value?: T; label?: (key: T) => string; choose: (key: T) => void;
}) {
  const { s } = useUI();
  return <>{title && <Text style={s.small}>{title}</Text>}<Wrap>{items.map(item =>
    <Chip key={item} label={label(item)} active={item === value} onPress={() => choose(item)} />)}</Wrap></>;
}

const colorset = ['#20283C','#566580','#FFFFFF','#FFF0CE','#F7CED6','#DBE8FF','#CFF4D9','#D32F2F','#F56628','#DE8D00','#168056','#0068DB','#8043BC','#932669'];
function Swatches({ title, value, choose }: { title: string; value?: string | null; choose: (value: string | undefined) => void }) {
  const { s, colors, lang } = useUI();
  return <>
    <Text style={s.small}>{title}</Text>
    <Wrap>
      {colorset.map(color => <Pressable key={color} accessibilityLabel={title + ' ' + color} accessibilityRole="button"
        accessibilityState={{ selected: value?.toUpperCase() === color }} onPress={() => choose(color)}
        style={{ width: 43, height: 43, borderRadius: 22, padding: 4, borderWidth: 2,
          borderColor: value?.toUpperCase() === color ? colors.ink : 'transparent' }}>
        <View style={{ flex: 1, borderWidth: 1, borderColor: colors.hairline, backgroundColor: color, borderRadius: 20 }} />
      </Pressable>)}
      <Chip label={editorStrings[lang].auto} onPress={() => choose(undefined)} />
    </Wrap>
  </>;
}

type Patch = (change: Partial<Style>) => void;
export function LineStyle({ style, patch, relationship = false }: { style: Partial<Style>; patch: Patch; relationship?: boolean }) {
  const { lang } = useUI();
  const field = (name: string) => shared(lang, 'panel.style.' + name);
  const ends = ['none', 'arrow', 'dot'] as const;
  const endLabel = (v: string) => shared(lang, 'panel.ends.' + v);
  return <>
    <Choices title={field('lineStyle')} items={['straight', 'curve', 'elbow', 'none'] as const} value={style.lineStyle}
      label={v => shared(lang, 'panel.lines.' + v)} choose={lineStyle => patch({ lineStyle })} />
    {relationship && <Choices title={shared(lang, 'annotation.linePattern')} items={['solid','dash','dot'] as const}
      value={style.borderStyle === 'none' ? undefined : style.borderStyle} label={v => shared(lang, 'panel.borders.' + v)}
      choose={borderStyle => patch({ borderStyle })} />}
    <Choices title={field('lineWidth')} items={[1,2,3,4,6]} value={style.lineWidth} choose={lineWidth => patch({ lineWidth })} />
    {relationship && <Choices title={editorStrings[lang].lineStart} items={ends} value={style.lineStart} label={endLabel}
      choose={lineStart => patch({ lineStart })} />}
    <Choices title={field('lineEnd')} items={ends} value={style.lineEnd} label={endLabel} choose={lineEnd => patch({ lineEnd })} />
    <Swatches title={field('lineColor')} value={style.lineColor} choose={lineColor => patch({ lineColor })} />
  </>;
}

const shapes: ShapeClass[] = ['rounded-rect','rect','capsule','ellipse','circle','diamond','hexagon','parallelogram','underline','none'];
export function CanvasShape({ current, dispatch }: { current?: ShapeClass; dispatch: (c: EditorCommand) => void }) {
  const { lang } = useUI();
  const t = editorStrings[lang];
  return <Choices title={t.canvasShape} items={['inherit', ...shapes] as const} value={current ?? 'inherit'}
    label={v => v === 'inherit' ? t.inherited : shared(lang,'panel.shapes.' + v)}
    choose={shape => dispatch(changeTopicShapeCommand(shape === 'inherit' ? undefined : shape))} />;
}

export function FormatPanel({ ids, computed, lockedShape, flow, canBranch, dispatch, close }: {
  ids: string[]; computed: ComputedStyle; lockedShape: boolean; flow: boolean; canBranch: boolean;
  dispatch: (cmd: EditorCommand) => void; close: () => void;
}) {
  const { lang } = useUI();
  const t = editorStrings[lang];
  const [tab, setTab] = useState('textSection');
  const field = (name: string) => shared(lang, 'panel.style.' + name);
  const patch: Patch = change => dispatch(updateStyleCommand(ids, change));
  const style = ids.length === 1 ? computed : undefined;
  return <Panel title={t.format + (ids.length > 1 ? ' · ' + ids.length : '')} close={close}>
    <Choices items={['textSection','fillSection',...(canBranch ? ['branchSection'] : [])]} value={tab} label={field} choose={setTab} />
    {tab === 'textSection' && <>
      <Wrap>
        <Chip label={field('bold')} icon="bold" active={(style?.fontWeight ?? 0) >= 600}
          onPress={() => patch({ fontWeight: (style?.fontWeight ?? 0) >= 600 ? 400 : 700 })} />
        <Chip label={field('italic')} icon="italic" active={style?.fontStyle === 'italic'}
          onPress={() => patch({ fontStyle: style?.fontStyle === 'italic' ? 'normal' : 'italic' })} />
        <Chip label={field('underline')} icon="underline" active={style?.textDecoration === 'underline'}
          onPress={() => patch({ textDecoration: style?.textDecoration === 'underline' ? 'none' : 'underline' })} />
        <Chip label={field('strike')} active={style?.textDecoration === 'line-through'}
          onPress={() => patch({ textDecoration: style?.textDecoration === 'line-through' ? 'none' : 'line-through' })} />
        <Chip label={t.normal} onPress={() => patch({ fontWeight: 400, fontStyle: 'normal', textDecoration: 'none' })} />
      </Wrap>
      <Choices title={field('fontSize')} items={[10,12,14,16,18,20,24,28,32,40]} value={style?.fontSize} choose={fontSize => patch({ fontSize })} />
      <Choices title={field('align')} items={['left','center','right'] as const} value={style?.textAlign} label={v => t[v]}
        choose={textAlign => patch({ textAlign })} />
      <Swatches title={field('textColor')} value={style?.textColor} choose={textColor => patch({ textColor })} />
      <Choices title={field('width')} items={[0,96,144,192,256,320]} value={style?.autoWidth ? 0 : style?.width}
        label={v => v ? String(v) : t.auto} choose={width => patch(width ? { autoWidth: false, width } : { autoWidth: true })} />
    </>}
    {tab === 'fillSection' && <>
      {!lockedShape && <Choices title={field('shape')} items={flow ? ['capsule','rect','diamond','parallelogram'] : shapes}
        value={style?.shape} label={v => shared(lang, 'panel.shapes.' + v)} choose={shape => patch({ shape })} />}
      <Swatches title={field('fill')} value={style?.fill} choose={fill => patch({ fill, fillPattern: fill ? 'solid' : undefined })} />
      <Wrap><Chip label={shared(lang, 'panel.borders.none') + ' · ' + field('fill')} onPress={() => patch({ fill: null, fillPattern: 'none' })} /></Wrap>
      <Choices title={field('borderStyle')} items={['solid','dash','dot','none'] as const} value={style?.borderStyle}
        label={v => shared(lang, 'panel.borders.' + v)} choose={borderStyle => patch({ borderStyle, ...(borderStyle !== 'none' && !style?.borderWidth ? { borderWidth: 1 } : {}) })} />
      <Choices title={field('borderWidth')} items={[0,1,2,3,4,6]} value={style?.borderWidth} choose={borderWidth => patch({ borderWidth })} />
      <Swatches title={field('borderColor')} value={style?.borderColor} choose={borderColor => patch({ borderColor })} />
    </>}
    {tab === 'branchSection' && <LineStyle style={style ?? {}} patch={patch} />}
    <Wrap><Chip icon="rotate-ccw" label={field('reset')} onPress={() => dispatch(resetStyleCommand(ids))} /></Wrap>
  </Panel>;
}
