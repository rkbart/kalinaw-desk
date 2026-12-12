import type { SqlValue, Statement } from '../db';

// Statement builders for sync-ready tables. Services combine them with auditRow() in ONE db().batch(),
// so a change and its audit entry commit together.

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`Invalid SQL identifier: ${s}`);
  return s;
};

export function insertRow(table: string, row: Record<string, SqlValue>): { id: string; stmt: Statement } {
  const t = nowIso();
  const full: Record<string, SqlValue> = { id: newId(), ...row, created_at: t, updated_at: t, version: 1 };
  const cols = Object.keys(full).map(ident);
  return {
    id: full.id as string,
    stmt: { sql: `INSERT INTO ${ident(table)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params: Object.values(full) },
  };
}

/** Optimistic update: fails the whole batch (ConflictError) if someone saved a newer version first. */
export function updateRow(table: string, id: string, version: number, patch: Record<string, SqlValue>): Statement {
  const cols = Object.keys(patch).map(ident);
  return {
    sql: `UPDATE ${ident(table)} SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ?, version = version + 1
          WHERE id = ? AND version = ? AND deleted_at IS NULL`,
    params: [...Object.values(patch), nowIso(), id, version],
    expectChanges: 1,
  };
}

/** Soft delete keeps history (receipts, reports, sync) intact. Lists filter `deleted_at IS NULL`. */
export function softDeleteRow(table: string, id: string, version: number): Statement {
  const t = nowIso();
  return {
    sql: `UPDATE ${ident(table)} SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ? AND version = ? AND deleted_at IS NULL`,
    params: [t, t, id, version],
    expectChanges: 1,
  };
}

export function auditRow(userId: string | null, action: string, entity: string, entityId?: string | null, detail?: unknown): Statement {
  return {
    sql: 'INSERT INTO audit_log (id, at, user_id, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
    params: [newId(), nowIso(), userId, action, entity, entityId ?? null, detail == null ? null : JSON.stringify(detail)],
  };
}

/**
 * Gives a just-inserted row a short human number (SR-000123) inside the same batch, so numbers never
 * skip or repeat on this device. Put these statements right after the row's insert.
 * With multi-device sync, include a device code in the prefix (e.g. 'SR-A-').
 */
export function assignNumber(table: string, id: string, counterKey: string, prefix: string, column = 'number'): Statement[] {
  return [
    { sql: "INSERT INTO settings (key, value) VALUES (?, '0') ON CONFLICT(key) DO NOTHING", params: [counterKey] },
    { sql: 'UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = ?', params: [counterKey], expectChanges: 1 },
    {
      sql: `UPDATE ${ident(table)} SET ${ident(column)} = ? || printf('%06d', (SELECT CAST(value AS INTEGER) FROM settings WHERE key = ?)) WHERE id = ?`,
      params: [prefix, counterKey, id],
      expectChanges: 1,
    },
  ];
}
