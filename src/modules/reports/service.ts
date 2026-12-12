import { appConfig } from '../../app.config';
import { db } from '../../db';
import { requirePermission } from '../../lib/auth';
import { check } from '../../lib/validation';
import { addDays, isDay, nightsBetween, type Day } from '../dates';

/** SQLite modifier turning a UTC ISO timestamp into the hotel's local date, e.g. '+480 minutes' for Manila. */
function localOffset() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: appConfig.timezone, timeZoneName: 'longOffset' }).formatToParts(new Date());
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(parts.find((p) => p.type === 'timeZoneName')?.value ?? '');
  const minutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  return `${minutes >= 0 ? '+' : ''}${minutes} minutes`;
}

export type NightRow = { night: Day; sold: number; revenue: number };

/**
 * Hotel KPIs for nights from..to (inclusive).
 * Occupancy uses today's count of sellable rooms for every night (out-of-order history is not kept).
 */
export async function hotelReport(from: Day, to: Day) {
  requirePermission('reports.view');
  check({ range: (!(isDay(from) && isDay(to)) && 'Choose dates') || (to < from && 'End date is before start date') || (nightsBetween(from, to) > 366 && 'Choose at most a year') });
  const end = addDays(to, 1);
  const off = localOffset();
  const [[{ rooms }], nights, [extras], payments, [counts]] = await Promise.all([
    db().query<{ rooms: number }>("SELECT COUNT(*) AS rooms FROM rooms WHERE active = 1 AND deleted_at IS NULL AND hk_status != 'out_of_order'"),
    db().query<NightRow>(
      `SELECT night, SUM(CASE WHEN reverses_id IS NULL THEN 1 ELSE -1 END) AS sold, SUM(amount_minor) AS revenue
       FROM folio_charges WHERE kind = 'room' AND deleted_at IS NULL AND night >= ? AND night < ? GROUP BY night ORDER BY night`,
      [from, end],
    ),
    db().query<{ revenue: number }>(
      `SELECT COALESCE(SUM(amount_minor), 0) AS revenue FROM folio_charges
       WHERE kind = 'extra' AND deleted_at IS NULL AND date(created_at, ?) >= ? AND date(created_at, ?) < ?`,
      [off, from, off, end],
    ),
    db().query<{ method: string; total: number; count: number }>(
      `SELECT method, SUM(amount_minor) AS total, COUNT(*) AS count FROM folio_payments
       WHERE deleted_at IS NULL AND date(created_at, ?) >= ? AND date(created_at, ?) < ? GROUP BY method ORDER BY total DESC`,
      [off, from, off, end],
    ),
    db().query<{ arrivals: number; no_shows: number; cancelled: number; reservations: number }>(
      `SELECT
         SUM(CASE WHEN status IN ('checked_in','checked_out') AND check_in >= ?1 AND check_in < ?2 THEN 1 ELSE 0 END) AS arrivals,
         SUM(CASE WHEN status = 'no_show' AND check_in >= ?1 AND check_in < ?2 THEN 1 ELSE 0 END) AS no_shows,
         SUM(CASE WHEN status = 'cancelled' AND check_in >= ?1 AND check_in < ?2 THEN 1 ELSE 0 END) AS cancelled,
         SUM(CASE WHEN date(created_at, ?3) >= ?1 AND date(created_at, ?3) < ?2 THEN 1 ELSE 0 END) AS reservations
       FROM stays WHERE deleted_at IS NULL`,
      [from, end, off],
    ),
  ]);
  const nightCount = nightsBetween(from, end);
  const available = Number(rooms) * nightCount;
  const sold = nights.reduce((s, n) => s + Number(n.sold), 0);
  const roomRevenue = nights.reduce((s, n) => s + Number(n.revenue), 0);
  const byNight = new Map(nights.map((n) => [n.night, n]));
  return {
    from, to, rooms: Number(rooms), available, sold, roomRevenue, extrasRevenue: Number(extras.revenue),
    occupancy: available ? sold / available : 0,
    adr: sold ? Math.round(roomRevenue / sold) : 0,
    revpar: available ? Math.round(roomRevenue / available) : 0,
    daily: Array.from({ length: nightCount }, (_, i) => {
      const night = addDays(from, i);
      const n = byNight.get(night);
      return { night, sold: Number(n?.sold ?? 0), revenue: Number(n?.revenue ?? 0), occupancy: rooms ? Number(n?.sold ?? 0) / Number(rooms) : 0 };
    }),
    payments: payments.map((p) => ({ ...p, total: Number(p.total), count: Number(p.count) })),
    counts: { arrivals: Number(counts.arrivals ?? 0), noShows: Number(counts.no_shows ?? 0), cancelled: Number(counts.cancelled ?? 0), reservations: Number(counts.reservations ?? 0) },
  };
}

export type HotelReport = Awaited<ReturnType<typeof hotelReport>>;

/** CSV with a BOM so Excel opens it with the right encoding. */
export function toCsv(rows: (string | number)[][]) {
  const cell = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
