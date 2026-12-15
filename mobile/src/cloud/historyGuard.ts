import type { Session } from '../library';

type State = ReturnType<Session['store']['getState']>;
type Scope = { client: { isCurrent(generation: number): boolean }; mapUid: string; generation: number };
export function currentHistoryScope<T extends Scope>(initial?: T, latest?: T): T | undefined {
  return initial && latest && initial.client === latest.client && initial.mapUid === latest.mapUid
    && initial.generation === latest.generation && initial.client.isCurrent(initial.generation) ? latest : undefined;
}
export function canRestoreHistory(initial: State, current: State, boundVersion: number, serverVersion: number) {
  return boundVersion === serverVersion && current.doc === initial.doc && current.revision === initial.revision
    && current.sheetId === initial.sheetId && current.save.status === 'saved';
}
