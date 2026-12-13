import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Picture, RoundedRect } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Point } from '@/editor/layout/types';
import type { Sheet } from '@/editor/model/types';
import { dropTarget, selectionBox, touchAt, viewportOnResize, type Tap, type Drag } from './editorInteraction';
import { fit, centered, pinch, world, type Scene } from './geometry';
import { useUI } from './ui';
import { record } from './render';

interface Props {
  scene: Scene;
  sheet: Sheet;
  selected: string[];
  reading: boolean;
  fitKey: number;
  focusKey: number;
  onSelect: (target: Tap | null, edit: boolean) => void;
  movable: boolean;
  onMove: (drag: Drag) => void;
}

export function MapCanvas({ scene, sheet, selected, reading, fitKey, focusKey, onSelect, movable, onMove }: Props) {
  const { colors } = useUI();
  const [size, resize] = useState({ width: 0, height: 0 });
  const picture = useMemo(() => record(scene), [scene]);
  const first = selected[0];
  const selectedBox = selectionBox(scene,first);
  const boxes = useMemo(() => selected.flatMap(id => {
    const rect = selectionBox(scene,id);
    return rect ? [{ id, x:rect.x, y:rect.y, width:rect.width, height:rect.height }] : [];
  }), [scene, selected]);
  const [target, preview] = useState<{ x:number; y:number; width:number; height:number }>();
  const previous = useRef({ size, fitKey });
  const dragId = useSharedValue('');
  const lastPreview = useSharedValue(0);
  function showTarget(d: Drag | null) {
    const drop = d && dropTarget(scene, sheet, selected, d);
    const b = drop?.targetId && scene.layout.boxes.get(drop.targetId);
    if (!drop || !b) { preview(undefined); return; }
    preview({ x:b.x, y:b.y + (drop.mode === 'after' ? b.height : 0), width:b.width, height:drop.mode === 'child' ? b.height : 2 });
  }
  const camera = useSharedValue({ x: 0, y: 0, zoom: 1 });
  const anchor = useSharedValue({ x: 0, y: 0 });
  const original = useSharedValue(1);
  const pinching = useSharedValue(false);
  const blockTap = useSharedValue(false);
  const dragging = useSharedValue(false);
  const delta = useSharedValue({ x: 0, y: 0 });
  const minZoom = Math.min(0.1, fit(scene.bounds, size).zoom);

  // Fitting only on demand preserves the viewport across unrelated edits.
  useEffect(() => {
    if (!size.width || !size.height) return;
    const before = previous.current;
    camera.value = before.fitKey !== fitKey || !before.size.width ? fit(scene.bounds, size)
      : viewportOnResize(camera.value, before.size, size);
    previous.current = { size, fitKey };
  }, [fitKey, size]);
  useEffect(() => {
    if (!selectedBox || !size.width || !size.height) return;
    const v = camera.value;
    const b = selectedBox;
    const outside = b.x * v.zoom + v.x < 0 || b.y * v.zoom + v.y < 0 ||
      (b.x + b.width) * v.zoom + v.x > size.width || (b.y + b.height) * v.zoom + v.y > size.height;
    if (outside || v.zoom < 0.55) camera.value = centered(b, size, Math.max(v.zoom, 0.95));
  }, [first, focusKey]);

  const transform = useDerivedValue(() => [
    { translateX: camera.value.x }, { translateY: camera.value.y }, { scale: camera.value.zoom },
  ]);
  const stroke = useDerivedValue(() => Math.min(6, 2.3 / camera.value.zoom));
  const offset = useDerivedValue(() => [{ translateX: delta.value.x }, { translateY: delta.value.y }]);
  const tap = (p: Point, zoom: number, edit: boolean) => onSelect(touchAt(scene, p, zoom), edit);
  const single = Gesture.Tap().maxDistance(6).onEnd((event, ok) => {
    if (ok && !pinching.value && !blockTap.value) scheduleOnRN(tap, world(camera.value, event), camera.value.zoom, false);
  });
  const double = Gesture.Tap().maxDistance(6).numberOfTaps(2).maxDelay(250).onEnd((event, ok) => {
    if (ok && !pinching.value && !blockTap.value) scheduleOnRN(tap, world(camera.value, event), camera.value.zoom, true);
  });
  const pan = Gesture.Pan().minDistance(6).onTouchesDown(event => {
    if (event.numberOfTouches === 1) blockTap.value = false;
    if (event.numberOfTouches > 1) {
      blockTap.value = true;
      dragging.value = false;
      delta.value = {x:0,y:0};
      scheduleOnRN(showTarget,null);
    }
  }).onBegin(event => {
    const p = world(camera.value, event);
    const grabbed = movable && boxes.find(b => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
    dragging.value = !!grabbed && event.numberOfPointers === 1;
    dragId.value = grabbed ? grabbed.id : '';
  }).onStart(() => { blockTap.value = true; }).onChange(event => {
    if (pinching.value || event.numberOfPointers > 1) {
      dragging.value = false;
      delta.value = { x: 0, y: 0 };
      return;
    }
    const v = camera.value;
    if (dragging.value) {
      delta.value = { x: event.translationX / v.zoom, y: event.translationY / v.zoom };
      const now = Date.now();
      if (now - lastPreview.value > 70) {
        lastPreview.value = now;
        scheduleOnRN(showTarget,{ anchor:dragId.value, point:world(v,event), delta:delta.value, zoom:v.zoom });
      }
    } else {
      camera.value = { ...v, x: v.x + event.changeX, y: v.y + event.changeY };
    }
  }).onFinalize((event, ok) => {
    const v = camera.value;
    if (ok && dragging.value && !pinching.value) {
      scheduleOnRN(onMove,{ anchor:dragId.value, point:world(v,event), delta:delta.value, zoom:v.zoom });
    }
    if (dragging.value) scheduleOnRN(showTarget,null);
    dragging.value = false;
    delta.value = { x: 0, y: 0 };
  });
  const zoom = Gesture.Pinch().onStart(event => {
    dragging.value = false;
    pinching.value = true;
    blockTap.value = true;
    delta.value = {x:0,y:0};
    scheduleOnRN(showTarget,null);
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
          {!reading && <Group transform={offset}>
            {boxes.map(b => <RoundedRect key={b.id} x={b.x - 4} y={b.y - 4} width={b.width + 8}
              height={b.height + 8} r={10} color={colors.accent} style="stroke" strokeWidth={stroke} />)}
          </Group>}
          {target && <RoundedRect {...target} r={5} color={colors.accent} style="stroke" strokeWidth={stroke} />}
        </Group>
      </Canvas>
    </View>
  </GestureDetector>;
}
