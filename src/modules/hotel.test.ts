import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, useDb } from '../db';
import { testDb } from '../db/testDb';
import { migrate } from '../db/migrate';
import * as auth from '../lib/auth';
import * as rooms from './rooms/service';
import * as stays from './stays/service';
import * as folio from './folio/service';
import { hotelReport } from './reports/service';
import { today } from './dates';

// Thursday 2026-12-17, 14:00 in Manila. Fri 18 and Sat 19 are weekend nights.
const at = (iso: string) => vi.setSystemTime(new Date(iso));
const THU_2PM = '2026-12-17T06:00:00Z';

/** Move the clock; the idle timeout has signed the desk out by then, so sign in again (as a new shift would). */
async function later(iso: string) {
  at(iso);
  await auth.signIn('desk', 'desk pass 1');
}

async function asOwner() {
  await auth.signIn('owner', 'owner pass 1');
}
async function asDesk() {
  await auth.signOut();
  await auth.signIn('desk', 'desk pass 1');
}

let types: Record<string, rooms.RoomType>;
let roomByNo: Record<string, rooms.Room>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(THU_2PM);
  await auth.signOut();
  useDb(testDb());
  await migrate(db());
  await auth.createOwner({ name: 'Owner', username: 'owner', password: 'owner pass 1' });
  await asOwner();
  await auth.createUser({ name: 'Desk', username: 'desk', password: 'desk pass 1', role: 'frontdesk' });
  await rooms.loadSampleRooms();
  types = Object.fromEntries((await rooms.listRoomTypes()).map((t) => [t.code, t]));
  roomByNo = Object.fromEntries((await rooms.listRooms()).map((r) => [r.number, r]));
  await asDesk();
});
afterEach(() => vi.useRealTimers());

const book = (over: Partial<stays.ReservationInput> = {}) =>
  stays.createReservation({
    newGuest: { name: 'Maria Santos', phone: '0917 123 4567' },
    roomTypeId: types.STD.id, checkIn: '2026-12-17', checkOut: '2026-12-20', adults: 2, children: 0, source: 'phone', ...over,
  });

describe('setup', () => {
  it('loads 18 sample rooms once, owner only', async () => {
    expect(today()).toBe('2026-12-17');
    expect(Object.keys(roomByNo)).toHaveLength(18);
    await expect(rooms.loadSampleRooms()).rejects.toThrow(/permission/);
    await asOwner();
    await expect(rooms.loadSampleRooms()).rejects.toThrow(/already exist/);
  });
});

describe('rates', () => {
  it('charges weekend rates on Friday and Saturday nights', async () => {
    const q = await stays.quote(types.STD.id, '2026-12-17', '2026-12-20');
    expect(q.nights.map((n) => n.rate)).toEqual([280000, 320000, 320000]);
    expect(q.total).toBe(920000);
    expect((await stays.quote(types.STD.id, '2026-12-17', '2026-12-20', 250000)).total).toBe(750000);
  });

  it('requires a reason for a rate override', async () => {
    await expect(book({ rateOverride: 250000 })).rejects.toThrow(/why the rate/);
    await expect(book({ rateOverride: 250000, rateOverrideReason: 'Repeat guest' })).resolves.toBeTruthy();
  });
});

