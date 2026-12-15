import type { ChatText } from './editReply';

// Re-asking is a new, read-only turn, never a retry of a mutation receipt.
// Edits populate the composer and require an explicit mode choice to change the map.
export function replayQuestion(turn: ChatText, state: { locked: boolean; readOnly: boolean; draft: string }) {
  if (turn.role !== 'user' || state.locked || state.readOnly || state.draft.trim() || !turn.content.trim()) return;
  return { prompt: turn.content, allowEdits: false as const };
}
