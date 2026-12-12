import { db, type Statement } from '../../db';
import { requirePermission } from '../../lib/auth';
import { getTax } from '../../lib/settings';
import { formatMoney } from '../../lib/money';
import { assignNumber, auditRow, insertRow, nowIso, updateRow } from '../../lib/rows';
import { check } from '../../lib/validation';
import { addDays, formatDay, isDay, nightsBetween, today, type Day } from '../dates';
import { createGuest, type GuestInput } from '../guests/service';
import { nightlyRates, type HkStatus, type RoomType } from '../rooms/service';
import { paymentStmt, type PaymentInput } from '../folio/service';

export type StayStatus = 'reserved' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
export const statusLabels: Record<StayStatus, string> = {
  reserved: 'Reserved', checked_in: 'In house', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show',
};
export const SOURCES = ['walk_in', 'phone', 'email', 'facebook', 'online', 'other'] as const;
export type Source = (typeof SOURCES)[number];
export const sourceLabels: Record<Source, string> = { walk_in: 'Walk-in', phone: 'Phone', email: 'Email', facebook: 'Facebook', online: 'Online', other: 'Other' };

export type Stay = {
  id: string; number: string; status: StayStatus; source: Source;
  customer_id: string; guest_name: string; guest_phone: string | null;
  room_type_id: string; type_name: string; type_code: string; max_guests: number;
  room_id: string | null; room_number: string | null; room_hk: HkStatus | null;
  check_in: Day; check_out: Day; adults: number; children: number;
  rate_override_minor: number | null; rate_override_reason: string | null; notes: string | null;
  checked_in_at: string | null; checked_out_at: string | null; cancel_reason: string | null;
  tax_rate_percent: number | null; prices_include_tax: number | null;
  charges_minor: number; paid_minor: number; balance_minor: number;
  version: number;
};

const STAY_SELECT = `
  SELECT s.id, s.number, s.status, s.source, s.customer_id, g.name AS guest_name, g.phone AS guest_phone,
    s.room_type_id, t.name AS type_name, t.code AS type_code, t.max_guests,
    s.room_id, r.number AS room_number, r.hk_status AS room_hk,
    s.check_in, s.check_out, s.adults, s.children, s.rate_override_minor, s.rate_override_reason, s.notes,
    s.checked_in_at, s.checked_out_at, s.cancel_reason, s.tax_rate_percent, s.prices_include_tax, s.version,
    COALESCE((SELECT SUM(amount_minor) FROM folio_charges c WHERE c.stay_id = s.id AND c.deleted_at IS NULL), 0) AS charges_minor,
    COALESCE((SELECT SUM(amount_minor) FROM folio_payments p WHERE p.stay_id = s.id AND p.deleted_at IS NULL), 0) AS paid_minor,
    COALESCE((SELECT SUM(amount_minor) FROM folio_charges c WHERE c.stay_id = s.id AND c.deleted_at IS NULL), 0)
      - COALESCE((SELECT SUM(amount_minor) FROM folio_payments p WHERE p.stay_id = s.id AND p.deleted_at IS NULL), 0) AS balance_minor
  FROM stays s
  JOIN customers g ON g.id = s.customer_id
  JOIN room_types t ON t.id = s.room_type_id
  LEFT JOIN rooms r ON r.id = s.room_id
  WHERE s.deleted_at IS NULL`;

const ACTIVE = `('reserved','checked_in')`;

// ---------- guards: run AFTER the write, inside the same batch, so the whole batch rolls back if a rule breaks ----------

