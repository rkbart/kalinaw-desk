import { db } from '../../db';
import { requirePermission } from '../../lib/auth';
import { auditRow, insertRow, softDeleteRow, updateRow } from '../../lib/rows';
import { check } from '../../lib/validation';

export type Guest = {
  id: string; name: string; phone: string | null; email: string | null; address: string | null; nationality: string | null;
  id_type: string | null; id_last4: string | null; notes: string | null; version: number;
};
export type GuestInput = { name: string; phone?: string; email?: string; address?: string; nationality?: string; idType?: string; idNumber?: string; notes?: string };

const COLS = 'id, name, phone, email, address, nationality, id_type, id_last4, notes, version';

function clean(i: GuestInput) {
  // Only the last 4 characters of an ID are kept: enough to match the card at check-out, useless if the file leaks.
  const idDigits = i.idNumber?.replace(/\s/g, '') ?? '';
  return {
    name: i.name.trim().replace(/\s+/g, ' '),
    phone: i.phone?.replace(/[^\d+]/g, '') || null,
    email: i.email?.trim().toLowerCase() || null,
    address: i.address?.trim() || null,
    nationality: i.nationality?.trim() || null,
    id_type: i.idType?.trim() || null,
    id_last4: idDigits ? idDigits.slice(-4) : null,
    notes: i.notes?.trim() || null,
  };
}

function validate(g: ReturnType<typeof clean>) {
  check({
    name: !g.name && 'Guest name is required',
    phone: g.phone && g.phone.replace('+', '').length < 7 && 'Phone number looks too short',
    email: g.email && !/^\S+@\S+\.\S+$/.test(g.email) && 'Enter a valid email',
  });
}

export async function searchGuests(search = '', limit = 30, offset = 0) {
  requirePermission('customers.view');
  const q = `%${search.trim()}%`;
  const phoneQ = `%${search.replace(/[^\d]/g, '') || '\u0000'}%`;
  return db().query<Guest & { stays: number; last_stay: string | null }>(
    `SELECT ${COLS.split(', ').map((c) => `g.${c}`).join(', ')},
       (SELECT COUNT(*) FROM stays s WHERE s.customer_id = g.id AND s.status IN ('checked_in','checked_out') AND s.deleted_at IS NULL) AS stays,
       (SELECT MAX(check_in) FROM stays s WHERE s.customer_id = g.id AND s.deleted_at IS NULL) AS last_stay
     FROM customers g
     WHERE g.deleted_at IS NULL AND (g.name LIKE ? OR g.email LIKE ? OR g.phone LIKE ?)
     ORDER BY g.name COLLATE NOCASE LIMIT ? OFFSET ?`,
    [q, q, phoneQ, limit, offset],
  );
}

export async function getGuest(id: string) {
  requirePermission('customers.view');
  const [g] = await db().query<Guest>(`SELECT ${COLS} FROM customers WHERE id = ? AND deleted_at IS NULL`, [id]);
  return g ?? null;
}

/** Same phone already on file: the desk is warned, not blocked (families share phones). */
export async function findByPhone(phone: string, exceptId = '') {
  requirePermission('customers.view');
  const p = phone.replace(/[^\d+]/g, '');
  if (p.length < 7) return [];
  return db().query<Guest>(`SELECT ${COLS} FROM customers WHERE phone = ? AND id != ? AND deleted_at IS NULL`, [p, exceptId]);
}

export async function createGuest(input: GuestInput) {
  const user = requirePermission('customers.create');
  const g = clean(input);
  validate(g);
  const { id, stmt } = insertRow('customers', g);
  await db().batch([stmt, auditRow(user.id, 'guest.created', 'customers', id)]);
  return id;
}

export async function updateGuest(id: string, version: number, input: GuestInput) {
  const user = requirePermission('customers.update');
  const g = clean(input);
  if (!input.idNumber) delete (g as Partial<typeof g>).id_last4; // keep the stored last 4 unless a new ID was typed
  validate(g);
  await db().batch([updateRow('customers', id, version, g), auditRow(user.id, 'guest.updated', 'customers', id)]);
}

export async function deleteGuest(id: string, version: number) {
  const user = requirePermission('customers.delete');
  const active = await db().query(`SELECT 1 FROM stays WHERE customer_id = ? AND status IN ('reserved','checked_in') AND deleted_at IS NULL`, [id]);
  check({ guest: active.length > 0 && 'This guest has a current or upcoming stay.' });
  await db().batch([softDeleteRow('customers', id, version), auditRow(user.id, 'guest.deleted', 'customers', id)]);
}
