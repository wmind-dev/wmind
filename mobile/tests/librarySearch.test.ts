import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createLibrarySearch, LIBRARY_SEARCH_FIELDS, searchableFields, type SearchField } from '../src/librarySearch';

const maps = [{ key: 'local', rev: 1, title: 'File name' }];
const topic = (extras: Record<string, unknown>) => ({ title: 'Root', ...extras });
const doc = { title: 'File name', sheets: [
  { title: 'Sheet A', rootTopic: topic({ collapsed: true, labels: ['优先级'],
    notes: { plain: 'Legacy   Plain', html: '<i>Hidden Note</i>' },
    children: { attached: [topic({ title: '计划甲' })], detached: [topic({ title: 'Detached child' })] },
    style: { title: 'Not style' }, content: { attachments: [{ title: 'Not attachment', data: 'base64' }] },
    summaries: [{ title: 'Topic summary' }], boundaries: [{ title: 'Topic boundary' }],
  }), relationships: [{ title: 'Relation' }], extensions: [{ title: 'Not extension' }] },
  { title: '第二画布', rootTopic: topic({}),
    floatingTopics: [topic({ notes: { plain: '', html: '<p>研究&nbsp;&amp; &#x4E2D;</p>' } })],
    summaries: [{ title: 'Sheet summary' }], boundaries: [{ title: 'Sheet boundary' }] },
] };

test('real SQLite limits content search to structured text on all sheets and current local revision', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE maps (key TEXT, rev INTEGER, body TEXT);');
    const insert = db.prepare('INSERT INTO maps VALUES (?, ?, ?)');
    insert.run('local', 1, JSON.stringify(doc));
    insert.run('broken', 1, 'bad JSON');
    const get = (key: string, rev = 1) => db.prepare(LIBRARY_SEARCH_FIELDS).all(key, rev) as SearchField[];
    const fields = searchableFields(get('local'));
    for (const text of ['root', 'sheet a', '优先级', 'legacy plain', '计划甲', 'detached child', '第二画布', '研究 & 中',
      'topic summary', 'topic boundary', 'relation', 'sheet summary', 'sheet boundary']) assert.ok(fields.includes(text), text);
    for (const text of ['file name', 'hidden note', 'not style', 'not attachment', 'not extension']) assert.ok(!fields.includes(text), text);
    assert.ok(!JSON.stringify(get('local')).includes('base64'));
    assert.deepEqual(get('local', 2), []);
    assert.deepEqual(get('broken'), []);
  } finally { db.close(); }
});

test('local search cancels stale work and caches immutable indexes without searching other maps', async () => {
  const signal = new AbortController().signal;
  let reads = 0;
  const index = createLibrarySearch(async (key, rev) => {
    reads++;
    if (key === 'bad') throw Error('unavailable');
    return [{ path: '$.sheets[0]', key: 'title', atom: rev === 1 ? '计划甲' : 'new' }];
  });
  assert.deepEqual(await index([{ key: 'bad', rev: 1, title: 'Bad' }, ...maps], '计划甲', signal), maps);
  assert.deepEqual(await index(maps, ' 计划甲 ', signal), maps);
  assert.equal(reads, 2);
  assert.deepEqual(await index([{ ...maps[0], rev: 2 }], '计划甲', signal), []);
  assert.deepEqual(await index([], 'new', signal), []); // not downloaded
  assert.deepEqual(await index(maps, ' ', signal), maps);
  const cancelled = new AbortController();
  const late = createLibrarySearch(async () => { cancelled.abort(); return []; });
  assert.equal(await late(maps, 'new', cancelled.signal), undefined);
});

test('compact search only attaches editable autofocus for the current revealed opening', () => {
  const header = readFileSync('src/LibraryHeader.tsx', 'utf8');
  const input = readFileSync('src/LibrarySearch.tsx', 'utf8');
  const screen = readFileSync('src/Library.tsx', 'utf8');
  assert.match(header, /finished && searchTicket !== undefined\) scheduleOnRN\(setFocusTicket, searchTicket\)/);
  assert.match(header, /searchTicket !== undefined && focusTicket === searchTicket/);
  assert.match(input, /key=\{autoFocus \? 'focused' : 'display'\} autoFocus=\{autoFocus\}/);
  assert.match(screen, /quickSearch && \{ opacity: 0 \}/);
  assert.doesNotMatch(screen, /requestAnimationFrame\(\(\) => quickInput/);
  const compact = screen.match(/expandedSearch=\{ready => <LibrarySearch[\s\S]*?\/>}/)?.[0];
  assert.ok(compact);
  assert.doesNotMatch(compact, /onFocus|onBlur|setInlineSearchFocused/);
  assert.match(screen, /quickInput\.current\?\.blur\(\);\s+setInlineSearchFocused\(false\);/);
  assert.match(screen, /function switchView[\s\S]*?setInlineSearchFocused\(false\);\s+Keyboard.dismiss\(\)/);
  assert.match(screen, /enabled=\{!quickSearch && \(!floating \|\| inlineSearchFocused\)\}[\s\S]*?onFocus=\{\(\) => setInlineSearchFocused\(true\)\}/);
});
