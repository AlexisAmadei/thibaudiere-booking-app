import type { Booking, BookingStatus } from '../api/booking.ts';
import { storedDayKey, type DayKey } from './occupancy.ts';

/** What the booking list is narrowed by. An absent or empty criterion keeps everything. */
export interface BookingFilter {
  /** Matched against the title and the booker's display name, ignoring case and accents. */
  text?: string;
  status?: BookingStatus | '';
  /** First day of the range: bookings ending before it are dropped. */
  from?: DayKey;
  /** Last day of the range: bookings starting after it are dropped. */
  to?: DayKey;
  /** The booker's member id. */
  booker?: string;
}

/** The filter with nothing set, as the list's controls start: every booking shows. */
export const NO_FILTER = { text: '', status: '', booker: '', from: '', to: '' } satisfies BookingFilter;

/** A member who made at least one of the listed bookings. */
export interface Booker {
  id: string;
  name: string;
}

/**
 * Lower case, accents stripped, typographic apostrophes and œ / æ spelled out, so
 * "Hélène" matches "helene" and a typed "d'ete" matches a stored "d’été".
 */
function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[’‘ʼ`]/g, "'")
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae');
}

/** True when any criterion of `filter` holds something besides blanks. */
export function isFiltered(filter: BookingFilter): boolean {
  return Object.values(filter).some((value) => typeof value === 'string' && value.trim() !== '');
}

/** The bookings matching every criterion of `filter`, in their original order. */
export function filterBookings(bookings: Booking[], filter: BookingFilter): Booking[] {
  const text = fold(filter.text?.trim() ?? '');
  // A range typed back to front means the same days.
  const [from, to] = filter.from && filter.to && filter.from > filter.to
    ? [filter.to, filter.from]
    : [filter.from, filter.to];

  return bookings.filter((booking) => {
    if (text && !fold(booking.title).includes(text) && !fold(booking.booker_name ?? '').includes(text)) {
      return false;
    }
    if (filter.status && booking.status !== filter.status) return false;
    if (filter.booker && booking.booker !== filter.booker) return false;
    // Civil dates compare lexicographically in chronological order.
    if (from && storedDayKey(booking.end_date) < from) return false;
    if (to && storedDayKey(booking.start_date) > to) return false;
    return true;
  });
}

/**
 * Each member who made one of `bookings`, once, sorted by name. Bookings whose
 * booker has been deleted have no one to offer and are skipped.
 */
export function bookersOf(bookings: Booking[]): Booker[] {
  const byId = new Map<string, string>();
  bookings.forEach((booking) => {
    if (booking.booker && booking.booker_name) byId.set(booking.booker, booking.booker_name);
  });
  return [...byId]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
