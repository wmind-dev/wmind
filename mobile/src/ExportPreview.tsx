import { useEffect, useMemo, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { Canvas, Group, Image, Picture, Rect } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { BrandingLoader } from './BrandingLoader';
import { Button, useUI } from './ui';
import { fit, pinch, world } from './geometry';
import { formats, ExportError } from './export/file';
import { buildPreview, type GraphicPreview, type GraphicPreviewSource } from './export/preview';
import { exportStrings } from './export/strings';

export type PreviewSession = { source: GraphicPreviewSource; close: () => void };
type Status = { asset: GraphicPreview } | { error: 'dimensions' | 'size' | 'previewFailed' } | null;

export function ExportPreview({ source, close }: PreviewSession) {
  const { s, colors, lang } = useUI();
  const t = exportStrings[lang];
  const [status, show] = useState<Status>(null);
  useEffect(() => {
    const event = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => event.remove();
  }, [close]);
  useEffect(() => {
    let frame = 0;
    const paint = requestAnimationFrame(() => {
      // Render a busy frame before running the bounded export encoder.
      frame = requestAnimationFrame(() => {
        try { show({ asset: buildPreview(source) }); }
        catch (error) {
          const reason = error instanceof ExportError && (error.reason === 'dimensions' || error.reason === 'size')
            ? error.reason : 'previewFailed';
          show({ error: reason });
        }
      });
    });
    return () => { cancelAnimationFrame(paint); cancelAnimationFrame(frame); };
  }, [source]);

  const asset = status && 'asset' in status ? status.asset : null;
  return <View testID="export-preview-screen" accessibilityViewIsModal onAccessibilityEscape={close}
    style={[StyleSheet.absoluteFill, s.page, { zIndex: 2 }]}>
    <View style={[s.row, { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: colors.glass }]}>
      <Button testID="export-preview-back" label={t.previewBack} icon="chevron-left" action={close} />
      <View style={{ flex: 1 }}>
        <Text accessibilityRole="header" style={s.h2}>{t.previewTitle}</Text>
        {!!asset && <Text testID="export-preview-details" style={s.small}>
          {formats[source.options.format][0]} · {asset.width} × {asset.height} · {t[source.options.scope]}
        </Text>}
      </View>
    </View>
    {asset ? <>
      <PreviewCanvas asset={asset} />
      {(asset.transparent || asset.missingImages > 0 || source.options.format === 'svg') &&
        <View style={{ paddingHorizontal: 14, paddingVertical: 6, gap: 3 }}>
          {asset.missingImages > 0 && <Text accessibilityRole="alert" style={[s.small, { color: colors.accent }]}>{t.previewMissing}</Text>}
          {source.options.format === 'svg' && <Text style={s.small}>{t.previewSvg}</Text>}
          {asset.transparent && <Text style={s.small}>{t.previewTransparent}</Text>}
        </View>}
    </> : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 }}>
      {!status ? <>
        <BrandingLoader size="small" label={t.previewing} />
        <Text style={s.body}>{t.previewing}</Text>
      </> : 'error' in status && <Text accessibilityRole="alert" style={s.body}>{t[status.error]}</Text>}
    </View>}
  </View>;
}

// The checkerboard belongs to the viewing layer, never the asset or encoder.
function Checkerboard({ width, height }: { width: number; height: number }) {
  const tile = Math.max(width, height) / 24;
  const squares = useMemo(() => Array.from({ length: Math.ceil(height / tile) }, (_, y) =>
    Array.from({ length: Math.ceil(width / tile) }, (_, x) => ({ x: x * tile, y: y * tile, filled: (x + y) % 2 === 1 }))
      .filter(square => square.filled)).flat(), [width, height, tile]);
  return <>
    <Rect x={0} y={0} width={width} height={height} color="#FAFAFA" />
    {squares.map(({ x, y }) => <Rect key={x + ':' + y} x={x} y={y} width={tile} height={tile} color="#DDE0E4" />)}
  </>;
}

function PreviewCanvas({ asset }: { asset: GraphicPreview }) {
  const { colors, lang, s } = useUI();
  const t = exportStrings[lang];
  const [size, resize] = useState({ width: 0, height: 0 });
  const bounds = useMemo(() => ({ x: 0, y: 0, width: asset.width, height: asset.height }), [asset.width, asset.height]);
  const fitting = useMemo(() => fit(bounds, size), [bounds, size]);
  const camera = useSharedValue(fitting);
  const anchor = useSharedValue({ x: 0, y: 0 });
  const original = useSharedValue(1);
  const pinching = useSharedValue(false);
  const minZoom = fitting.zoom * 0.5;
  useEffect(() => { camera.value = fitting; }, [camera, fitting]);
  const transform = useDerivedValue(() => [
    { translateX: camera.value.x }, { translateY: camera.value.y }, { scale: camera.value.zoom },
  ]);
  const translate = Gesture.Pan().maxPointers(1).minDistance(4).onChange(event => {
    if (!pinching.value && event.numberOfPointers === 1) {
      const v = camera.value;
      camera.value = { ...v, x: v.x + event.changeX, y: v.y + event.changeY };
    }
  });
  const zoom = Gesture.Pinch().onStart(event => {
    pinching.value = true;
    original.value = camera.value.zoom;
    anchor.value = world(camera.value, { x: event.focalX, y: event.focalY });
  }).onUpdate(event => {
    camera.value = pinch(anchor.value, { x: event.focalX, y: event.focalY }, original.value * event.scale, minZoom);
  }).onFinalize(() => { pinching.value = false; });
  function magnify(factor: number) {
    const focal = { x: size.width / 2, y: size.height / 2 };
    const v = camera.value;
    camera.value = pinch(world(v, focal), focal, v.zoom * factor, minZoom);
  }
  return <View style={{ flex: 1, backgroundColor: colors.field }}>
    <GestureDetector gesture={Gesture.Simultaneous(zoom, translate)}>
      <View collapsable={false} style={{ flex: 1 }}
        onLayout={({ nativeEvent: { layout: { width, height } } }) =>
          resize(prev => prev.width === width && prev.height === height ? prev : { width, height })}>
        {!!size.width && !!size.height && <Canvas style={StyleSheet.absoluteFill}>
          <Group transform={transform}>
            <Group clip={bounds}>
              {asset.transparent && <Checkerboard width={asset.width} height={asset.height} />}
              {asset.kind === 'image'
                ? <Image image={asset.image} x={0} y={0} width={asset.width} height={asset.height} fit="fill" />
                : <Picture picture={asset.picture} />}
            </Group>
          </Group>
        </Canvas>}
      </View>
    </GestureDetector>
    <View style={[s.row, s.glass, { gap: 3, position: 'absolute', right: 12, bottom: 12, borderRadius: 23 }]}>
      <Button testID="export-preview-minus" label={t.zoomOut} icon="minus" action={() => magnify(0.8)} />
      <Button testID="export-preview-plus" label={t.zoomIn} icon="plus" action={() => magnify(1.25)} />
      <Button testID="export-preview-fit" label={t.previewFit} icon="maximize" action={() => { camera.value = fitting; }} />
    </View>
  </View>;
}
