// Generated from frontend/src/lib/utils/format.ts by mobile/tools/sync-web.js. Edit the web file, then run `npm run sync:api`.
import type { Money } from '../api/types';
import { US_TIME_ZONE, zoneLabel } from './us-time';

// A bare day or a zone-less picker value is already a wall-clock date: show it as written; real instants show in the US zone.
const NAIVE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const asDate = (value: string | Date, tz: string): [Date, string] =>
  typeof value === 'string' && NAIVE.test(value) ? [new Date(`${value.length === 10 ? `${value}T00:00` : value.slice(0, 16)}:00Z`), 'UTC'] : [typeof value === 'string' ? new Date(value) : value, tz];

/** Backend money is integer minor units + ISO currency. Render as currency. */
export function formatMoney(m: Money | undefined | null): string {
  if (!m) return '-';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: m.currency,
      // Whole dollars stay whole ($45); anything with cents shows them ($2.50), so a fee or discount is never rounded away.
      minimumFractionDigits: m.amount % 100 === 0 ? 0 : 2,
      maximumFractionDigits: m.amount % 100 === 0 ? 0 : 2,
    }).format(m.amount / 100);
  } catch {
    return `${(m.amount / 100).toFixed(m.amount % 100 === 0 ? 0 : 2)} ${m.currency}`;
  }
}

/** A wall-clock "HH:mm" as US guests read it: "10:00 AM". */
export function formatClock(t: string): string {
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return t;
  return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** "Dec 12, 2026", read in the car's (default US Central) zone, never the viewer's device zone. */
export function formatDate(value: string | Date, tz: string = US_TIME_ZONE): string {
  const [d, zone] = asDate(value, tz);
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone });
}

/**
 * A calendar date with no time of day: a birthday, a licence or document expiry. These are stored as midnight UTC,
 * so they must be shown in UTC; a viewer in Texas would otherwise see the day before.
 */
export function formatDay(value: string | Date): string {
  const d = typeof value === 'string' ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value) : value;
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "Dec 12, 10:00 AM CST", labelled so nobody reads it as their own local time. */
export function formatDateTime(value: string | Date, tz: string = US_TIME_ZONE): string {
  const [d, zone] = asDate(value, tz);
  const text = d.toLocaleString('en-US', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: zone });
  return zone === 'UTC' ? text : `${text} ${zoneLabel(d, zone)}`;
}

export function formatDateRange(start: string | Date, end: string | Date, tz: string = US_TIME_ZONE): string {
  return `${formatDate(start, tz)} → ${formatDate(end, tz)}`;
}

/** Stored fuel-type values are internal; a US audience reads "Gas", not "petrol". */
export const FUEL_LABEL: Record<'petrol' | 'diesel' | 'hybrid' | 'ev', string> = {
  petrol: 'Gas', diesel: 'Diesel', hybrid: 'Hybrid', ev: 'Electric',
};

/** The app stores distance in km; a US audience reads miles. */
export const kmToMiles = (km: number) => Math.round(km * 0.621371);
export const milesToKm = (mi: number) => Math.round(mi / 0.621371);
/** Per-mile money from a per-km amount (minor units). */
export const perKmToPerMile = (cents: number) => Math.round(cents / 0.621371);
export const perMileToPerKm = (cents: number) => Math.round(cents * 0.621371);

/** 'YYYY-MM' to 'Jan'…'Dec', for chart axes. */
export function monthShort(m: string): string {
  return ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m.split('-')[1])] ?? m;
}

/** License plates read as one block, e.g. 'XXY 6878' shows as 'XXY6878'. */
export function formatPlate(p?: string | null): string {
  return (p ?? '').replace(/\s+/g, '').toUpperCase();
}