/** No night of the stay may have more active stays of its room type than sellable rooms of that type. */
function capacityGuard(stayId: string, typeName: string): Statement {
  return {
    sql: `UPDATE stays SET version = version WHERE id = ?1 AND (
            WITH RECURSIVE nights(d) AS (
              SELECT check_in FROM stays WHERE id = ?1
              UNION ALL SELECT date(d, '+1 day') FROM nights WHERE date(d, '+1 day') < (SELECT check_out FROM stays WHERE id = ?1)
            )
            SELECT COALESCE(MAX(n), 0) FROM (
              SELECT (SELECT COUNT(*) FROM stays s WHERE s.room_type_id = (SELECT room_type_id FROM stays WHERE id = ?1)
                        AND s.status IN ${ACTIVE} AND s.deleted_at IS NULL AND s.check_in <= d AND s.check_out > d) AS n
              FROM nights)
          ) <= (SELECT COUNT(*) FROM rooms r WHERE r.room_type_id = (SELECT room_type_id FROM stays WHERE id = ?1)
                  AND r.active = 1 AND r.deleted_at IS NULL AND r.hk_status != 'out_of_order')`,
    params: [stayId],
    expectChanges: 1,
    failMessage: `No ${typeName} room is free for every night of these dates.`,
  };
}

/** An assigned room must be of the stay's type and not overlap another active stay in the same room. */
function roomGuard(stayId: string, roomNumber: string): Statement {
  return {
    sql: `UPDATE stays SET version = version WHERE id = ?1 AND (room_id IS NULL OR (
            (SELECT room_type_id FROM rooms WHERE id = stays.room_id) = stays.room_type_id
            AND NOT EXISTS (SELECT 1 FROM stays o WHERE o.room_id = stays.room_id AND o.id != stays.id
                              AND o.status IN ${ACTIVE} AND o.deleted_at IS NULL
                              AND o.check_in < stays.check_out AND o.check_out > stays.check_in)))`,
    params: [stayId],
    expectChanges: 1,
    failMessage: `Room ${roomNumber} is already booked for some of these nights.`,
  };
}

// ---------- reads ----------

export async function getStay(id: string): Promise<Stay | null> {
  requirePermission('stays.view');
  const [s] = await db().query<Stay>(`${STAY_SELECT} AND s.id = ?`, [id]);
  return s ?? null;
}

export async function stayHistory(customerId: string) {
  requirePermission('stays.view');
  return db().query<Stay>(`${STAY_SELECT} AND s.customer_id = ? ORDER BY s.check_in DESC`, [customerId]);
}

/** The front desk's day: who arrives, who is here, who leaves. */
export async function dayBoard(day: Day = today()) {
  requirePermission('stays.view');
  const [arrivals, late, inHouse] = await Promise.all([
    db().query<Stay>(`${STAY_SELECT} AND s.status = 'reserved' AND s.check_in = ? ORDER BY g.name`, [day]),
    db().query<Stay>(`${STAY_SELECT} AND s.status = 'reserved' AND s.check_in < ? ORDER BY s.check_in`, [day]),
    db().query<Stay>(`${STAY_SELECT} AND s.status = 'checked_in' ORDER BY CAST(r.number AS INTEGER), r.number`),
  ]);
  return {
    arrivals,
    lateArrivals: late, // should have arrived already: check in (after midnight) or mark no-show
    departures: inHouse.filter((s) => s.check_out <= day),
    inHouse: inHouse.filter((s) => s.check_out > day),
  };
}

export async function searchStays(search: string, limit = 20) {
  requirePermission('stays.view');
  const q = `%${search.trim()}%`;
  return db().query<Stay>(
    `${STAY_SELECT} AND (g.name LIKE ? OR s.number LIKE ? OR r.number = ? OR g.phone LIKE ?)
     ORDER BY CASE s.status WHEN 'checked_in' THEN 0 WHEN 'reserved' THEN 1 ELSE 2 END, s.check_in DESC LIMIT ?`,
    [q, q, search.trim(), `%${search.replace(/[^\d]/g, '') || '\u0000'}%`, limit],
  );
}

/** Stays overlapping [from, to) for the room rack (includes departed stays so the past days read correctly). */
export async function rackStays(from: Day, to: Day) {
  requirePermission('stays.view');
  return db().query<Stay>(
    `${STAY_SELECT} AND s.status IN ('reserved','checked_in','checked_out') AND s.check_in < ? AND s.check_out > ? ORDER BY s.check_in`,
    [to, from],
  );
}

