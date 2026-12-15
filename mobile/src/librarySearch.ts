export type SearchScope = 'name' | 'content';
export type SearchField = { path: string; key: string | number; atom: string };
type SearchEntry = { key: string; rev: number };
type ReadFields = (key: string, rev: number) => Promise<SearchField[]>;

// SQLite walks the current revision natively. Only candidate strings, never attachment
// binaries or complete documents, cross the native bridge.
export const LIBRARY_SEARCH_FIELDS = `
  SELECT j.path, j.key, j.atom
  FROM maps AS m, json_tree(CASE WHEN json_valid(m.body) THEN m.body ELSE '{}' END, '$.sheets') AS j
  WHERE m.key = ? AND m.rev = ? AND j.type = 'text'
    AND (j.key = 'title' OR j.path GLOB '*.labels' OR (j.key IN ('plain','html') AND j.path GLOB '*.notes'))`;

const sheet = String.raw`\$\.sheets\[\d+\]`;
const topic = String.raw`${sheet}\.(?:rootTopic|floatingTopics\[\d+\])(?:\.children\.(?:attached|detached)\[\d+\])*`;
const titlePath = new RegExp(String.raw`^(?:${sheet}(?:\.(?:relationships|summaries|boundaries)\[\d+\])?|${topic}(?:\.(?:summaries|boundaries)\[\d+\])?)$`);
const labelPath = new RegExp(String.raw`^${topic}\.labels$`);
const notePath = new RegExp(String.raw`^${topic}\.notes$`);

const clean = (raw: string) => raw.trim().replace(/\s+/g, ' ').toLowerCase();
const htmlEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function noteText(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, name: string) => {
    if (!name.startsWith('#')) return htmlEntities[name.toLowerCase()] ?? entity;
    const hex = name[1]?.toLowerCase() === 'x';
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : '\ufffd';
  });
}

export function searchableFields(rows: SearchField[]) {
  const fields = new Set<string>();
  const notes = new Map<string, { plain?: string; html?: string }>();
  const add = (text: string) => { const value = clean(text); if (value) fields.add(value); };
  for (const { path, key, atom } of rows) {
    if ((key === 'title' && titlePath.test(path)) || (typeof key === 'number' && labelPath.test(path))) add(atom);
    else if ((key === 'plain' || key === 'html') && notePath.test(path)) {
      const note = notes.get(path) ?? {};
      note[key] = atom;
      notes.set(path, note);
    }
  }
  for (const note of notes.values()) add(note.plain || noteText(note.html ?? ''));
  return [...fields];
}

export function createLibrarySearch(read: ReadFields) {
  const cache = new Map<string, { rev: number; fields: string[]; cost: number }>();
  const maxCost = 1024 * 1024;
  let cached = 0;
  return async function search<T extends SearchEntry>(entries: T[], raw: string, signal: AbortSignal): Promise<T[] | undefined> {
    const term = clean(raw);
    if (signal.aborted) return;
    if (!term) return entries;
    const result: T[] = [];
    for (const entry of entries) {
      if (signal.aborted) return;
      let item = cache.get(entry.key);
      if (item) {
        cache.delete(entry.key);
        if (item.rev === entry.rev) cache.set(entry.key, item);
        else { cached -= item.cost; item = undefined; }
      }
      if (!item) {
        let fields: string[];
        try {
          const rows = await read(entry.key, entry.rev);
          if (signal.aborted) return;
          fields = searchableFields(rows);
        } catch { continue; }
        const cost = fields.reduce((sum, field) => sum + field.length + 16, 32);
        item = { rev: entry.rev, fields, cost };
        if (cost <= maxCost) {
          const prior = cache.get(entry.key);
          if (prior) { cache.delete(entry.key); cached -= prior.cost; }
          while ((cache.size >= 128 || cached + cost > maxCost) && cache.size) {
            const key = cache.keys().next().value!;
            cached -= cache.get(key)!.cost;
            cache.delete(key);
          }
          cache.set(entry.key, item);
          cached += cost;
        }
      }
      if (item.fields.some(field => field.includes(term))) result.push(entry);
    }
    return signal.aborted ? undefined : result;
  };
}
