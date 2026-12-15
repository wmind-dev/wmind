import { WatermarkPreview } from './WatermarkPreview';
import { DEFAULT_WATERMARK, normalizeWatermark, WATERMARK_LIMITS, type Watermark } from '@/editor/export/watermark';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Switch, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import type { WmindDocument } from '@/editor/model/types';
import { BrandButton, Button, Panel, useResponsive, useUI } from './ui';
import type { PreviewSession } from './ExportPreview';
import type { GraphicPreviewSource } from './export/preview';
import { BrandingLoader } from './BrandingLoader';
import { documentFile, ExportError, formats, type ExportFile, type Format, type Scope } from './export/file';
import { graphicPlan, type GraphicOptions } from './export/graphics';
import { rasterFile } from './export/raster';
import { svgFile } from './export/svg';
import { saveCopy, shareFile } from './export/native';
import { exportStrings } from './export/strings';

type Props = { doc: WmindDocument; sheetId: string; onPreview: (next: PreviewSession | null) => void };
type Destination = 'save' | 'share';

export function ExportButton(props: Props) {
  const { colors, lang } = useUI();
  const [open, setOpen] = useState(false);
  return <>
    <Button icon="share" label={exportStrings[lang].title} action={() => setOpen(true)} color={colors.accent} testID="export-open" />
    {open && <ExportPanel {...props} close={() => setOpen(false)} />}
  </>;
}

