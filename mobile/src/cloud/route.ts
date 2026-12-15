import type { Entry } from '../library';

export type AccountRoute = {
  kind: 'account';
  resume?: { entry: Entry; generation: number };
};

export type ShareRoute = {
  kind: 'share';
  entry: Entry;
  generation: number;
  from: 'account' | 'sync';
};

export type MySharesRoute = { kind: 'myShares'; generation: number };
export type CloudRoute = AccountRoute | ShareRoute | MySharesRoute;

export function shareRouteCurrent(route: ShareRoute | MySharesRoute, generation: number | undefined) {
  return generation !== undefined && route.generation === generation;
}

export function returnFromShares(route: ShareRoute, generation: number | undefined): {
  page: AccountRoute | 'home'; sync?: Entry;
} {
  const same = shareRouteCurrent(route, generation);
  return route.from === 'account'
    ? { page: { kind: 'account', resume: same ? { entry: route.entry, generation: route.generation } : undefined } }
    : { page: 'home', sync: same ? route.entry : undefined };
}

export function resumeAccountSync(route: AccountRoute, generation: number | undefined) {
  return generation !== undefined && route.resume?.generation === generation ? route.resume.entry : undefined;
}