export type TypeAvailability = { room_type_id: string; name: string; code: string; max_guests: number; sellable: number; free: number };

/** For each room type: rooms free on EVERY night of [checkIn, checkOut). Pass exceptStayId when editing a stay. */
export async function availability(checkIn: Day, checkOut: Day, exceptStayId = ''): Promise<TypeAvailability[]> {
  requirePermission('stays.view');
  if (!(isDay(checkIn) && isDay(checkOut) && checkOut > checkIn)) return [];
  return db().query<TypeAvailability>(
    `WITH RECURSIVE nights(d) AS (SELECT ?1 UNION ALL SELECT date(d, '+1 day') FROM nights WHERE date(d, '+1 day') < ?2),
     sellable AS (
       SELECT t.id, t.name, t.code, t.max_guests, t.sort_order,
         (SELECT COUNT(*) FROM rooms r WHERE r.room_type_id = t.id AND r.active = 1 AND r.deleted_at IS NULL AND r.hk_status != 'out_of_order') AS n
       FROM room_types t WHERE t.active = 1 AND t.deleted_at IS NULL)
     SELECT st.id AS room_type_id, st.name, st.code, st.max_guests, st.n AS sellable,
       st.n - COALESCE((SELECT MAX((SELECT COUNT(*) FROM stays s WHERE s.room_type_id = st.id AND s.status IN ${ACTIVE}
              AND s.deleted_at IS NULL AND s.id != ?3 AND s.check_in <= d AND s.check_out > d)) FROM nights), 0) AS free
     FROM sellable st ORDER BY st.sort_order, st.name`,
    [checkIn, checkOut, exceptStayId],
  );
}

export type FreeRoom = { id: string; number: string; floor: string | null; hk_status: HkStatus };

/** Rooms of a type with no active stay overlapping the dates. */
export async function freeRooms(roomTypeId: string, checkIn: Day, checkOut: Day, exceptStayId = ''): Promise<FreeRoom[]> {
  requirePermission('stays.view');
  return db().query<FreeRoom>(
    `SELECT r.id, r.number, r.floor, r.hk_status FROM rooms r
     WHERE r.room_type_id = ? AND r.active = 1 AND r.deleted_at IS NULL AND r.hk_status != 'out_of_order'
       AND NOT EXISTS (SELECT 1 FROM stays s WHERE s.room_id = r.id AND s.id != ? AND s.status IN ${ACTIVE}
                         AND s.deleted_at IS NULL AND s.check_in < ? AND s.check_out > ?)
     ORDER BY CASE r.hk_status WHEN 'inspected' THEN 0 WHEN 'clean' THEN 1 ELSE 2 END, CAST(r.number AS INTEGER), r.number`,
    [roomTypeId, exceptStayId, checkOut, checkIn],
  );
}

async function roomType(id: string) {
  const [t] = await db().query<RoomType>('SELECT * FROM room_types WHERE id = ? AND deleted_at IS NULL', [id]);
  check({ roomTypeId: !t && 'Choose a room type' });
  return t;
}

export async function quote(roomTypeId: string, checkIn: Day, checkOut: Day, overrideMinor?: number | null) {
  requirePermission('stays.view');
  const t = await roomType(roomTypeId);
  const nights = nightlyRates(t, checkIn, checkOut, overrideMinor);
  return { nights, total: nights.reduce((sum, n) => sum + n.rate, 0) };
}

// ---------- reservations ----------

export type ReservationInput = {
  guestId?: string;
  newGuest?: GuestInput;
  roomTypeId: string;
  roomId?: string | null;
  checkIn: Day;
  checkOut: Day;
  adults: number;
  children: number;
  source: Source;
  rateOverride?: number | null; // minor units for every night
  rateOverrideReason?: string;
  notes?: string;
  deposit?: PaymentInput | null;
};

const MAX_NIGHTS = 60;

