import { db, type Statement } from '../../db';
import { requirePermission } from '../../lib/auth';
import { parseMoney } from '../../lib/money';
import { auditRow, insertRow, softDeleteRow, updateRow } from '../../lib/rows';
import { check } from '../../lib/validation';
import { isWeekendNight, nightsOf, type Day } from '../dates';

export type HkStatus = 'clean' | 'dirty' | 'inspected' | 'out_of_order';
export const hkLabels: Record<HkStatus, string> = { clean: 'Clean', dirty: 'Dirty', inspected: 'Inspected', out_of_order: 'Out of order' };

export type RoomType = {
  id: string; name: string; code: string; max_guests: number;
  weekday_rate_minor: number; weekend_rate_minor: number; description: string | null; sort_order: number; active: number; version: number;
};
export type Room = {
  id: string; number: string; room_type_id: string; type_name: string; type_code: string; floor: string | null;
  hk_status: HkStatus; notes: string | null; active: number; version: number;
};
export type Extra = { id: string; name: string; price_minor: number; active: number; version: number };

// ---------- room types ----------

export async function listRoomTypes(includeInactive = false) {
  requirePermission('rooms.view');
  return db().query<RoomType>(
    `SELECT id, name, code, max_guests, weekday_rate_minor, weekend_rate_minor, description, sort_order, active, version
     FROM room_types WHERE deleted_at IS NULL ${includeInactive ? '' : 'AND active = 1'} ORDER BY sort_order, name`,
  );
}

export type RoomTypeInput = { name: string; code: string; maxGuests: number | string; weekdayRate: string; weekendRate: string; description?: string; sortOrder?: number };

function cleanRoomType(i: RoomTypeInput) {
  const weekday = parseMoney(i.weekdayRate);
  const weekend = parseMoney(i.weekendRate);
  const maxGuests = Number(i.maxGuests);
  check({
    name: !i.name.trim() && 'Name is required',
    code: !/^[A-Za-z0-9]{1,6}$/.test(i.code.trim()) && 'Use 1–6 letters or numbers, e.g. DLX',
    maxGuests: !(Number.isInteger(maxGuests) && maxGuests > 0 && maxGuests <= 20) && 'Enter 1–20',
    weekdayRate: (weekday == null || weekday < 0) && 'Enter a rate, e.g. 3,800',
    weekendRate: (weekend == null || weekend < 0) && 'Enter a rate, e.g. 4,400',
  });
  return {
    name: i.name.trim(), code: i.code.trim().toUpperCase(), max_guests: maxGuests,
    weekday_rate_minor: weekday!, weekend_rate_minor: weekend!, description: i.description?.trim() || null, sort_order: i.sortOrder ?? 0,
  };
}

export async function saveRoomType(input: RoomTypeInput, existing?: { id: string; version: number }) {
  const user = requirePermission('rates.manage');
  const row = cleanRoomType(input);
  const dup = await db().query('SELECT 1 FROM room_types WHERE code = ? AND deleted_at IS NULL AND id != ?', [row.code, existing?.id ?? '']);
  check({ code: dup.length > 0 && 'Another room type already uses this code' });
  if (existing) {
    await db().batch([updateRow('room_types', existing.id, existing.version, row), auditRow(user.id, 'room_type.updated', 'room_types', existing.id, row)]);
    return existing.id;
  }
  const { id, stmt } = insertRow('room_types', row);
  await db().batch([stmt, auditRow(user.id, 'room_type.created', 'room_types', id)]);
  return id;
}

export async function setRoomTypeActive(id: string, version: number, active: boolean) {
  const user = requirePermission('rates.manage');
  await db().batch([updateRow('room_types', id, version, { active: active ? 1 : 0 }), auditRow(user.id, active ? 'room_type.activated' : 'room_type.deactivated', 'room_types', id)]);
}

// ---------- rooms ----------