function ExportPanel({ doc, sheetId, onPreview, close }: Props & { close: () => void }) {
  const { s, colors, lang } = useUI();
  const t = exportStrings[lang];
  const { compact, wide } = useResponsive();
  const [format, choose] = useState<Format>('wmind');
  const [scope, sheets] = useState<Scope>('current');
  const [scale, resize] = useState<GraphicOptions['scale']>(2);
  const [padding, pad] = useState<GraphicOptions['padding']>(40);
  const [transparent, alpha] = useState(false);
  const [tiled, setTiled] = useState(false);
  const [draft, setDraft] = useState({ angle: '-30', x: '180', y: '94', opacity: '18' });
  const watermark = tiled ? normalizeWatermark(Object.fromEntries(Object.entries(draft).map(([key, value]) =>
    [key, value === '' || value === '-' ? DEFAULT_WATERMARK[key as keyof Watermark] : Number(value)])) as Watermark) : undefined;
  const [busy, working] = useState(false);
  const [notice, notify] = useState('');
  const [pending, review] = useState<{ file: ExportFile; destination: Destination }>();
  const [optionsVisible, displayOptions] = useState(true);
  const preview = useRef<GraphicPreviewSource | null>(null);
  const locked = useRef(false);
  const active = useRef(true);
  const graphic = format === 'png' || format === 'jpeg' || format === 'pdf' || format === 'svg';
  const ios = Platform.OS === 'ios';
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { review(undefined); notify(''); }, [doc, sheetId, format, scope, scale, transparent, padding, lang, tiled, draft]);

  function startPreview() {
    if (locked.current || preview.current || !graphic) return;
    preview.current = { doc, sheetId, options: { format, scope, scale, padding, transparent, watermark } };
    displayOptions(false);
  }
  function panelDismissed() {
    const source = preview.current;
    if (!source || !active.current) return;
    onPreview({ source, close: () => {
      if (preview.current !== source) return;
      preview.current = null;
      onPreview(null);
      displayOptions(true);
    } });
  }

  function makeFile() {
    if (format === 'wmind' || format === 'md' || format === 'opml' || format === 'xmind')
      return documentFile(doc, sheetId, format, lang, scope);
    const plan = graphicPlan(doc, sheetId, { format, scope, scale, padding, transparent, watermark });
    return format === 'svg' ? svgFile(doc, plan) : rasterFile(doc, format, plan);
  }

  async function deliver(destination: Destination, confirmed?: ExportFile) {
    if (locked.current) return;
    locked.current = true;
    working(true);
    notify('');
    let fallback: 'render' | 'write' = 'render';
    try {
      // Let the pressed state render before the CPU-bound layout and encoding.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!active.current) return;
      const file = confirmed ?? makeFile();
      if (!confirmed && file.missingImages) {
        review({ file, destination });
        return;
      }
      review(undefined);
      fallback = 'write';
      if (destination === 'save') {
        const saved = await saveCopy(file);
        if (saved && active.current) notify(t.ready);
      } else {
        await shareFile(file, t.title, ios);
        // Dismissal can mean cancellation. Never claim the recipient received it.
        if (active.current) close();
      }
    } catch (err) {
      if (active.current) notify(t[err instanceof ExportError ? err.reason : fallback]);
    } finally {
      locked.current = false;
      if (active.current) working(false);
    }
  }

  function option(id: string, label: string, selected: boolean, action: () => void) {
    return <Pressable key={id} testID={'export-' + id} accessibilityRole="radio" accessibilityState={{ selected, disabled: busy }}
      accessibilityLabel={label} onPress={action} disabled={busy}
      style={({ pressed }) => [s.row, { flexGrow: 1, flexShrink: 1, minHeight: 44, paddingVertical: 9, paddingHorizontal: compact ? 9 : wide ? 18 : 13,
        justifyContent: 'center', gap: 6, borderRadius: 17, backgroundColor: pressed ? colors.pressed : selected ? colors.tint : colors.field }]}>
      {selected && <Feather name="check" size={16} color={colors.accent} />}
      <Text style={[s.body, { flexShrink: 1, textAlign: 'center', color: selected ? colors.accent : colors.ink }]}>{label}</Text>
    </Pressable>;
  }

  const row = [s.row, { flexWrap: 'wrap' as const, gap: 7 }];
  return <Panel title={t.title} visible={optionsVisible} onDismiss={panelDismissed} close={close} canClose={() => !locked.current}>
    {busy && <View style={[s.row, { gap: 10, justifyContent: 'center', padding: 10 }]}>
      <BrandingLoader size="small" label={t.busy} />
      <Text style={s.body}>{t.busy}</Text>
    </View>}
    {pending ? <>
      <Text accessibilityRole="alert" style={s.body}>{t.missing}</Text>
      <Text style={s.small}>{pending.file.name}</Text>
      <BrandButton label={t.proceed} disabled={busy} testID="export-proceed"
        action={() => void deliver(pending.destination, pending.file)} />
      <Pressable disabled={busy} accessibilityRole="button" onPress={() => review(undefined)} style={{ padding: 12 }}>
        <Text style={[s.body, { textAlign: 'center', color: colors.accent }]}>{t.retry}</Text>
      </Pressable>
    </> : <>
      <View style={row}>
        {(Object.keys(formats) as Format[]).map(key => option(key, formats[key][0], key === format, () => choose(key)))}
      </View>
      <Text style={s.small}>{graphic ? [t.graphic, format === 'svg' || format === 'pdf' ? t[format] : ''].join(' ').trim() : t[format]}</Text>
      {(format === 'xmind' || graphic) && doc.sheets.length > 1 && <View style={row} accessibilityLabel={t.sheets}>
        {(['current', 'all'] as const).map(key => option(key, t[key], key === scope, () => sheets(key)))}
      </View>}
      {graphic && <>
        <Text style={s.small}>{t.scale}</Text>
        <View style={row}>{([0.5, 1, 2, 3] as const).map(n => option('scale-' + n, n + '×', n === scale, () => resize(n)))}</View>
        <Text style={s.small}>{t.padding}</Text>
        <View style={row}>{([24, 40, 80] as const).map(n => option('pad-' + n, n + ' px', n === padding, () => pad(n)))}</View>
        {(format === 'png' || format === 'svg') && <View style={s.row}>
          <Text style={[s.body, { flex: 1 }]}>{t.transparent}</Text>
          <Switch testID="export-transparent" accessibilityLabel={t.transparent} value={transparent} disabled={busy} onValueChange={alpha}
            trackColor={{ false: colors.muted, true: colors.brand }} />
        </View>}
        <View style={[s.row, { minHeight: 44, gap: 10 }]}>
          <Text style={[s.body, { flex: 1 }]}>{t.watermark}</Text>
          <Switch testID="export-watermark" accessibilityLabel={t.watermark} value={tiled} disabled={busy} onValueChange={setTiled} />
        </View>
        {watermark && (['angle', 'x', 'y', 'opacity'] as const).map(key => (
          <View key={key} style={[s.row, { minHeight: 44, gap: 8 }]}>
            <Text style={[s.small, { flex: 1 }]}>{t[key]} ({WATERMARK_LIMITS[key].join('–')})</Text>
            <TextInput testID={'export-watermark-' + key} accessibilityLabel={t[key]}
              style={[s.input, { minWidth: 72, paddingVertical: 8 }]} editable={!busy} value={draft[key]}
              keyboardType={key === 'angle' ? 'numbers-and-punctuation' : 'number-pad'} maxLength={4}
              onChangeText={value => { if (/^-?\d*$/.test(value)) setDraft(previous => ({ ...previous, [key]: value })); }}
              onEndEditing={() => setDraft(previous => ({ ...previous, [key]: String(watermark[key]) }))} />
          </View>
        ))}
        {watermark && optionsVisible && !busy && <WatermarkPreview doc={doc} sheetId={sheetId}
          format={format} scope={scope} padding={padding} transparent={transparent} watermark={watermark} />}
        <Pressable testID="export-preview" accessibilityRole="button" accessibilityState={{ disabled: busy }}
          disabled={busy} onPress={startPreview} style={[s.row, { minHeight: 46, justifyContent: 'center',
            borderRadius: 20, gap: 8, backgroundColor: colors.tint, opacity: busy ? 0.5 : 1 }]}>
          <Feather name="eye" size={19} color={colors.accent} />
          <Text style={[s.body, { color: colors.accent }]}>{t.preview}</Text>
        </Pressable>
      </>}
      {!!notice && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[s.small, { color: notice === t.ready ? colors.accent : colors.red }]}>{notice}</Text>}
      <BrandButton label={ios ? t.files : t.share} icon="share" disabled={busy} testID="export-share"
        action={() => void deliver('share')} />
      {!ios && <Pressable testID="export-save" accessibilityRole="button" disabled={busy} style={[s.row,
        { borderRadius: 24, justifyContent: 'center', minHeight: 48, gap: 8, padding: 12, backgroundColor: colors.field }]}
        onPress={() => void deliver('save')}>
        <Feather name="folder" size={19} color={colors.ink} />
        <Text style={[s.body, { flexShrink: 1 }]}>{t.save}</Text>
      </Pressable>}
    </>}
  </Panel>;
}