async function validateReservation(i: ReservationInput, existing?: Stay) {
  const t = await roomType(i.roomTypeId);
  const nights = isDay(i.checkIn) && isDay(i.checkOut) ? nightsBetween(i.checkIn, i.checkOut) : 0;
  const isNewArrival = !existing || existing.status === 'reserved';
  check({
    checkIn: (!isDay(i.checkIn) && 'Choose the arrival date') || (isNewArrival && i.checkIn < addDays(today(), -1) && 'Arrival date is in the past'),
    checkOut: (!isDay(i.checkOut) && 'Choose the departure date') || (nights < 1 && 'Departure must be after arrival') || (nights > MAX_NIGHTS && `Stays longer than ${MAX_NIGHTS} nights need to be split`),
    adults: !(Number.isInteger(i.adults) && i.adults >= 1) && 'At least 1 adult',
    children: !(Number.isInteger(i.children) && i.children >= 0) && 'Enter 0 or more',
    guests: i.adults + i.children > t.max_guests && `${t.name} sleeps up to ${t.max_guests}. Add a room or choose a bigger type.`,
    source: !SOURCES.includes(i.source) && 'Choose where the booking came from',
    rateOverrideReason: i.rateOverride != null && !i.rateOverrideReason?.trim() && 'Say why the rate is different',
    rateOverride: i.rateOverride != null && i.rateOverride < 0 && 'Rate cannot be negative',
  });
  if (i.rateOverride != null) requirePermission('stays.rate_override');
  return t;
}

async function roomNumber(roomId: string | null | undefined) {
  if (!roomId) return '';
  const [r] = await db().query<{ number: string }>('SELECT number FROM rooms WHERE id = ? AND deleted_at IS NULL', [roomId]);
  check({ roomId: !r && 'That room no longer exists' });
  return r.number;
}

export async function createReservation(i: ReservationInput): Promise<string> {
  const user = requirePermission('stays.create');
  const t = await validateReservation(i);
  check({ guest: !i.guestId && !i.newGuest?.name?.trim() && 'Choose a guest or enter a new guest name' });
  const room = await roomNumber(i.roomId);

  // Friendly message first; the guards below make it safe.
  const avail = (await availability(i.checkIn, i.checkOut)).find((a) => a.room_type_id === i.roomTypeId);
  check({ roomTypeId: (!avail || avail.free < 1) && `No ${t.name} room is free for every night from ${formatDay(i.checkIn)} to ${formatDay(i.checkOut)}.` });

  const stmts: Statement[] = [];
  let guestId = i.guestId;
  if (!guestId) guestId = await createGuest(i.newGuest!); // own batch: a guest record without a booking is harmless
  const stay = insertRow('stays', {
    customer_id: guestId, room_type_id: i.roomTypeId, room_id: i.roomId || null, check_in: i.checkIn, check_out: i.checkOut,
    adults: i.adults, children: i.children, source: i.source, status: 'reserved',
    rate_override_minor: i.rateOverride ?? null, rate_override_reason: i.rateOverride != null ? i.rateOverrideReason!.trim() : null,
    notes: i.notes?.trim() || null, created_by: user.id,
  });
  stmts.push(stay.stmt, ...assignNumber('stays', stay.id, 'seq.stay', 'RES-'), capacityGuard(stay.id, t.name));
  if (i.roomId) stmts.push(roomGuard(stay.id, room));
  if (i.deposit && i.deposit.amount > 0) stmts.push(paymentStmt(stay.id, { ...i.deposit, isDeposit: true }, user.id));
  stmts.push(auditRow(user.id, 'stay.reserved', 'stays', stay.id, { type: t.code, room: room || undefined, checkIn: i.checkIn, checkOut: i.checkOut }));
  await db().batch(stmts);
  return stay.id;
}

