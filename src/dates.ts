/**
 * Employers mostly publish a calendar date with no clock time, so posting dates are
 * kept as YYYY-MM-DD strings and ages are counted in whole calendar days.
 */
export type PostedBasis = 'date' | 'datetime' | 'relative' | 'none';

export interface Posted {
  on: string | null;
  basis: PostedBasis;
  /** Set when the site only says something like "30+ days ago". */
  atLeastDaysOld?: number;
}

export const UNDATED: Posted = { on: null, basis: 'none' };

export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`. Positive when `to` is later. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

const isRealDate = (y: number, m: number, d: number): boolean => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

const iso = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Reads the date formats hiring systems publish. Returns UNDATED for anything it cannot read with certainty. */
export function parseEmployerDate(value: unknown, timeZone: string): Posted {
  if (typeof value === 'number' && Number.isFinite(value) && value > 1e11) {
    return { on: localDate(new Date(value), timeZone), basis: 'datetime' };
  }
  if (typeof value !== 'string') return UNDATED;
  const text = value.trim();
  if (!text) return UNDATED;

  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (match) {
    const [y, m, d] = match.slice(1).map(Number) as [number, number, number];
    return isRealDate(y, m, d) ? { on: iso(y, m, d), basis: 'date' } : UNDATED;
  }
  match = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(text);
  if (match) {
    const [y, m, d] = match.slice(1, 4).map(Number) as [number, number, number];
    if (!isRealDate(y, m, d)) return UNDATED;
    // Midnight with no zone, or midnight UTC, is a calendar date wearing a clock.
    const midnight = match[4] === '00' && match[5] === '00' && (match[6] ?? '00') === '00';
    if (!match[7] || (midnight && /^z$|^[+-]00:?00$/i.test(match[7]))) return { on: iso(y, m, d), basis: 'date' };
    const at = new Date(text.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    return Number.isNaN(at.getTime()) ? UNDATED : { on: localDate(at, timeZone), basis: 'datetime' };
  }
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) {
    const [m, d, y] = match.slice(1).map(Number) as [number, number, number];
    return isRealDate(y, m, d) ? { on: iso(y, m, d), basis: 'date' } : UNDATED;
  }
  match = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(text);
  if (match) {
    const m = MONTHS.indexOf(match[1]!.slice(0, 3).toLowerCase()) + 1;
    const [d, y] = [Number(match[2]), Number(match[3])];
    return m > 0 && isRealDate(y, m, d) ? { on: iso(y, m, d), basis: 'date' } : UNDATED;
  }
  // "Thu Dec 17 00:00:00 UTC 2026"
  match = /^[a-z]{3}\s+([a-z]{3})\s+(\d{1,2})\s+(\d{2}:\d{2}:\d{2})\s+UTC\s+(\d{4})$/i.exec(text);
  if (match) {
    const m = MONTHS.indexOf(match[1]!.toLowerCase()) + 1;
    return m > 0 ? parseEmployerDate(`${iso(Number(match[4]), m, Number(match[2]))}T${match[3]}Z`, timeZone) : UNDATED;
  }
  return UNDATED;
}

/** Reads labels such as "Posted Today" or "Posted 5 Days Ago", counted from the day of the scan. */
export function parseRelativePosted(label: string | null | undefined, today: string): Posted {
  const text = (label ?? '').toLowerCase();
  if (/\b(today|just posted|\d+ (?:hours?|minutes?) ago)\b/.test(text)) return { on: today, basis: 'relative' };
  if (/\byesterday\b/.test(text)) return { on: addDays(today, -1), basis: 'relative' };
  const match = /(\d+)(\+?)\s*days?\s*ago/.exec(text);
  if (!match) return UNDATED;
  const days = Number(match[1]);
  if (match[2]) return { on: null, basis: 'none', atLeastDaysOld: days };
  return { on: addDays(today, -days), basis: 'relative' };
}

/**
 * The first employer date we trust is kept for good. A later date means the employer
 * refreshed the posting, which must not make an old job look new.
 */
export function keepOriginalDate(known: Posted, incoming: Posted): { posted: Posted; refreshedOn: string | null } {
  if (!incoming.on) return { posted: known, refreshedOn: null };
  if (!known.on) return { posted: incoming, refreshedOn: null };
  if (incoming.on < known.on) return { posted: incoming, refreshedOn: null };
  // An exact date replaces one we had worked out from "N days ago" when they agree within a day.
  if (known.basis === 'relative' && incoming.basis !== 'relative' && daysBetween(known.on, incoming.on) <= 1) {
    return { posted: incoming, refreshedOn: null };
  }
  return { posted: known, refreshedOn: incoming.on > known.on ? incoming.on : null };
}

/** A date more than a day in the future is not a posting date we can stand behind. */
export const isPlausiblePosted = (on: string, today: string): boolean => daysBetween(today, on) <= 1;
