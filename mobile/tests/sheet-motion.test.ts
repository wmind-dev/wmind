import assert from 'node:assert/strict';
import test from 'node:test';
import { initialSheet, sheetFrames, sheetStep } from '../src/sheetMotion';

test('full-window veil changes only opacity; the panel moves below its keyboard-safe resting position', () => {
  for (const [height, bottom] of [[210, 10], [650, 35], [190, 22]]) {
    const frames = sheetFrames(height, bottom);
    assert.deepEqual(frames.veil, { opacity: [0, 1] });
    assert.equal(frames.panel.translateY[1], 0);
    assert.ok(frames.panel.translateY[0] >= height + bottom);
  }
});

test('dismiss is delivered only after visual exit followed by removal of the Modal', () => {
  const open = initialSheet(true);
  const outgoing = sheetStep(open, { type: 'visibility', open: false });
  assert.equal(outgoing.phase, 'exiting');
  assert.equal(sheetStep(outgoing, { type: 'nativeDismissed', ticket: outgoing.ticket }), outgoing);
  const removing = sheetStep(outgoing, { type: 'exitFinished', ticket: outgoing.ticket });
  assert.equal(removing.phase, 'detaching');
  assert.equal(sheetStep(removing, { type: 'visibility', open: true }), removing);
  const done = sheetStep(removing, { type: 'nativeDismissed', ticket: outgoing.ticket });
  assert.deepEqual(done, { phase: 'hidden', ticket: outgoing.ticket });
  assert.equal(sheetStep(done, { type: 'nativeDismissed', ticket: outgoing.ticket }), done);
});

test('a fast reopen ignores the previous animation completion, including a late dismissal event', () => {
  const a = sheetStep(initialSheet(true), { type: 'visibility', open: false });
  const reopened = sheetStep(a, { type: 'visibility', open: true });
  assert.equal(reopened.phase, 'shown');
  assert.equal(sheetStep(reopened, { type: 'exitFinished', ticket: a.ticket }), reopened);
  const b = sheetStep(reopened, { type: 'visibility', open: false });
  const removing = sheetStep(b, { type: 'exitFinished', ticket: b.ticket });
  assert.equal(sheetStep(removing, { type: 'nativeDismissed', ticket: a.ticket }), removing);
});
