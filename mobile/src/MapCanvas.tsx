import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Picture, RoundedRect } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Point } from '@/editor/layout/types';
import { fit, hit, centered, pinch, world, type Scene } from './geometry';
import { useUI } from './ui';
import { record } from './render';

interface Props {
  scene: Scene;
  selected: string;
  fitKey: number;
  focusKey: number;
  onSelect: (id: string | null, edit: boolean) => void;
  movable: boolean;
  onMove: (delta: Point) => void;
}

export function MapCanvas({ scene, selected, fitKey, focusKey, onSelect, movable, onMove }: Props) {
  const { colors } = useUI();
  const [size, resize] = useState({ width: 0, height: 0 });
  const picture = useMemo(() => record(scene), [scene]);
  const selectedBox = scene.layout.boxes.get(selected);
  const camera = useSharedValue({ x: 0, y: 0, zoom: 1 });
  const anchor = useSharedValue({ x: 0, y: 0 });
  const original = useSharedValue(1);
  const pinching = useSharedValue(false);
  const dragging = useSharedValue(false);
  const delta = useSharedValue({ x: 0, y: 0 });
  const minZoom = Math.min(0.1, fit(scene.bounds, size).zoom);

  // Fitting only on demand preserves the viewport across unrelated edits.
  useEffect(() => {
    if (size.width && size.height) camera.value = fit(scene.bounds, size);
  }, [fitKey, size]);
  useEffect(() => {
    if (!selectedBox || !size.width || !size.height) return;
    const v = camera.value;
    const b = selectedBox;
    const outside = b.x * v.zoom + v.x < 0 || b.y * v.zoom + v.y < 0 ||
      (b.x + b.width) * v.zoom + v.x > size.width || (b.y + b.height) * v.zoom + v.y > size.height;
    if (outside || v.zoom < 0.55) camera.value = centered(b, size, Math.max(v.zoom, 0.95));
  }, [selected, focusKey]);

  const transform = useDerivedValue(() => [
    { translateX: camera.value.x }, { translateY: camera.value.y }, { scale: camera.value.zoom },
  ]);
  const stroke = useDerivedValue(() => Math.min(6, 2.3 / camera.value.zoom));
  const offset = useDerivedValue(() => [{ translateX: delta.value.x }, { translateY: delta.value.y }]);
  const tap = (p: Point, zoom: number, edit: boolean) => onSelect(hit(scene.layout, p, zoom), edit);
  const single = Gesture.Tap().onEnd((event, ok) => {
    if (ok) scheduleOnRN(tap, world(camera.value, event), camera.value.zoom, false);
  });
  const double = Gesture.Tap().numberOfTaps(2).maxDelay(250).onEnd((event, ok) => {
    if (ok) scheduleOnRN(tap, world(camera.value, event), camera.value.zoom, true);
  });
  const pan = Gesture.Pan().minDistance(5).onBegin(event => {
    const p = world(camera.value, event);
    dragging.value = movable && !!selectedBox && p.x >= selectedBox.x && p.x <= selectedBox.x + selectedBox.width
      && p.y >= selectedBox.y && p.y <= selectedBox.y + selectedBox.height;
  }).onChange(event => {
    if (pinching.value || event.numberOfPointers > 1) {
      dragging.value = false;
      delta.value = { x: 0, y: 0 };
      return;
    }
    const v = camera.value;
    if (dragging.value) {
      delta.value = { x: event.translationX / v.zoom, y: event.translationY / v.zoom };
    } else {
      camera.value = { ...v, x: v.x + event.changeX, y: v.y + event.changeY };
    }
  }).onFinalize((_, ok) => {
    if (ok && dragging.value && !pinching.value) scheduleOnRN(onMove, delta.value);
    dragging.value = false;
    delta.value = { x: 0, y: 0 };
  });
  const zoom = Gesture.Pinch().onStart(event => {
    dragging.value = false;
    pinching.value = true;
    original.value = camera.value.zoom;
    anchor.value = world(camera.value, { x: event.focalX, y: event.focalY });
  }).onUpdate(event => {
    camera.value = pinch(anchor.value, { x: event.focalX, y: event.focalY }, original.value * event.scale, minZoom);
  }).onFinalize(() => { pinching.value = false; });

  return <GestureDetector gesture={Gesture.Simultaneous(zoom, pan, Gesture.Exclusive(double, single))}>
    <View collapsable={false} style={{ flex: 1, backgroundColor: scene.background }}
      onLayout={({ nativeEvent: { layout: { width, height } } }) =>
        resize(prev => prev.width === width && prev.height === height ? prev : { width, height })}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Group transform={transform}>
          <Picture picture={picture} />
          {selectedBox && <Group transform={offset}>
            <RoundedRect x={selectedBox.x - 4} y={selectedBox.y - 4} width={selectedBox.width + 8}
              height={selectedBox.height + 8} r={10} color={colors.accent} style="stroke" strokeWidth={stroke} />
          </Group>}
        </Group>
      </Canvas>
    </View>
  </GestureDetector>;
}
