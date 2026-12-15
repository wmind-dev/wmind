import { test } from 'node:test';
import assert from 'node:assert/strict';
import { savedView, saveView, mapRows, mapHeading, homeLayout, homePreviewSize, visibleMaps } from '../src/libraryView';
import { savedLanguage, saveLanguage } from '../src/appearance';
import { strings } from '../src/strings';

const files = Array.from({ length: 49 }, (_, i) => ({ title: 'Project ' + (i + 1), key: String(i) }));

test('title uses the real list or search count; quick actions stay short in both languages', () => {
  assert.equal(strings.zh.newMap, '新建');
  assert.equal(strings.en.newMap, 'New');
  assert.equal(strings.zh.importFile, '导入');
  assert.equal(strings.en.importFile, 'Import');
  assert.equal(mapHeading('en', '', files.length), 'Recent maps (49)');
  assert.equal(mapHeading('zh', ' ', files.length), '最近导图 (49)');
  const matches = visibleMaps(files, ' pRoJect 4 ');
  assert.equal(mapHeading('en', 'Project 4', matches.length), 'Search results (11)');
  assert.equal(mapHeading('zh', '找不到', visibleMaps(files, '找不到').length), '搜索结果 (0)');
  assert.equal(visibleMaps(files, '   '), files);
});

test('grid/list preference survives reopening without changing the language or forcing a column count', () => {
  const kv = new Map<string, string>();
  const storage = { getItemSync: (k: string) => kv.get(k) ?? null, setItemSync: (k: string, v: string) => { kv.set(k, v); } };
  assert.equal(savedView(storage), 'list');
  assert.ok(saveLanguage(storage, 'zh'));
  assert.ok(saveView(storage, 'grid'));
  assert.equal(savedView({ ...storage }), 'grid');
  assert.equal(savedLanguage(storage), 'zh');
  assert.ok(saveView(storage, 'large'));
  assert.equal(savedView({ ...storage }), 'large');
  assert.ok(saveView(storage, 'list'));
  assert.equal(savedView(storage), 'list');
  const broken = { getItemSync() { throw Error('locked'); }, setItemSync() { throw Error('full'); } };
  assert.equal(savedView(broken), 'list');
  assert.equal(saveView(broken, 'grid'), false);
  assert.equal(savedView({ ...storage, getItemSync: () => '4' }), 'list');
});

test('folding, split view or large text never drops the final item or reorders the 49 actions', () => {
  const layout = (width: number, scale = 1) => homeLayout('grid', width, scale);
  assert.equal(layout(320).columns, 2);
  assert.equal(layout(390).stack, true);
  assert.equal(layout(740).stack, false);
  assert.equal(layout(320, 1.6).columns, 1);
  assert.ok(layout(1024).columns >= 4);
  assert.equal(layout(1024, 2).columns < layout(1024).columns, true);
  for (const width of [244, 320, 345, 375, 400, 578, 742, 960, 1120, 1700]) {
    for (const scale of [0.9, 1, 1.35, 2]) {
      assert.equal(homeLayout('list', width, scale).columns, 1);
      const { columns } = layout(width, scale);
      const rows = mapRows(files, columns);
      assert.deepEqual(rows.flat(), files);
      assert.ok(rows.every((row, n) => row.length === columns || n === rows.length - 1));
    }
  }
  assert.deepEqual(mapRows([], 4), []);
});

test('large previews are one column, fill the card and are height-capped across screen sizes', () => {
  for (const width of [244, 320, 390, 768, 1120, 1700]) {
    const layout = homeLayout('large', width, 1.5);
    const size = homePreviewSize('large', width, layout.inset, layout.columns);
    assert.equal(layout.columns, 1);
    assert.equal(size.width, width - 2 * layout.inset - 20);
    assert.ok(size.height >= 152 && size.height <= 350);
    assert.deepEqual(mapRows(visibleMaps(files, 'Project 4'), layout.columns).flat(), visibleMaps(files, 'Project 4'));
  }
});
