import type { Db } from './types';

export type Migration = { id: string; sql: string };

// Every src/db/migrations/NNNN_name.sql file, in name order. Never edit an applied file: add a new one.
const files = import.meta.glob('./migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
export const migrations: Migration[] = Object.entries(files)
  .map(([path, sql]) => ({ id: path.split('/').pop()!.replace(/\.sql$/, ''), sql }))
  .sort((a, b) => a.id.localeCompare(b.id));

/** Statements are separated by a line `--> statement-breakpoint` (so triggers with inner `;` stay whole). */
export const splitSql = (sql: string) =>
  sql.split(/^-->\s*statement-breakpoint\s*$/m).map((s) => s.trim()).filter(Boolean);

/**
 * Applies pending migrations, each in its own transaction.
 * `beforeUpgrade` runs only when an existing database is about to change: use it to take a safety backup.
 */
export async function migrate(
  db: Db,
  opts: { list?: Migration[]; beforeUpgrade?: (pending: string[]) => Promise<void> } = {},
): Promise<string[]> {
  const list = opts.list ?? migrations;
  await db.run('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((await db.query<{ id: string }>('SELECT id FROM schema_migrations')).map((r) => r.id));
  const pending = list.filter((m) => !done.has(m.id));
  if (!pending.length) return [];
  if (done.size > 0) await opts.beforeUpgrade?.(pending.map((m) => m.id));
  for (const m of pending) {
    await db.batch([
      ...splitSql(m.sql).map((sql) => ({ sql })),
      { sql: 'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)', params: [m.id, new Date().toISOString()] },
    ]);
  }
  return pending.map((m) => m.id);
}