describe('availability', () => {
  it('never sells more rooms of a type than exist, night by night', async () => {
    await book({ roomTypeId: types.FAM.id, adults: 4 });
    await book({ roomTypeId: types.FAM.id, adults: 2, checkIn: '2026-12-18', checkOut: '2026-12-19' });
    await expect(book({ roomTypeId: types.FAM.id, checkIn: '2026-12-19', checkOut: '2026-12-22' })).resolves.toBeTruthy(); // 19th: one FAM left
    await expect(book({ roomTypeId: types.FAM.id, checkIn: '2026-12-18', checkOut: '2026-12-19' })).rejects.toThrow(/No Family Room/);
    // Leaving on the 20th frees the room for an arrival on the 20th.
    await expect(book({ roomTypeId: types.FAM.id, checkIn: '2026-12-20', checkOut: '2026-12-21' })).resolves.toBeTruthy();
    const a = await stays.availability('2026-12-18', '2026-12-19');
    expect(a.find((t) => t.code === 'FAM')!.free).toBe(0);
    expect(a.find((t) => t.code === 'STD')!.free).toBe(8);
  });

  it('never puts two stays in the same room on the same night', async () => {
    await book({ roomId: roomByNo['101'].id });
    await expect(book({ roomId: roomByNo['101'].id, checkIn: '2026-12-19', checkOut: '2026-12-21' })).rejects.toThrow(/Room 101 is already booked/);
    await expect(book({ roomId: roomByNo['101'].id, checkIn: '2026-12-20', checkOut: '2026-12-21' })).resolves.toBeTruthy();
    await expect(book({ roomId: roomByNo['201'].id })).rejects.toThrow(/Room 201/); // wrong type for STD
    expect((await stays.freeRooms(types.STD.id, '2026-12-17', '2026-12-20')).map((r) => r.number)).not.toContain('101');
  });

  it('rejects too many guests and past dates', async () => {
    await expect(book({ adults: 3 })).rejects.toThrow(/sleeps up to 2/);
    await expect(book({ checkIn: '2026-12-10', checkOut: '2026-12-12' })).rejects.toThrow(/past/);
    await expect(book({ checkOut: '2026-12-17' })).rejects.toThrow(/after arrival/);
  });

  it('out-of-order rooms reduce what can be sold; only the owner sets it', async () => {
    await expect(rooms.setHkStatus(roomByNo['301'].id, 'out_of_order')).rejects.toThrow(/permission/);
    await asOwner();
    await rooms.setHkStatus(roomByNo['301'].id, 'out_of_order');
    await asDesk();
    await book({ roomTypeId: types.STE.id, adults: 2 });
    await expect(book({ roomTypeId: types.STE.id, adults: 2 })).rejects.toThrow(/No Seaview Suite/);
  });
});

