import { DatabaseSync } from 'node:sqlite';
import type { Db } from './types';

/** In-memory database for unit tests (Node 22.5+). Same contract as the real drivers. */
export function testDb(): Db {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  return {
    kind: 'test',
    query: async (sql, params = []) => d.prepare(sql).all(...params) as never[],
    run: async (sql, params = []) => ({ changes: Number(d.prepare(sql).run(...params).changes) }),
    batch: async (statements) => {
      d.exec('BEGIN');
      try {
        for (const [i, s] of statements.entries()) {
          const { changes } = d.prepare(s.sql).run(...(s.params ?? []));
          if (s.expectChanges != null && Number(changes) !== s.expectChanges)
            throw new Error(s.failMessage ?? `CONFLICT: statement ${i} expected ${s.expectChanges} change(s), got ${changes}`);
        }
        d.exec('COMMIT');
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
