export const FAB_SIZE = 54;
export const ACTION_DRAG = 8;
export const ACTION_TAP = 7;

export function headerMorph(offset: number, reduced: boolean) {
  'worklet';
  const progress = Math.max(0, Math.min(1, offset / 48));
  return reduced ? Number(progress === 1) : progress;
}

export function dragLens(start: { x: number; y: number }, dx: number, dy: number,
  room: { width: number; height: number }, reduced: boolean) {
  'worklet';
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const strain = reduced ? 0 : Math.min(1, Math.hypot(dx, dy) / 92);
  // The dock has 14 dp padding, leaving room for the stretched shell.
  return { x: clamp(start.x + dx, 0 - Math.max(0, room.width), 0),
    y: clamp(start.y + dy, 0 - Math.max(0, room.height), 0),
    angle: Math.atan2(dy, dx), strain };
}
