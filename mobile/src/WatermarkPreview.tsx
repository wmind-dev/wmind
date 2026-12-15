import { useEffect, useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Canvas, Image, Rect } from '@shopify/react-native-skia';
import type { WmindDocument } from '@/editor/model/types';
import type { Watermark } from '@/editor/export/watermark';
import { graphicPlan, type GraphicOptions, type GraphicPlan } from './export/graphics';
import { buildWatermarkThumbnail } from './export/preview';
import { exportStrings } from './export/strings';
import { useUI } from './ui';

type Source = Pick<GraphicOptions, 'format' | 'scope' | 'padding' | 'transparent'> & {
  doc: WmindDocument; sheetId: string; watermark: Watermark;
};
const checks = Array.from({ length: 15 * 9 }, (_, i) => ({ x: (i % 15) * 16, y: Math.floor(i / 15) * 16 }))
  .filter(({ x, y }) => (x / 16 + y / 16) % 2);
type Thumbnail = ReturnType<typeof buildWatermarkThumbnail>;

export function WatermarkPreview({ doc, sheetId, format, scope, padding, transparent, watermark }: Source) {
  const { s, colors, lang } = useUI();
  const t = exportStrings[lang];
  const width = Math.min(240, Math.max(1, useWindowDimensions().width - 64));
  const [asset, display] = useState<Thumbnail | null>();
  const plan = useRef<{ doc: WmindDocument; key: string; value: GraphicPlan }>(undefined);
  const { angle, x, y, opacity } = watermark;
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const key = JSON.stringify([sheetId, format, scope, padding, transparent]);
        if (plan.current?.doc !== doc || plan.current.key !== key) {
          const value = graphicPlan(doc, sheetId, { format, scope, padding, transparent, scale: 0.5 });
          plan.current = { doc, key, value };
        }
        const base = plan.current.value;
        display(buildWatermarkThumbnail({ ...base,
          ctx: { ...base.ctx, watermark: { angle, x, y, opacity, text: base.ctx.brandText } } }));
      } catch { display(null); }
    }, 120);
    return () => clearTimeout(timer);
  }, [doc, sheetId, format, scope, padding, transparent, angle, x, y, opacity]);
  useEffect(() => () => asset?.image.dispose(), [asset]);
  const ratio = asset ? Math.min(width / asset.width, 130 / asset.height) : 1;
  return <View testID="export-watermark-live" style={[s.card, { alignItems: 'center', gap: 6, padding: 8 }]}>
    <Text accessibilityRole="header" style={s.small}>{t.watermarkLive}</Text>
    {asset ? <Canvas accessible={false} style={{ width: asset.width * ratio, height: asset.height * ratio,
      backgroundColor: colors.card, borderRadius: 6, overflow: 'hidden' }}>
      {checks.map(({ x, y }) => <Rect key={x + ':' + y} x={x} y={y} width={16} height={16} color={colors.field} />)}
      <Image image={asset.image} x={0} y={0} width={asset.width * ratio} height={asset.height * ratio} fit="fill" />
    </Canvas> : <Text style={s.small}>{asset === null ? t.previewFailed : t.previewing}</Text>}
  </View>;
}