/** Change a reservation that has not checked in yet (dates, type, room, guests, rate, notes). */
export async function updateReservation(id: string, version: number, i: Omit<ReservationInput, 'guestId' | 'newGuest' | 'deposit'>) {
  const user = requirePermission('stays.update');
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'reserved') && 'Only reservations that have not checked in can be changed here.' });
  const t = await validateReservation(i, s!);
  const room = await roomNumber(i.roomId);
  const stmts: Statement[] = [
    updateRow('stays', id, version, {
      room_type_id: i.roomTypeId, room_id: i.roomId || null, check_in: i.checkIn, check_out: i.checkOut, adults: i.adults, children: i.children,
      source: i.source, rate_override_minor: i.rateOverride ?? null, rate_override_reason: i.rateOverride != null ? i.rateOverrideReason!.trim() : null,
      notes: i.notes?.trim() || null,
    }),
    capacityGuard(id, t.name),
  ];
  if (i.roomId) stmts.push(roomGuard(id, room));
  stmts.push(auditRow(user.id, 'stay.updated', 'stays', id, { checkIn: i.checkIn, checkOut: i.checkOut, type: t.code, room: room || undefined }));
  await db().batch(stmts);
}

export async function cancelReservation(id: string, version: number, reason: string) {
  const user = requirePermission('stays.cancel');
  check({ reason: !reason.trim() && 'Give a reason for the cancellation' });
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'reserved') && 'Only reservations that have not checked in can be cancelled.' });
  await db().batch([
    updateRow('stays', id, version, { status: 'cancelled', cancel_reason: reason.trim() }),
    auditRow(user.id, 'stay.cancelled', 'stays', id, { reason: reason.trim(), deposit: s!.paid_minor || undefined }),
  ]);
}

export async function markNoShow(id: string, version: number) {
  const user = requirePermission('stays.cancel');
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'reserved') && 'Only reservations can be marked as no-show.' });
  check({ stay: s!.check_in > today() && `This guest is due on ${formatDay(s!.check_in)}.` });
  await db().batch([updateRow('stays', id, version, { status: 'no_show' }), auditRow(user.id, 'stay.no_show', 'stays', id)]);
}

// ---------- room charges ----------

/** Nights that currently carry a room charge (charged and not reversed). */
async function chargedNights(stayId: string): Promise<Map<Day, string>> {
  const rows = await db().query<{ id: string; night: Day }>(
    `SELECT c.id, c.night FROM folio_charges c WHERE c.stay_id = ? AND c.kind = 'room' AND c.reverses_id IS NULL AND c.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM folio_charges r WHERE r.reverses_id = c.id)`,
    [stayId],
  );
  return new Map(rows.map((r) => [r.night, r.id]));
}

function roomChargeStmts(s: Pick<Stay, 'id' | 'type_name'>, roomNo: string, type: RoomType, from: Day, to: Day, override: number | null, userId: string, skip: Set<Day>) {
  return nightlyRates(type, from, to, override)
    .filter((n) => !skip.has(n.night))
    .map((n) =>
      insertRow('folio_charges', {
        stay_id: s.id, kind: 'room', night: n.night, description: `Room ${roomNo} · ${s.type_name} · ${formatDay(n.night)}`,
        qty: 1, unit_minor: n.rate, amount_minor: n.rate, by_user: userId,
      }).stmt,
    );
}

function reverseNightStmts(stayId: string, nights: Map<Day, string>, fromNight: Day, userId: string, reason: string): Statement[] {
  return [...nights.entries()]
    .filter(([night]) => night >= fromNight)
    .map(([, chargeId]) => ({
      // Copies the charge as a negative row pointing at it; the unique index on reverses_id stops a double reversal.
      sql: `INSERT INTO folio_charges (id, stay_id, kind, night, description, qty, unit_minor, amount_minor, reverses_id, reason, by_user, created_at, updated_at, version)
            SELECT ?, stay_id, 'room', night, 'Reversed: ' || description, 1, -unit_minor, -amount_minor, id, ?, ?, ?, ?, 1
            FROM folio_charges WHERE id = ? AND stay_id = ?`,
      params: [crypto.randomUUID(), reason, userId, nowIso(), nowIso(), chargeId, stayId],
      expectChanges: 1,
    }));
}

// ---------- check-in / changes during the stay / check-out ----------

