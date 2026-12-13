import { describe, expect, it } from 'vitest';
import type { MapSource } from '@/lib/desktop';
import { filterBySource } from './recent-filter';

describe('recent map source filter', () => {
  const items = ['new', 'linked', 'local', 'conflict', 'removed', 'offline'].map(uid => ({ uid }));
  const sources = new Map<string, MapSource>();
  function add(mapUid: string, state: MapSource['state'], deleted = false) {
    sources.set(mapUid, { mapUid, state, deleted });
  }
  add('linked', 'synced');
  add('local', 'local-only');
  add('conflict', 'conflict');
  add('removed', 'synced', true);
  add('offline', 'offline');
  add('another-search', 'synced');

  it('keeps the paged result untouched for the default view', () => {
    expect(filterBySource(items, 'all')).toBe(items);
  });
  it('does not count search misses or stale records as cloud maps', () => {
    expect(filterBySource(items, 'cloud', sources).map(m => m.uid)).toEqual(['linked', 'conflict', 'offline']);
    expect(filterBySource(items, 'local', sources).map(m => m.uid)).toEqual(['new', 'local', 'removed']);
  });
  it('distinguishes an absent index from a successfully loaded empty index', () => {
    expect(filterBySource(items, 'local')).toEqual([]);
    expect(filterBySource(items, 'local', new Map())).toEqual(items);
  });
});
