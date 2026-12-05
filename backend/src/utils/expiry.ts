import { env } from '../config/env.js';

/**
 * Expiry rules for supplements (pure helpers, no database).
 * A variant is sellable while its best-before date is at least EXPIRY_MIN_SHELF_DAYS away,
 * so a customer never receives a pack that expires soon after delivery.
 */

const DAY = 86_400_000;

/** Start of today (UTC), so comparisons with DATE columns are day-based. */
const today = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Expiry dates before this are too close to sell. */
export const sellableCutoff = (now = new Date()) => new Date(today(now).getTime() + env.EXPIRY_MIN_SHELF_DAYS * DAY);

/** Expiry dates before this (but sellable) go in the owner's "expiring soon" alert. */
export const alertCutoff = (now = new Date()) => new Date(today(now).getTime() + env.EXPIRY_ALERT_DAYS * DAY);

export const isSellable = (expiryDate: Date | null | undefined, now = new Date()) =>
  !expiryDate || expiryDate.getTime() >= sellableCutoff(now).getTime();

export const autoHideOn = () => env.EXPIRY_AUTO_HIDE === 'true';

/**
 * Visibility of a variant after a save (form or bulk upload):
 * - too close to expiry → hidden and flagged, whatever the form says;
 * - previously auto-hidden and now has a good date (new batch) → back on sale;
 * - otherwise → what the owner asked for.
 */
export const visibilityAfterSave = (expiryDate: Date | null | undefined, wantActive: boolean, wasExpiryHidden: boolean, now = new Date()) => {
  if (!autoHideOn()) return { isActive: wantActive, expiryHidden: false };
  if (!isSellable(expiryDate, now)) return { isActive: false, expiryHidden: true };
  if (wasExpiryHidden) return { isActive: true, expiryHidden: false };
  return { isActive: wantActive, expiryHidden: false };
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const fullYear = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/**
 * Read a best-before date the way Indian sellers (and Excel) write it.
 * Accepts 2027-03-31, 31-03-2027, 31/03/2027, 31/03/27, 31.03.2027, 31-Mar-2027, 31 Mar 27, and month-only
 * 03/2027, 03/27, 2027-03, Mar 2027, Mar-27 (month-only means the last day of that month, as printed
 * "Best before 03/2027"). Day comes before month (Indian format).
 * Returns null for empty input, undefined for something unreadable.
 */
export const parseExpiry = (input: unknown): Date | null | undefined => {
  const s = input === null || input === undefined ? '' : String(input).trim();
  if (!s) return null;
  const valid = (y: number, m: number, d: number) => {
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return undefined;
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 ? date : undefined; // rejects 31/02
  };
  const endOfMonth = (y: number, m: number) => (m >= 1 && m <= 12 ? valid(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate()) : undefined);
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(T.*)?$/))) return valid(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) return valid(+m[3], +m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/))) return valid(2000 + +m[3], +m[2], +m[1]); // 31/03/27 (Excel short date)
  if ((m = s.match(/^(\d{1,2})[-/.](\d{4})$/))) return endOfMonth(+m[2], +m[1]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{2})$/))) return endOfMonth(2000 + +m[2], +m[1]); // "EXP 03/27" as printed on packs
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})$/))) return endOfMonth(+m[1], +m[2]);
  if ((m = s.match(/^(\d{1,2})[-/. ]+([A-Za-z]{3,9})[-/., ]+(\d{2}|\d{4})$/)) && monthOf(m[2])) return valid(fullYear(m[3]), monthOf(m[2]), +m[1]);
  if ((m = s.match(/^([A-Za-z]{3,9})[-/., ]+(\d{2}|\d{4})$/)) && monthOf(m[1])) return endOfMonth(fullYear(m[2]), monthOf(m[1]));
  return undefined;
};

/** 2027-03-31 → "31 Mar 2027" (for emails and messages). */
export const formatExpiry = (d: Date) =>
  d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
