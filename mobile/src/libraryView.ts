import { type Language } from './appearance';
import { strings } from './strings';

export type LibraryView = 'list' | 'grid' | 'large';
type Preferences = { getItemSync(key: string): string | null; setItemSync(key: string, value: string): void };
const preference = 'wmind.ui.library-view';
export function savedView(storage: Preferences): LibraryView {
  try {
    const stored = storage.getItemSync(preference);
    if (stored === 'grid' || stored === 'large') return stored;
  }
  catch { /* An unavailable preference store must not block the local library. */ }
  return 'list';
}
export function saveView(storage: Preferences, view: LibraryView) {
  try { storage.setItemSync(preference, view); return true; }
  catch { return false; }
}

export function visibleMaps<T extends { title: string }>(list: T[], query: string) {
  const term = query.trim().toLowerCase();
  return term ? list.filter(entry => entry.title.toLowerCase().includes(term)) : list;
}
export function mapHeading(language: Language, query: string, size: number) {
  const t = strings[language];
  return (query.trim() ? t.results : t.recent) + ' (' + size + ')';
}

export function homeLayout(view: LibraryView, width: number, fontScale: number) {
  const scale = Math.max(1, fontScale);
  const inset = width / scale >= 720 ? 24 : width / scale < 360 ? 12 : 16;
  const available = width - 2 * inset;
  const columns = view === 'grid' ? Math.max(1, Math.min(5, Math.floor((available + 10) / (140 * scale + 10)))) : 1;
  return { inset, columns, stack: available < 465 * scale, narrow: available < 248 * scale };
}
// Keep the list, its search field and its header mounted across window and column changes.
export function mapRows<T>(items: T[], columns: number) {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));
  return rows;
}

export function homePreviewSize(view: LibraryView, contentWidth: number, inset: number, columns: number) {
  const width = Math.max(1, (contentWidth - 2 * inset - (columns - 1) * 10) / columns - 20);
  const height = view === 'large' ? Math.max(152, Math.min(350, width * 0.61))
    : Math.max(84, Math.min(154, width * 0.61));
  return { width, height: Math.round(height) };
}
