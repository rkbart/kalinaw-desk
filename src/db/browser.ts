import { SQLocal } from 'sqlocal';
import type { Db } from './types';

export const BROWSER_DB_FILE = 'business-app.sqlite3';

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);
}

/**
 * Browser build: SQLite in the Origin Private File System. Needs cross-origin isolation
 * (the sqlocal Vite plugin sets the headers in dev; production hosting must send
 * COOP: same-origin and COEP: require-corp). There is deliberately NO fallback to
 * session/memory storage: a business app that silently forgets sales is worse than one that refuses to start.
 */
export async function browserDb(): Promise<{ db: Db; client: SQLocal }> {
  const client = new SQLocal(BROWSER_DB_FILE);
  await withTimeout(client.sql('PRAGMA foreign_keys = ON'), 8000, 'Opening the browser database');

  const db: Db = {
    kind: 'browser',
    query: (sql, params = []) => client.sql(sql, ...params) as Promise<never[]>,
    run: async (sql, params = []) => {
      const r = await client.exec(sql, params, 'run');
      return { changes: Number(r.numAffectedRows ?? 0) };
    },
    batch: (statements) =>
      client.transaction(async (tx) => {
        for (const [i, s] of statements.entries()) {
          await tx.sql(s.sql, ...(s.params ?? []));
          if (s.expectChanges != null) {
            const [{ n }] = await tx.sql<{ n: number }>('SELECT changes() AS n');
            if (Number(n) !== s.expectChanges)
              throw new Error(s.failMessage ?? `CONFLICT: statement ${i} expected ${s.expectChanges} change(s), got ${n}`);
          }
        }
      }),
  };
  return { db, client };
}