describe('check-in, folio and check-out', () => {
  it('runs a full stay: deposit, check-in, extra, payment, check-out', async () => {
    const id = await book({ deposit: { method: 'gcash', amount: 300000, reference: 'GC-88213' } });
    let s = (await stays.getStay(id))!;
    expect(s.number).toBe('RES-000001');
    expect(s.balance_minor).toBe(-300000); // deposit only, no charges yet

    await expect(stays.checkIn(id, s.version, roomByNo['201'].id)).rejects.toThrow(/not a Standard Queen/);
    await stays.checkIn(id, s.version, roomByNo['101'].id);
    s = (await stays.getStay(id))!;
    expect(s.status).toBe('checked_in');
    expect(s.charges_minor).toBe(920000);

    await folio.postExtra(id, { extraId: (await rooms.listExtras()).find((e) => e.name.startsWith('Breakfast'))!.id, qty: 2 });
    await expect(folio.takePayment(id, { method: 'card', amount: 100, reference: '4111 1111 1111 1111' })).rejects.toThrow(/full card/);

    await later('2026-12-20T02:00:00Z'); // Sunday 10:00, departure day
    await expect(stays.checkOut(id, (await stays.getStay(id))!.version)).rejects.toThrow(/balance to pay/);
    expect((await stays.getStay(id))!.status).toBe('checked_in'); // nothing changed

    const f = await folio.getFolio(id);
    expect(f.balance).toBe(920000 + 90000 - 300000);
    await folio.takePayment(id, { method: 'cash', amount: f.balance });
    await stays.checkOut(id, (await stays.getStay(id))!.version);
    expect((await stays.getStay(id))!.status).toBe('checked_out');
    expect((await rooms.listRooms()).find((r) => r.number === '101')!.hk_status).toBe('dirty');
  });

  it('blocks a dirty room unless the desk confirms, and early arrivals', async () => {
    const id = await book({ checkIn: '2026-12-18', checkOut: '2026-12-19' });
    await expect(stays.checkIn(id, (await stays.getStay(id))!.version, roomByNo['102'].id)).rejects.toThrow(/due on/);
    const id2 = await book();
    await rooms.setHkStatus(roomByNo['103'].id, 'dirty');
    const v = (await stays.getStay(id2))!.version;
    await expect(stays.checkIn(id2, v, roomByNo['103'].id)).rejects.toThrow(/not clean/);
    await stays.checkIn(id2, v, roomByNo['103'].id, { allowUncleanRoom: true });
  });

  it('reverses unused nights on early departure and charges extensions', async () => {
    const id = await book();
    await stays.checkIn(id, (await stays.getStay(id))!.version, roomByNo['104'].id);
    await stays.changeDeparture(id, (await stays.getStay(id))!.version, '2026-12-21'); // + Sun night 2,800
    expect((await stays.getStay(id))!.charges_minor).toBe(920000 + 280000);

    await later('2026-12-18T03:00:00Z'); // leaves Friday morning after one night
    const preview = await stays.checkOutPreview(id);
    expect(preview!.departure).toBe('2026-12-18');
    expect(preview!.earlyNights).toBe(3);
    await folio.takePayment(id, { method: 'cash', amount: 280000 });
    const r = await stays.checkOut(id, (await stays.getStay(id))!.version);
    expect(r.earlyNightsReversed).toBe(3);
    const s = (await stays.getStay(id))!;
    expect([s.charges_minor, s.balance_minor, s.check_out]).toEqual([280000, 0, '2026-12-18']);
  });

  it('only the owner voids, and only once; the original stays on the bill', async () => {
    const id = await book();
    await stays.checkIn(id, (await stays.getStay(id))!.version, roomByNo['105'].id);
    const chargeId = await folio.postExtra(id, { extraId: (await rooms.listExtras())[0].id, qty: 1 });
    await expect(folio.voidCharge(chargeId, 'Posted to wrong room')).rejects.toThrow(/permission/);
    await asOwner();
    await folio.voidCharge(chargeId, 'Posted to wrong room');
    await expect(folio.voidCharge(chargeId, 'again')).rejects.toThrow(/already voided/);
    const f = await folio.getFolio(id);
    expect(f.charges.find((c) => c.id === chargeId)!.reversed).toBeTruthy();
    expect(f.chargesTotal).toBe(920000);
  });

  it('cancels with a reason and marks no-shows only once the day has come', async () => {
    const id = await book({ checkIn: '2026-12-22', checkOut: '2026-12-23' });
    await expect(stays.markNoShow(id, (await stays.getStay(id))!.version)).rejects.toThrow(/due on/);
    await expect(stays.cancelReservation(id, (await stays.getStay(id))!.version, ' ')).rejects.toThrow(/reason/);
    await stays.cancelReservation(id, (await stays.getStay(id))!.version, 'Flight cancelled');
    expect((await stays.availability('2026-12-22', '2026-12-23')).find((t) => t.code === 'STD')!.free).toBe(8);
  });
});

describe('reports', () => {
  it('computes occupancy, ADR and payments; owner only', async () => {
    const id = await book();
    await stays.checkIn(id, (await stays.getStay(id))!.version, roomByNo['106'].id);
    await folio.takePayment(id, { method: 'cash', amount: 500000 });
    await expect(hotelReport('2026-12-17', '2026-12-19')).rejects.toThrow(/permission/);
    await asOwner();
    const r = await hotelReport('2026-12-17', '2026-12-19');
    expect(r.available).toBe(18 * 3);
    expect(r.sold).toBe(3);
    expect(r.roomRevenue).toBe(920000);
    expect(r.adr).toBe(306667);
    expect(r.payments).toEqual([{ method: 'cash', total: 500000, count: 1 }]);
  });
});
