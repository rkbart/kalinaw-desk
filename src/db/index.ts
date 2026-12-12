import { isTauri, invoke } from '@tauri-apps/api/core';
import type { Db } from './types';
import { migrate } from './migrate';

let current: Db | null = null;

/** Opens the right driver for the host, migrates, and makes it the app's database. */
export async function openDb(): Promise<Db> {
  if (isTauri()) {
    const { desktopDb } = await import('./desktop');
    current = desktopDb();
    // Upgrading an existing install: copy the database aside before touching its schema.
    await migrate(current, { beforeUpgrade: (ids) => invoke('db_auto_backup', { label: `pre-migrate-${ids[0]}` }) });
  } else {
    const [{ browserDb }, { setBrowserClient }] = await Promise.all([import('./browser'), import('./browserClient')]);
    const opened = await browserDb();
    setBrowserClient(opened.client);
    current = opened.db;
    await migrate(current);
  }
  return current;
}

/** The open database. Tests call useDb(testDb()) first. */
export function db(): Db {
  if (!current) throw new Error('Database is not open yet');
  return current;
}

export function useDb(d: Db) {
  current = d;
}

export type { Db, Statement, SqlValue } from './types';
export { ConflictError, isConflict } from './types';
