import { db, type Statement } from '../../db';
import { requirePermission } from '../../lib/auth';
import { splitTax } from '../../lib/money';
import { getTax } from '../../lib/settings';
import { auditRow, insertRow, nowIso } from '../../lib/rows';
import { check } from '../../lib/validation';

export const PAYMENT_METHODS = ['cash', 'card', 'gcash', 'maya', 'bank', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const methodLabels: Record<PaymentMethod, string> = { cash: 'Cash', card: 'Card', gcash: 'GCash', maya: 'Maya', bank: 'Bank transfer', other: 'Other' };

export type PaymentInput = { method: PaymentMethod; amount: number; reference?: string; isDeposit?: boolean };

export type Charge = {
  id: string; kind: 'room' | 'extra'; night: string | null; description: string; qty: number; unit_minor: number; amount_minor: number;
  reverses_id: string | null; reversed: number; reason: string | null; by_name: string | null; created_at: string;
};
export type Payment = {
  id: string; method: PaymentMethod; amount_minor: number; is_deposit: number; reference: string | null;
  reverses_id: string | null; reversed: number; reason: string | null; by_name: string | null; created_at: string;
};

function validatePayment(p: PaymentInput) {
  const ref = p.reference?.trim() ?? '';
  check({
    method: !PAYMENT_METHODS.includes(p.method) && 'Choose how the guest paid',
    amount: !(Number.isInteger(p.amount) && p.amount > 0) && 'Enter the amount received',
    // Never store a card number: approval codes and last-4 only.
    reference: (/\d{12,19}/.test(ref.replace(/[\s-]/g, '')) && 'Do not enter full card or account numbers. Use the approval code or the last 4 digits.') ||
      (['card', 'gcash', 'maya', 'bank'].includes(p.method) && !ref && 'Enter the reference or approval number'),
  });
}

/** A payment row for any batch (used by deposits on new reservations too). */
export function paymentStmt(stayId: string, p: PaymentInput, userId: string): Statement {
  validatePayment(p);
  return insertRow('folio_payments', {
    stay_id: stayId, method: p.method, amount_minor: p.amount, is_deposit: p.isDeposit ? 1 : 0,
    reference: p.reference?.trim() || null, by_user: userId,
  }).stmt;
}

async function stayStatus(stayId: string) {
  const [s] = await db().query<{ status: string; tax_rate_percent: number | null; prices_include_tax: number | null }>(
    'SELECT status, tax_rate_percent, prices_include_tax FROM stays WHERE id = ? AND deleted_at IS NULL',
    [stayId],
  );
  check({ stay: !s && 'Stay not found' });
  return s;
}

export async function getFolio(stayId: string) {
  requirePermission('folio.view');
  const s = await stayStatus(stayId);
  const [charges, payments] = await Promise.all([
    db().query<Charge>(
      `SELECT c.id, c.kind, c.night, c.description, c.qty, c.unit_minor, c.amount_minor, c.reverses_id, c.reason, c.created_at, u.name AS by_name,
         EXISTS (SELECT 1 FROM folio_charges r WHERE r.reverses_id = c.id) AS reversed
       FROM folio_charges c LEFT JOIN users u ON u.id = c.by_user
       WHERE c.stay_id = ? AND c.deleted_at IS NULL ORDER BY COALESCE(c.night, substr(c.created_at, 1, 10)), c.created_at`,
      [stayId],
    ),
    db().query<Payment>(
      `SELECT p.id, p.method, p.amount_minor, p.is_deposit, p.reference, p.reverses_id, p.reason, p.created_at, u.name AS by_name,
         EXISTS (SELECT 1 FROM folio_payments r WHERE r.reverses_id = p.id) AS reversed
       FROM folio_payments p LEFT JOIN users u ON u.id = p.by_user
       WHERE p.stay_id = ? AND p.deleted_at IS NULL ORDER BY p.created_at`,
      [stayId],
    ),
  ]);
  const chargesTotal = charges.reduce((sum, c) => sum + c.amount_minor, 0);
  const paid = payments.reduce((sum, p) => sum + p.amount_minor, 0);
  // Tax as snapshotted at check-in; before check-in, the current setting.
  const tax = s.tax_rate_percent != null ? { ratePercent: s.tax_rate_percent, inclusive: s.prices_include_tax === 1 } : await getTax();
  const split = splitTax(chargesTotal, tax.ratePercent, tax.inclusive);
  return { charges, payments, chargesTotal, paid, balance: chargesTotal - paid, tax: { ...tax, ...split } };
}

/** Post an extra (from the price list) to a reservation or in-house stay. Custom items/prices need rates.manage. */
export async function postExtra(stayId: string, input: { extraId?: string; description?: string; unit?: number; qty: number }) {
  const user = requirePermission('folio.charge');
  const s = await stayStatus(stayId);
  check({ stay: !['reserved', 'checked_in'].includes(s.status) && 'Charges can only be added before or during the stay.' });
  check({ qty: !(Number.isInteger(input.qty) && input.qty >= 1 && input.qty <= 99) && 'Quantity 1–99' });
  let description: string;
  let unit: number;
  let extraId: string | null = null;
  if (input.extraId) {
    const [e] = await db().query<{ name: string; price_minor: number }>('SELECT name, price_minor FROM extras WHERE id = ? AND active = 1 AND deleted_at IS NULL', [input.extraId]);
    check({ extraId: !e && 'That item is no longer offered' });
    ({ name: description, price_minor: unit } = e);
    extraId = input.extraId;
  } else {
    requirePermission('rates.manage');
    description = input.description?.trim() ?? '';
    unit = input.unit ?? -1;
    check({ description: !description && 'Describe the charge', unit: !(Number.isInteger(unit) && unit > 0) && 'Enter the price' });
  }
  const { id, stmt } = insertRow('folio_charges', {
    stay_id: stayId, kind: 'extra', extra_id: extraId, description, qty: input.qty, unit_minor: unit, amount_minor: unit * input.qty, by_user: user.id,
  });
  await db().batch([stmt, auditRow(user.id, 'folio.charged', 'stays', stayId, { charge: id, description, amount: unit * input.qty })]);
  return id;
}

export async function takePayment(stayId: string, p: PaymentInput) {
  const user = requirePermission('folio.pay');
  const s = await stayStatus(stayId);
  check({ stay: ['cancelled', 'no_show'].includes(s.status) && !p.isDeposit && 'This booking is closed. Reopen it or record the payment on a new stay.' });
  const stmt = paymentStmt(stayId, p, user.id);
  await db().batch([stmt, auditRow(user.id, p.isDeposit ? 'folio.deposit' : 'folio.paid', 'stays', stayId, { method: p.method, amount: p.amount })]);
}

/** Owner only: cancel a charge with a reason (adds a reversing row; the original stays visible). */
export async function voidCharge(chargeId: string, reason: string) {
  const user = requirePermission('folio.void');
  check({ reason: !reason.trim() && 'Give a reason' });
  const [c] = await db().query<{ stay_id: string; reverses_id: string | null; amount_minor: number; description: string }>(
    'SELECT stay_id, reverses_id, amount_minor, description FROM folio_charges WHERE id = ? AND deleted_at IS NULL', [chargeId]);
  check({ charge: (!c && 'Charge not found') || (c.reverses_id != null && 'A reversal cannot be reversed') });
  await db().batch([
    {
      sql: `INSERT INTO folio_charges (id, stay_id, kind, night, extra_id, description, qty, unit_minor, amount_minor, reverses_id, reason, by_user, created_at, updated_at, version)
            SELECT ?, stay_id, kind, night, extra_id, 'Void: ' || description, qty, -unit_minor, -amount_minor, id, ?, ?, ?, ?, 1 FROM folio_charges WHERE id = ?`,
      params: [crypto.randomUUID(), reason.trim(), user.id, nowIso(), nowIso(), chargeId],
      expectChanges: 1,
    },
    auditRow(user.id, 'folio.charge_voided', 'stays', c.stay_id, { charge: chargeId, amount: c.amount_minor, reason: reason.trim() }),
  ]).catch((e) => {
    throw /UNIQUE/.test(String(e)) ? new Error('This charge was already voided.') : e;
  });
}

/** Owner only: void a payment or refund money (a negative payment with the same method). */
export async function voidPayment(paymentId: string, reason: string) {
  const user = requirePermission('folio.void');
  check({ reason: !reason.trim() && 'Give a reason' });
  const [p] = await db().query<{ stay_id: string; reverses_id: string | null; amount_minor: number }>(
    'SELECT stay_id, reverses_id, amount_minor FROM folio_payments WHERE id = ? AND deleted_at IS NULL', [paymentId]);
  check({ payment: (!p && 'Payment not found') || (p.reverses_id != null && 'A reversal cannot be reversed') });
  await db().batch([
    {
      sql: `INSERT INTO folio_payments (id, stay_id, method, amount_minor, is_deposit, reference, reverses_id, reason, by_user, created_at, updated_at, version)
            SELECT ?, stay_id, method, -amount_minor, is_deposit, reference, id, ?, ?, ?, ?, 1 FROM folio_payments WHERE id = ?`,
      params: [crypto.randomUUID(), reason.trim(), user.id, nowIso(), nowIso(), paymentId],
      expectChanges: 1,
    },
    auditRow(user.id, 'folio.payment_voided', 'stays', p.stay_id, { payment: paymentId, amount: p.amount_minor, reason: reason.trim() }),
  ]).catch((e) => {
    throw /UNIQUE/.test(String(e)) ? new Error('This payment was already voided.') : e;
  });
}

/** Owner only: give back money a guest overpaid or a refundable deposit (a negative payment). */
export async function refund(stayId: string, p: PaymentInput & { reason: string }) {
  const user = requirePermission('folio.void');
  check({ reason: !p.reason.trim() && 'Give a reason' });
  validatePayment(p);
  const { balance } = await getFolio(stayId);
  check({ amount: p.amount > -balance && 'You can refund at most the amount the guest has overpaid.' });
  await db().batch([
    insertRow('folio_payments', { stay_id: stayId, method: p.method, amount_minor: -p.amount, reference: p.reference?.trim() || null, reason: p.reason.trim(), by_user: user.id }).stmt,
    auditRow(user.id, 'folio.refunded', 'stays', stayId, { method: p.method, amount: p.amount, reason: p.reason.trim() }),
  ]);
}
