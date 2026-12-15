// Native multiline content height includes the vertical inset on Android.
// RN iOS reports used text height plus textContainerInset. Mirror the input's
// line height/padding here so the empty state never needs a size event.
export function composerHeight(measured: number, fontScale: number, windowHeight: number) {
  const line = Math.ceil(22 * Math.max(1, fontScale));
  const minimum = Math.max(44, line + 16);
  const maxLines = windowHeight < 480 ? 2 : 4;
  const maximum = Math.max(minimum, line * maxLines + 16);
  const content = Number.isFinite(measured) ? measured : 0;
  return { height: Math.max(minimum, Math.min(maximum, content)), scroll: content >= maximum };
}
