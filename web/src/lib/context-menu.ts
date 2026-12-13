const TEXT_CONTROL = 'textarea:not(:disabled), input:not(:disabled):is(' +
  ':not([type]), [type="text" i], [type="search" i], [type="url" i], [type="email" i], ' +
  '[type="tel" i], [type="password" i], [type="number" i])';

function contextTarget(event: MouseEvent): Element | undefined {
  // composedPath also handles an input nested inside a component's shadow DOM.
  return event.composedPath().find((node): node is Element => (node as Node).nodeType === 1);
}

/** True only for the edit/copy context under this event, not for unrelated selections. */
export function isTextContext(event: MouseEvent): boolean {
  const target = contextTarget(event);
  if (!target) return false;
  // The HTML property honors nested contenteditable=false islands. SVG inside an
  // editor has no isContentEditable property, so find its containing HTML element.
  let editableTarget: Element | null = target;
  while (editableTarget && !('isContentEditable' in editableTarget)) {
    editableTarget = editableTarget.parentElement;
  }
  if (target.matches(TEXT_CONTROL) || (editableTarget as HTMLElement | null)?.isContentEditable) {
    return true;
  }
  // Selecting the whole document also intersects non-text objects: it should
  // not reactivate the browser's image/media menu over one of them.
  if (target.matches('img, video, audio, canvas, input, textarea')) return false;
  const selection = target.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString()) return false;

  const pointer = event.button === 2 || event.ctrlKey || ('pointerType' in event && !!event.pointerType);
  for (let index = 0; index < selection.rangeCount; index++) {
    const range = selection.getRangeAt(index);
    if (!range.intersectsNode(target)) continue;
    // Menu/Shift+F10 is anchored to the focused element, not a text pixel.
    if (!pointer || Array.from(range.getClientRects()).some(rect =>
      rect.left <= event.clientX && event.clientX <= rect.right &&
      rect.top <= event.clientY && event.clientY <= rect.bottom,
    )) return true;
  }
  return false;
}

/** On Web only guard the app; in the desktop WebView guard the entire document. */
export function installContextMenuGuard(window: Window, root?: HTMLElement): () => void {
  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented || (root && !event.composedPath().includes(root))) return;
    if (!isTextContext(event)) event.preventDefault();
  };
  // React binds contextmenu at the root. Window bubbling runs after it, and
  // preventing the browser default does not stop any other listener.
  window.addEventListener('contextmenu', onContextMenu);
  return () => window.removeEventListener('contextmenu', onContextMenu);
}
