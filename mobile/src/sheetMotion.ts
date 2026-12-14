export type Sheet = { phase: 'shown' | 'exiting' | 'detaching' | 'hidden'; ticket: number };
type Event = { type: 'visibility'; open: boolean }
  | { type: 'exitFinished' | 'nativeDismissed'; ticket: number };

export function initialSheet(open: boolean): Sheet {
  return { phase: open ? 'shown' : 'hidden', ticket: 0 };
}

export function sheetStep(state: Sheet, event: Event): Sheet {
  const { phase, ticket } = state;
  if (event.type === 'visibility') {
    if (event.open && (phase === 'hidden' || phase === 'exiting')) return { phase: 'shown', ticket: ticket + 1 };
    if (!event.open && phase === 'shown') return { phase: 'exiting', ticket: ticket + 1 };
  } else if (event.ticket === ticket) {
    if (event.type === 'exitFinished' && phase === 'exiting') return { phase: 'detaching', ticket };
    if (event.type === 'nativeDismissed' && phase === 'detaching') return { phase: 'hidden', ticket };
  }
  return state;
}

// Both layers use the same normalized progress. Only the panel has a transform.
export function sheetFrames(height: number, bottom: number) {
  return { veil: { opacity: [0, 1] }, panel: { translateY: [height + bottom + 8, 0] } };
}