export async function listRooms(includeInactive = false) {
  requirePermission('rooms.view');
  return db().query<Room>(
    `SELECT r.id, r.number, r.room_type_id, t.name AS type_name, t.code AS type_code, r.floor, r.hk_status, r.notes, r.active, r.version
     FROM rooms r JOIN room_types t ON t.id = r.room_type_id
     WHERE r.deleted_at IS NULL ${includeInactive ? '' : 'AND r.active = 1'}
     ORDER BY t.sort_order, CAST(r.number AS INTEGER), r.number`,
  );
}

export type RoomInput = { number: string; roomTypeId: string; floor?: string; notes?: string };

export async function saveRoom(input: RoomInput, existing?: { id: string; version: number }) {
  const user = requirePermission('rooms.manage');
  const row = { number: input.number.trim(), room_type_id: input.roomTypeId, floor: input.floor?.trim() || null, notes: input.notes?.trim() || null };
  check({ number: !row.number && 'Room number is required', roomTypeId: !row.room_type_id && 'Choose a room type' });
  const dup = await db().query('SELECT 1 FROM rooms WHERE number = ? AND deleted_at IS NULL AND id != ?', [row.number, existing?.id ?? '']);
  check({ number: dup.length > 0 && `Room ${row.number} already exists` });
  if (existing) {
    // A room with future or current stays cannot silently change type: that would break type availability.
    const busy = await db().query(
      `SELECT 1 FROM stays WHERE room_id = ? AND status IN ('reserved','checked_in') AND deleted_at IS NULL AND room_type_id != ?`,
      [existing.id, row.room_type_id],
    );
    check({ roomTypeId: busy.length > 0 && 'This room has upcoming stays of its current type. Move them first.' });
    await db().batch([updateRow('rooms', existing.id, existing.version, row), auditRow(user.id, 'room.updated', 'rooms', existing.id, row)]);
    return existing.id;
  }
  const { id, stmt } = insertRow('rooms', row);
  await db().batch([stmt, auditRow(user.id, 'room.created', 'rooms', id)]);
  return id;
}

export async function setRoomActive(id: string, version: number, active: boolean) {
  const user = requirePermission('rooms.manage');
  if (!active) {
    const busy = await db().query(`SELECT 1 FROM stays WHERE room_id = ? AND status IN ('reserved','checked_in') AND deleted_at IS NULL`, [id]);
    check({ room: busy.length > 0 && 'This room has current or upcoming stays. Move them first.' });
  }
  await db().batch([updateRow('rooms', id, version, { active: active ? 1 : 0 }), auditRow(user.id, active ? 'room.activated' : 'room.deactivated', 'rooms', id)]);
}

/** Housekeeping. Front desk may set clean/dirty/inspected; taking a room out of order changes sellable capacity, so it needs rooms.manage. */
export async function setHkStatus(roomId: string, status: HkStatus, note?: string) {
  const user = requirePermission(status === 'out_of_order' ? 'rooms.manage' : 'rooms.status');
  const [room] = await db().query<{ hk_status: HkStatus; version: number }>('SELECT hk_status, version FROM rooms WHERE id = ? AND deleted_at IS NULL', [roomId]);
  check({ room: !room && 'Room not found' });
  if (room.hk_status === 'out_of_order' && status !== 'out_of_order') requirePermission('rooms.manage');
  if (status === 'out_of_order') {
    const busy = await db().query(`SELECT 1 FROM stays WHERE room_id = ? AND status = 'checked_in' AND deleted_at IS NULL`, [roomId]);
    check({ room: busy.length > 0 && 'A guest is in this room. Move them before taking it out of order.' });
  }
  await db().batch([
    updateRow('rooms', roomId, room.version, { hk_status: status }),
    auditRow(user.id, 'room.hk_status', 'rooms', roomId, { from: room.hk_status, to: status, note: note || undefined }),
  ]);
}

// ---------- extras ----------

export async function listExtras(includeInactive = false) {
  requirePermission('rooms.view');
  return db().query<Extra>(`SELECT id, name, price_minor, active, version FROM extras WHERE deleted_at IS NULL ${includeInactive ? '' : 'AND active = 1'} ORDER BY name`);
}

