import type { Entry } from '../library';

export type ShareRoute = {
  kind: 'share';
  entry: Entry;
  generation: number;
};

export function shareRouteCurrent(route: ShareRoute, generation: number | undefined) {
  return generation !== undefined && route.generation === generation;
}