export async function checkIn(id: string, version: number, roomId: string, opts: { allowUncleanRoom?: boolean } = {}) {
  const user = requirePermission('stays.checkin');
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'reserved') && 'This stay is not waiting for check-in.' });
  const day = today();
  // Arriving after midnight still counts as the booked night (check_in = yesterday).
  check({
    stay: (s!.check_in > day && `This guest is due on ${formatDay(s!.check_in)}. Change the dates to check in early.`) ||
      (s!.check_in < addDays(day, -1) && `This booking started on ${formatDay(s!.check_in)}. Change the arrival date or mark it as a no-show.`),
  });
  const [room] = await db().query<{ number: string; hk_status: HkStatus; room_type_id: string; version: number }>(
    'SELECT number, hk_status, room_type_id, version FROM rooms WHERE id = ? AND active = 1 AND deleted_at IS NULL',
    [roomId],
  );
  check({ roomId: !room && 'Choose a room' });
  check({
    roomId: (room.room_type_id !== s!.room_type_id && `Room ${room.number} is not a ${s!.type_name}. Change the room type first.`) ||
      (room.hk_status === 'out_of_order' && `Room ${room.number} is out of order.`) ||
      (room.hk_status === 'dirty' && !opts.allowUncleanRoom && `Room ${room.number} is not clean yet.`),
  });
  const type = await roomType(s!.room_type_id);
  const tax = await getTax();
  await db().batch([
    updateRow('stays', id, version, {
      status: 'checked_in', room_id: roomId, checked_in_at: nowIso(), tax_rate_percent: tax.ratePercent, prices_include_tax: tax.inclusive ? 1 : 0,
    }),
    roomGuard(id, room.number),
    ...roomChargeStmts(s!, room.number, type, s!.check_in, s!.check_out, s!.rate_override_minor, user.id, new Set((await chargedNights(id)).keys())),
    auditRow(user.id, 'stay.checked_in', 'stays', id, { room: room.number, uncleanRoom: room.hk_status === 'dirty' || undefined }),
  ]);
}

/** Extend or shorten an in-house stay: new nights are charged, removed nights are reversed. */
export async function changeDeparture(id: string, version: number, newCheckOut: Day) {
  const user = requirePermission('stays.update');
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'checked_in') && 'Only in-house stays can be extended or shortened here.' });
  check({
    checkOut: (!isDay(newCheckOut) && 'Choose a date') || (newCheckOut <= s!.check_in && 'Departure must be after arrival') ||
      (newCheckOut < today() && 'Departure cannot be in the past') || (nightsBetween(s!.check_in, newCheckOut) > MAX_NIGHTS && `Stays longer than ${MAX_NIGHTS} nights need to be split`),
  });
  if (newCheckOut === s!.check_out) return;
  const type = await roomType(s!.room_type_id);
  const charged = await chargedNights(id);
  const stmts: Statement[] = [updateRow('stays', id, version, { check_out: newCheckOut })];
  if (newCheckOut > s!.check_out) {
    stmts.push(capacityGuard(id, s!.type_name), roomGuard(id, s!.room_number!));
    stmts.push(...roomChargeStmts(s!, s!.room_number!, type, s!.check_out, newCheckOut, s!.rate_override_minor, user.id, new Set(charged.keys())));
  } else {
    stmts.push(...reverseNightStmts(id, charged, newCheckOut, user.id, 'Stay shortened'));
  }
  stmts.push(auditRow(user.id, newCheckOut > s!.check_out ? 'stay.extended' : 'stay.shortened', 'stays', id, { from: s!.check_out, to: newCheckOut }));
  await db().batch(stmts);
}

