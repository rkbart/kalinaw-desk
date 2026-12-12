import { type Role } from '../../app.config';
import { db } from '../../db';
import { createUser, hashPassword, passwordProblem, requirePermission, AuthError } from '../../lib/auth';
import { auditRow, updateRow } from '../../lib/rows';
import { check } from '../../lib/validation';

// ---------- users ----------

export type UserRow = { id: string; name: string; username: string; role: Role; active: number; version: number; created_at: string };

export async function listUsers() {
  requirePermission('users.manage');
  return db().query<UserRow>('SELECT id, name, username, role, active, version, created_at FROM users WHERE deleted_at IS NULL ORDER BY active DESC, name');
}

export async function addUser(input: { name: string; username: string; password: string; role: Role }) {
  check({
    name: !input.name.trim() && 'Name is required',
    username: !/^[a-zA-Z0-9._-]{3,32}$/.test(input.username.trim()) && 'Use 3–32 letters, numbers, dots or dashes',
  });
  const taken = await db().query('SELECT 1 FROM users WHERE username = ? AND deleted_at IS NULL', [input.username.trim()]);
  check({ username: taken.length > 0 && 'That username is taken' });
  return createUser(input);
}

export async function setUserActive(id: string, version: number, active: boolean) {
  const actor = requirePermission('users.manage');
  if (id === actor.id) throw new AuthError('You cannot deactivate your own account.');
  const [u] = await db().query<{ role: Role }>('SELECT role FROM users WHERE id = ?', [id]);
  if (!active && u?.role === 'owner') {
    const [{ n }] = await db().query<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'owner' AND active = 1 AND deleted_at IS NULL");
    check({ user: Number(n) <= 1 && 'The last owner cannot be deactivated.' });
  }
  await db().batch([updateRow('users', id, version, { active: active ? 1 : 0 }), auditRow(actor.id, active ? 'user.activated' : 'user.deactivated', 'users', id)]);
}

/** Owner sets a new password for a staff member who forgot theirs (and unlocks the account). */
export async function resetUserPassword(id: string, version: number, password: string) {
  const actor = requirePermission('users.manage');
  const problem = passwordProblem(password);
  if (problem) throw new AuthError(problem);
  await db().batch([
    updateRow('users', id, version, { password_hash: await hashPassword(password), failed_attempts: 0, locked_until: null }),
    auditRow(actor.id, 'user.password_reset', 'users', id),
  ]);
}

// ---------- hotel settings ----------

export const SETTING_KEYS = [
  'hotel.address', 'hotel.phone', 'hotel.tin', 'hotel.check_in_time', 'hotel.check_out_time',
  'receipt.title', 'receipt.footer', 'tax.rate_percent', 'tax.prices_include_tax',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Readable by every signed-in user (the statement header needs them). */
export async function getSettings(): Promise<Partial<Record<SettingKey, string>>> {
  requirePermission('stays.view');
  const rows = await db().query<{ key: SettingKey; value: string }>(
    `SELECT key, value FROM settings WHERE key IN (${SETTING_KEYS.map(() => '?').join(',')})`, [...SETTING_KEYS]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function saveSettings(values: Partial<Record<SettingKey, string>>) {
  const user = requirePermission('settings.manage');
  const rate = values['tax.rate_percent'];
  check({
    'tax.rate_percent': rate != null && !(Number(rate) >= 0 && Number(rate) <= 30) && 'Enter a rate from 0 to 30',
    'hotel.check_in_time': values['hotel.check_in_time'] != null && !/^\d{2}:\d{2}$/.test(values['hotel.check_in_time']) && 'Use HH:MM',
    'hotel.check_out_time': values['hotel.check_out_time'] != null && !/^\d{2}:\d{2}$/.test(values['hotel.check_out_time']) && 'Use HH:MM',
  });
  const entries = Object.entries(values).filter(([k]) => (SETTING_KEYS as readonly string[]).includes(k));
  await db().batch([
    ...entries.map(([key, value]) => ({
      sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [key, String(value ?? '').trim()],
    })),
    auditRow(user.id, 'settings.updated', 'settings', null, Object.fromEntries(entries)),
  ]);
}

// ---------- audit log ----------

export type AuditRow = { id: string; at: string; user_name: string | null; action: string; entity: string; entity_id: string | null; detail: string | null; stay_number: string | null };

export async function auditLog(limit = 100, offset = 0) {
  requirePermission('audit.view');
  return db().query<AuditRow>(
    `SELECT a.id, a.at, u.name AS user_name, a.action, a.entity, a.entity_id, a.detail,
       CASE WHEN a.entity = 'stays' THEN (SELECT number FROM stays WHERE id = a.entity_id) END AS stay_number
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.at DESC LIMIT ? OFFSET ?`,
    [limit, offset],
  );
}