export async function saveExtra(input: { name: string; price: string }, existing?: { id: string; version: number }) {
  const user = requirePermission('rates.manage');
  const price = parseMoney(input.price);
  check({ name: !input.name.trim() && 'Name is required', price: (price == null || price < 0) && 'Enter a price, e.g. 450' });
  const row = { name: input.name.trim(), price_minor: price! };
  if (existing) {
    await db().batch([updateRow('extras', existing.id, existing.version, row), auditRow(user.id, 'extra.updated', 'extras', existing.id, row)]);
    return existing.id;
  }
  const { id, stmt } = insertRow('extras', row);
  await db().batch([stmt, auditRow(user.id, 'extra.created', 'extras', id)]);
  return id;
}

export async function deleteExtra(id: string, version: number) {
  const user = requirePermission('rates.manage');
  await db().batch([softDeleteRow('extras', id, version), auditRow(user.id, 'extra.deleted', 'extras', id)]);
}

// ---------- rates ----------

export type NightRate = { night: Day; rate: number; weekend: boolean };

/** The price of each night for a room type, or the override for every night. */
export function nightlyRates(type: Pick<RoomType, 'weekday_rate_minor' | 'weekend_rate_minor'>, checkIn: Day, checkOut: Day, override?: number | null): NightRate[] {
  return nightsOf(checkIn, checkOut).map((night) => {
    const weekend = isWeekendNight(night);
    return { night, weekend, rate: override ?? (weekend ? type.weekend_rate_minor : type.weekday_rate_minor) };
  });
}

// ---------- first setup ----------

export async function hasRooms() {
  const [{ n }] = await db().query<{ n: number }>('SELECT COUNT(*) AS n FROM rooms WHERE deleted_at IS NULL');
  return Number(n) > 0;
}

/** Owner-only, empty database only: 18 rooms in four types plus common extras. No guests, no bookings. */
export async function loadSampleRooms() {
  const user = requirePermission('rooms.manage');
  if (await hasRooms()) throw new Error('Rooms already exist. Sample rooms can only be loaded into an empty hotel.');
  const types = [
    { code: 'STD', name: 'Standard Queen', max_guests: 2, weekday: 280000, weekend: 320000, rooms: ['101', '102', '103', '104', '105', '106', '107', '108'], floor: '1', d: 'Queen bed, garden side' },
    { code: 'DLX', name: 'Deluxe King', max_guests: 2, weekday: 380000, weekend: 440000, rooms: ['201', '202', '203', '204', '205', '206'], floor: '2', d: 'King bed, balcony' },
    { code: 'FAM', name: 'Family Room', max_guests: 4, weekday: 520000, weekend: 580000, rooms: ['207', '208'], floor: '2', d: 'Two queen beds' },
    { code: 'STE', name: 'Seaview Suite', max_guests: 3, weekday: 750000, weekend: 850000, rooms: ['301', '302'], floor: '3', d: 'Separate living area, sea view' },
  ];
  const stmts: Statement[] = [];
  types.forEach((t, i) => {
    const type = insertRow('room_types', { code: t.code, name: t.name, max_guests: t.max_guests, weekday_rate_minor: t.weekday, weekend_rate_minor: t.weekend, description: t.d, sort_order: i });
    stmts.push(type.stmt, ...t.rooms.map((number) => insertRow('rooms', { number, room_type_id: type.id, floor: t.floor, hk_status: 'clean' }).stmt));
  });
  for (const [name, price] of [['Extra bed', 80000], ['Breakfast (per person)', 45000], ['Laundry bag', 35000], ['Minibar item', 12000], ['Late check-out', 100000], ['Airport transfer', 60000]] as const) {
    stmts.push(insertRow('extras', { name, price_minor: price }).stmt);
  }
  stmts.push(auditRow(user.id, 'setup.sample_rooms_loaded', 'rooms', null));
  await db().batch(stmts);
}
