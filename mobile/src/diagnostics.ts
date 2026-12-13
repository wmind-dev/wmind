export type Area = 'library' | 'preview' | 'editor';
type Stage = Area | 'db-open' | 'db-read';

class LibraryFailure extends Error {
  constructor(readonly stage: 'db-open' | 'db-read', readonly original: unknown) {
    super(stage);
  }
}

export function libraryStep<T>(stage: 'db-open' | 'db-read', work: () => T): T {
  try { return work(); } catch (e) { throw new LibraryFailure(stage, e); }
}

// Only emit fixed categories and numeric production stack positions. Native
// messages can contain paths, URIs, user-entered text or entire SQL arguments.
export function diagnostic(area: Area, caught: unknown) {
  const stage: Stage = caught instanceof LibraryFailure ? caught.stage : area;
  const error = caught instanceof LibraryFailure ? caught.original : caught;
  const message = error instanceof Error ? error.message : '';
  const code = message.match(/\bSQLITE_(?:FULL|BUSY|CANTOPEN|READONLY|IOERR|LOCKED|CORRUPT|NOTADB|NOMEM)\b/)?.[0]
    ?? (/dispose is not a function/i.test(message) ? 'MISSING_DISPOSE'
      : /is not a function/i.test(message) ? 'MISSING_METHOD'
      : error instanceof TypeError ? 'TYPE'
      : error instanceof RangeError ? 'RANGE' : 'UNKNOWN');
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
  const positions = [...stack.matchAll(/index\.android\.bundle:(\d{1,8}:\d{1,10})\b/g)]
    .slice(0, 4).map(match => match[1]);
  return { stage, code, trace: [stage, code, ...positions].join(' · ') };
}
