import type { Api } from '../../electron/preload';
import type { Row, TableName } from '../../shared/schema';

declare global {
  interface Window {
    api: Api;
  }
}

/** Resolved lazily: on the web, window.api is installed during boot, after modules are evaluated. */
export const api: Api = new Proxy({} as Api, { get: (_t, k) => (window.api as any)[k] });

export const db = {
  list: <T extends TableName>(t: T, q?: unknown) => api.db.list(t, q) as Promise<Row<T>[]>,
  get: <T extends TableName>(t: T, id: string) => api.db.get(t, id) as Promise<Row<T> | null>,
  create: <T extends TableName>(t: T, row: Partial<Row<T>>) => api.db.create(t, row) as Promise<Row<T>>,
  createMany: <T extends TableName>(t: T, rows: Partial<Row<T>>[]) => api.db.createMany(t, rows) as Promise<Row<T>[]>,
  update: <T extends TableName>(t: T, id: string, patch: Partial<Row<T>>) => api.db.update(t, id, patch) as Promise<Row<T>>,
  remove: (t: TableName, id: string) => api.db.remove(t, id) as Promise<string[]>,
  impact: (t: TableName, id: string) => api.db.impact(t, id) as Promise<Record<string, number>>,
};
