import { invoke } from '@tauri-apps/api/core';
import type { Db } from './types';

// Commands live in src-tauri/src/lib.rs. One connection, WAL, foreign keys on.
export function desktopDb(): Db {
  return {
    kind: 'desktop',
    query: (sql, params = []) => invoke('db_query', { sql, params }),
    run: (sql, params = []) => invoke('db_run', { sql, params }),
    batch: (statements) =>
      invoke('db_batch', {
        statements: statements.map((s) => ({ sql: s.sql, params: s.params ?? [], expectChanges: s.expectChanges ?? null, failMessage: s.failMessage ?? null })),
      }),
  };
}
