import { appConfig } from '../app.config';

/** Hotel dates are local calendar days 'YYYY-MM-DD' in the hotel's timezone. A "night" is named by its check-in day. */
export type Day = string;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: unknown): s is Day => typeof s === 'string' && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: appConfig.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = (now = new Date()): Day => localDay.format(now);

export function addDays(day: Day, n: number): Day {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const nightsBetween = (from: Day, to: Day) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Every night of a stay: check_in .. check_out - 1. */
export function nightsOf(checkIn: Day, checkOut: Day): Day[] {
  const n = nightsBetween(checkIn, checkOut);
  return Array.from({ length: Math.max(0, n) }, (_, i) => addDays(checkIn, i));
}

/** Friday and Saturday nights use the weekend rate. */
export const isWeekendNight = (day: Day) => [5, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

const fmtShort = new Intl.DateTimeFormat(appConfig.locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const fmtLong = new Intl.DateTimeFormat(appConfig.locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const formatDay = (day: Day) => fmtShort.format(new Date(`${day}T00:00:00Z`));
export const formatDayLong = (day: Day) => fmtLong.format(new Date(`${day}T00:00:00Z`));
const fmtTime = new Intl.DateTimeFormat(appConfig.locale, { hour: 'numeric', minute: '2-digit', timeZone: appConfig.timezone });
export const formatTime = (iso: string) => fmtTime.format(new Date(iso));
const fmtStamp = new Intl.DateTimeFormat(appConfig.locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: appConfig.timezone });
export const formatStamp = (iso: string) => fmtStamp.format(new Date(iso));
