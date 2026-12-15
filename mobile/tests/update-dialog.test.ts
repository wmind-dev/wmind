import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../src/UpdateChip.tsx', import.meta.url), 'utf8');
test('background checks publish availability without opening a dialog', () => {
  const background = source.slice(source.indexOf('export function useAppUpdate'), source.indexOf('function Row'));
  assert.match(background, /check\(\).*show\(result\)/);
  assert.doesNotMatch(background, /openRelease|Panel|presentRelease/);
});
test('only manual success and a known update entry open the independent panel', () => {
  assert.match(source, /if \(result\) openRelease\(result\)/);
  assert.match(source, /if \(update\) openRelease\(update\)/);
  assert.match(source, /release && <Panel title=\{t\.available \+ ' · ' \+ release\.version\}/);
  assert.match(source, /<Release .+ update=\{release\}/);
  assert.doesNotMatch(source, /update && <Release/);
  assert.match(source, /testID="update-dismiss"/);
  assert.match(source, /testID="update-cancel".*active\.current\?\.abort\(\)/);
});
