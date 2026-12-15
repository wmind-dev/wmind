export const FAB_SIZE = 54;
export const HOME_HEADER_SIZE = 46;
export const HOME_HEADER_GAP = 8;

export function quickSearchWidth(contentWidth: number, inset: number) {
  return Math.max(HOME_HEADER_SIZE, contentWidth - 2 * inset - HOME_HEADER_SIZE - HOME_HEADER_GAP);
}
export const ACTION_DRAG = 8;
export const ACTION_TAP = 7;

export function headerMorph(offset: number, reduced: boolean) {
  'worklet';
  const progress = Math.max(0, Math.min(1, offset / 60));
  return reduced ? Number(progress === 1) : progress * progress * (3 - 2 * progress);
}

export function headerLogoRadius(progress: number) {
  'worklet';
  return 12 + (HOME_HEADER_SIZE / 2 - 12) * progress;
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