/** Move an in-house guest (or a reservation) to another room of the same type. The old room needs cleaning. */
export async function moveRoom(id: string, version: number, roomId: string, reason: string) {
  const user = requirePermission('stays.update');
  const s = await getStay(id);
  check({ stay: (!s || !['reserved', 'checked_in'].includes(s.status)) && 'Only reservations and in-house stays can change rooms.' });
  check({ reason: s!.status === 'checked_in' && !reason.trim() && 'Say why the guest is moving' });
  const room = await roomNumber(roomId);
  const stmts: Statement[] = [updateRow('stays', id, version, { room_id: roomId }), roomGuard(id, room)];
  if (s!.status === 'checked_in' && s!.room_id && s!.room_id !== roomId) {
    stmts.push({ sql: "UPDATE rooms SET hk_status = 'dirty', updated_at = ?, version = version + 1 WHERE id = ?", params: [nowIso(), s!.room_id] });
  }
  stmts.push(auditRow(user.id, 'stay.room_changed', 'stays', id, { from: s!.room_number, to: room, reason: reason.trim() || undefined }));
  await db().batch(stmts);
}

export type CheckOutResult = { earlyNightsReversed: number };

/**
 * Check out. Leaving early reverses the unused nights (at least one night is always charged).
 * The balance must be settled; only the owner (folio.credit) can let a guest leave owing money.
 */
export async function checkOut(id: string, version: number, opts: { allowBalance?: boolean; reason?: string } = {}): Promise<CheckOutResult> {
  const user = requirePermission('stays.checkout');
  const s = await getStay(id);
  check({ stay: (!s || s.status !== 'checked_in') && 'This guest is not checked in.' });
  const day = today();
  check({ stay: s!.check_out < day && `This guest was due out on ${formatDay(s!.check_out)}. Extend the stay to today first so the extra nights are charged.` });
  if (opts.allowBalance) {
    requirePermission('folio.credit');
    check({ reason: !opts.reason?.trim() && 'Say why the guest may leave with a balance' });
  }
  const departure = s!.check_out > day ? (day > s!.check_in ? day : addDays(s!.check_in, 1)) : s!.check_out;
  const charged = await chargedNights(id);
  const reversals = departure < s!.check_out ? reverseNightStmts(id, charged, departure, user.id, 'Early departure') : [];

  const stmts: Statement[] = [
    updateRow('stays', id, version, { status: 'checked_out', checked_out_at: nowIso(), check_out: departure }),
    ...reversals,
  ];
  if (!opts.allowBalance) {
    stmts.push({
      sql: `UPDATE stays SET version = version WHERE id = ?1 AND
              COALESCE((SELECT SUM(amount_minor) FROM folio_charges WHERE stay_id = ?1 AND deleted_at IS NULL), 0)
              - COALESCE((SELECT SUM(amount_minor) FROM folio_payments WHERE stay_id = ?1 AND deleted_at IS NULL), 0) <= 0`,
      params: [id],
      expectChanges: 1,
      failMessage: 'There is a balance to pay. Take the payment, then check out.',
    });
  }
  if (s!.room_id) stmts.push({ sql: "UPDATE rooms SET hk_status = 'dirty', updated_at = ?, version = version + 1 WHERE id = ?", params: [nowIso(), s!.room_id] });
  stmts.push(auditRow(user.id, 'stay.checked_out', 'stays', id, { early: reversals.length || undefined, leftWithBalance: opts.allowBalance ? opts.reason : undefined }));
  await db().batch(stmts);
  return { earlyNightsReversed: reversals.length };
}

/** What checking out now would do, for the confirmation dialog. */
export async function checkOutPreview(id: string) {
  const s = await getStay(id);
  if (!s) return null;
  const day = today();
  const departure = s.check_out > day ? (day > s.check_in ? day : addDays(s.check_in, 1)) : s.check_out;
  const charged = await chargedNights(id);
  let refund = 0;
  if (departure < s.check_out) {
    const rows = await db().query<{ amount_minor: number; night: Day }>(
      `SELECT amount_minor, night FROM folio_charges WHERE id IN (${[...charged.values()].map(() => '?').join(',') || "''"})`,
      [...charged.values()],
    );
    refund = rows.filter((r) => r.night >= departure).reduce((sum, r) => sum + r.amount_minor, 0);
  }
  const balance = s.balance_minor - refund;
  return { departure, overdue: s.check_out < day, earlyNights: nightsBetween(departure, s.check_out), refundedNights: refund, balanceAfter: balance, balanceText: formatMoney(balance) };
}

