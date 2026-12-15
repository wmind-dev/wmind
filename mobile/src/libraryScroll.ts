// Leave a small dead band beyond the scrolling toolbar so overscroll, rubber
// banding, and rounded offsets do not repeatedly mount the floating actions.
export function showLibraryActions(visible: boolean, offset: number, toolbarHeight: number) {
  'worklet';
  if (!Number.isFinite(offset) || toolbarHeight <= 0) return false;
  return visible ? offset > toolbarHeight - 12 : offset >= toolbarHeight + 12;
}
