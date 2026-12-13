import type { MapSource } from '@/lib/desktop';

export type SourceFilter = 'all' | 'local' | 'cloud';

/** Intersect live summaries with the desktop source index, not the other way around. */
export function filterBySource<T extends { uid: string }>(
  items: T[], filter: SourceFilter, sources?: ReadonlyMap<string, MapSource>,
): T[] {
  if (filter === 'all') return items;
  if (!sources) return [];
  return items.filter(({ uid }) => {
    const source = sources.get(uid);
    const cloud = source !== undefined && !source.deleted && source.state !== 'local-only';
    return filter === 'cloud' ? cloud : !cloud;
  });
}
