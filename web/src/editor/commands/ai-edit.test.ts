import { describe, expect, it } from 'vitest';
import { captureAIEdit, prepareAIEdit, parseAIEdit } from './ai-edit';
import { createEditorStore } from '../store/editor-store';
import { findTopic } from '../model/traverse';
import { docWithTree, deterministicIds } from '../test-utils';
import { renameTopicCommand } from './topic';

function harness(selected: string[] = []) {
  const store = createEditorStore({ doc: docWithTree(), nextId: deterministicIds('ai') });
  const state = store.getState();
  return { store, state, snapshot: captureAIEdit(state.doc, state.sheetId, selected, state.revision) };
}
describe('AI edit batches', () => {
  it('adds then renames and moves a new reference atomically; one undo restores the original', () => {
    const { store, state, snapshot } = harness();
    const plan = prepareAIEdit(snapshot, { operations: [
      { op: 'add', parent: 'a', title: 'Draft', ref: '@1' },
      { op: 'rename', id: '@1', title: 'Edited' },
      { op: 'move', id: '@1', parent: 'root', index: 0 },
    ] });
    state.dispatch(plan.command(state.revision));
    expect(findTopic(store.getState().doc, 'ai-1')?.topic.title).toBe('Edited');
    expect(store.getState().doc.sheets[0].rootTopic.children.attached[0]?.id).toBe('ai-1');
    expect(store.getState().past).toHaveLength(1);
    store.getState().undo();
    expect(findTopic(store.getState().doc, 'ai-1')).toBeNull();
  });
  it('rejects cross-scope operations, cycles, foreign keys and executable payloads', () => {
    expect(() => prepareAIEdit(harness(['a']).snapshot, { operations: [{ op: 'rename', id: 'b', title: 'No' }] })).toThrow('scope');
    expect(() => prepareAIEdit(harness().snapshot, { operations: [{ op: 'move', id: 'a', parent: 'a' }] })).toThrow('scope');
    expect(() => parseAIEdit({ operations: [{ op: 'rename', id: 'a', title: 'ok', url: 'https://example.test' }] })).toThrow('invalid');
    expect(() => parseAIEdit({ operations: [{ op: 'rename', id: 'a', title: '<script>' }] })).toThrow('invalid');
    expect(() => parseAIEdit({ operations: Array(25).fill({ op: 'delete', id: 'a' }) })).toThrow('limit');
  });
  it('requires explicit delete confirmation and rejects stale revisions', () => {
    const { state, store, snapshot } = harness();
    const plan = prepareAIEdit(snapshot, { operations: [{ op: 'delete', id: 'a' }] });
    expect(plan.requiresConfirmation).toBe(true);
    expect(plan.deletedTopics).toBeGreaterThan(1);
    expect(() => plan.command(state.revision)).toThrow('confirmation');
    const delayed = plan.command(state.revision, true);
    state.dispatch(renameTopicCommand('b', 'User updated'));
    expect(() => plan.command(store.getState().revision, true)).toThrow('conflict');
    expect(() => store.getState().dispatch(delayed)).toThrow('conflict');
    expect(findTopic(store.getState().doc, 'a')).toBeTruthy();
  });
});
