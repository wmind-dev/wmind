import type { MapDetail } from '@/lib/api/maps';
import type { TemplateDetail } from '@/lib/api/templates';
import type { CustomTheme } from '@/lib/api/themes';
import type { WmindDocument } from '@/editor/model/types';

export type Revision = {
  version: number; title: string; createdAt: string; sizeBytes: number; document: WmindDocument;
};
export type StoredMap = MapDetail & { revisions: Revision[] };
type Tables = { maps: StoredMap; templates: TemplateDetail; themes: CustomTheme; meta: { uid: string } };
type Table = keyof Tables;
const tables: Table[] = ['maps', 'templates', 'themes', 'meta'];

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export interface DemoStore {
  get<K extends Table>(table: K, key: string): Promise<Tables[K] | undefined>;
  all<K extends Table>(table: K): Promise<Tables[K][]>;
  put<K extends Table>(table: K, value: Tables[K]): Promise<void>;
  delete(table: Table, key: string): Promise<void>;
}

/**
 * Open lazily in the demo-only chunk. A transaction covers read, version check and
 * write; only IndexedDB requests may be awaited in its callback. Resolve on
 * transaction completion, not merely after put(), so failed persistence is visible.
 */
export class DemoStorage {
  private pending?: Promise<IDBDatabase>;
  constructor(private readonly factory: IDBFactory, private readonly name = 'wmind-static-demo-v1') {}

  private open(): Promise<IDBDatabase> {
    if (!this.pending) {
      this.pending = new Promise<IDBDatabase>((resolve, reject) => {
        const request = this.factory.open(this.name, 1);
        request.onupgradeneeded = () => {
          for (const table of tables) request.result.createObjectStore(table, { keyPath: 'uid' });
        };
        request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); this.pending = undefined; };
          resolve(db);
        };
      }).catch(error => { this.pending = undefined; throw error; });
    }
    return this.pending;
  }

  async transaction<T>(names: Table[], mode: IDBTransactionMode, run: (store: DemoStore) => Promise<T>): Promise<T> {
    const db = await this.open();
    const transaction = db.transaction(names, mode);
    const completed = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
      transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    });
    // An abort can happen during an awaited request; observe rejection immediately.
    void completed.catch(() => {});
    const table = (name: Table) => transaction.objectStore(name);
    const storage: DemoStore = {
      get: (name, key) => result(table(name).get(key)),
      all: (name) => result(table(name).getAll()),
      put: async (name, value) => { await result(table(name).put(value)); },
      delete: async (name, key) => { await result(table(name).delete(key)); },
    };
    try {
      const value = await run(storage);
      await completed;
      return value;
    } catch (error) {
      try { transaction.abort(); } catch { /* already complete or aborted */ }
      // Wait for the rollback before letting another writer proceed.
      await completed.catch(() => {});
      throw error;
    }
  }

  async close(): Promise<void> {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) (await pending).close();
  }
}
