import { and, asc, eq, gte, lte, ne, sql } from 'drizzle-orm'
import type { Db } from './db/index.ts'
import { BOOKING_STATUSES, bookings, user } from './db/schema.ts'

// The bookings: every rule about what may be stored, and the shape the API returns.
// Callers hand in already-typed fields (the route checks the request's shape) and get a
// tagged result back; turning a reason into HTTP and French copy is the route's job.

export type Status = (typeof BOOKING_STATUSES)[number]

// What a member writes: everything but the booker, which is always the signed-in member.
export type BookingDraft = { title: string; start_date: string; end_date: string; status: Status }

// A booking as the API returns it: the columns under their Supabase names, which the SPA
// already reads, and the booker's display name joined in. `title` and the dates can be null
// only on imported rows (see `schema.ts`).
export type Booking = {
  id: number
  title: string | null
  start_date: string | null
  end_date: string | null
  status: Status
  created_at: string
  booker: string | null
  booker_name: string | null
}

export type Refusal =
  | { ok: false; reason: 'not-found' }
  // Only the booker may edit; a booking whose booker was deleted can no longer be.
  | { ok: false; reason: 'forbidden' }
  | { ok: false; reason: 'empty-title' }
  | { ok: false; reason: 'inverted-range' }
  // Shares at least one calendar day with `conflict`, whatever either one's status.
  | { ok: false; reason: 'conflict'; conflict: Booking }

export type Result = { ok: true; booking: Booking } | Refusal

// A booker who has not chosen a display name yet is shown by the part of their email before
// the `@`, as BookingCard did under Supabase; the address itself never leaves the server.
// Null once the booker is deleted.
const BOOKING_COLUMNS = {
  id: bookings.id,
  title: bookings.title,
  start_date: bookings.startDate,
  end_date: bookings.endDate,
  status: bookings.status,
  created_at: bookings.createdAt,
  booker: bookings.booker,
  booker_name: sql<string | null>`coalesce(nullif(${user.name}, ''), substr(${user.email}, 1, instr(${user.email}, '@') - 1))`,
}

// `Db` or the transaction handed to `db.transaction`: both run the same queries.
type Queryable = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

export function createBookings(db: Db) {
  const select = (q: Queryable) => q.select(BOOKING_COLUMNS).from(bookings).leftJoin(user, eq(bookings.booker, user.id))
  const byId = (q: Queryable, id: number): Booking | undefined => select(q).where(eq(bookings.id, id)).get()

  // The first booking, other than `except`, holding any day from `start` to `end`. Civil
  // dates sort as text, so two ranges meet exactly when each starts before the other ends.
  // Rows with no dates (imported) hold no day: the comparisons are null and match nothing.
  const firstConflict = (q: Queryable, start: string, end: string, except?: number) =>
    select(q)
      .where(and(lte(bookings.startDate, end), gte(bookings.endDate, start), except === undefined ? undefined : ne(bookings.id, except)))
      .orderBy(asc(bookings.startDate))
      .get()

  // The refusal for a title or range breaking a rule, if any. A missing value is not checked:
  // edits only judge what they change.
  const refusal = (q: Queryable, { title, start, end }: { title?: string; start?: string; end?: string }, except?: number): Refusal | undefined => {
    if (title !== undefined && title.trim() === '') return { ok: false, reason: 'empty-title' }
    if (start === undefined || end === undefined) return undefined
    if (start > end) return { ok: false, reason: 'inverted-range' }
    const conflict = firstConflict(q, start, end, except)
    if (conflict) return { ok: false, reason: 'conflict', conflict }
    return undefined
  }

  return {
    // Bookings that have not finished by `from`, so stays in progress are included, in order
    // of arrival.
    list(from: string): Booking[] {
      return select(db).where(gte(bookings.endDate, from)).orderBy(asc(bookings.startDate)).all()
    },

    // A new booking held by `booker`. The overlap check and the insert share a transaction,
    // so two members cannot both take the same days.
    create(booker: string, draft: BookingDraft): Result {
      return db.transaction((tx) => {
        const refused = refusal(tx, { title: draft.title, start: draft.start_date, end: draft.end_date })
        if (refused) return refused
        const { id } = tx
          .insert(bookings)
          .values({ title: draft.title.trim(), startDate: draft.start_date, endDate: draft.end_date, status: draft.status, booker })
          .returning({ id: bookings.id })
          .get()
        return { ok: true, booking: byId(tx, id)! }
      })
    },

    // Changes `changes` on a booking `member` made. The range is judged only when a date
    // actually moves, ignoring the booking itself, so a booking that already overlaps
    // another (from before this rule) can still have its title fixed.
    edit(member: string, id: number, changes: Partial<BookingDraft>): Result {
      return db.transaction((tx) => {
        const booking = byId(tx, id)
        if (!booking) return { ok: false, reason: 'not-found' }
        if (booking.booker !== member) return { ok: false, reason: 'forbidden' }

        const start = changes.start_date ?? booking.start_date ?? undefined
        const end = changes.end_date ?? booking.end_date ?? undefined
        const datesMove = start !== (booking.start_date ?? undefined) || end !== (booking.end_date ?? undefined)
        const refused = refusal(tx, { title: changes.title, ...(datesMove ? { start, end } : {}) }, id)
        if (refused) return refused

        const columns = {
          title: changes.title?.trim(),
          startDate: changes.start_date,
          endDate: changes.end_date,
          status: changes.status,
        }
        if (Object.values(columns).some((value) => value !== undefined)) {
          tx.update(bookings).set(columns).where(eq(bookings.id, id)).run()
        }
        return { ok: true, booking: byId(tx, id)! }
      })
    },

    // Any member may change any booking's status, and nothing else. Status plays no part in
    // overlap, so nothing is checked.
    setStatus(id: number, status: Status): Result {
      if (!byId(db, id)) return { ok: false, reason: 'not-found' }
      db.update(bookings).set({ status }).where(eq(bookings.id, id)).run()
      return { ok: true, booking: byId(db, id)! }
    },

    // Any member may delete any booking (#20 tracks restricting it). Deleting a booking that
    // is already gone succeeds, as it did under Supabase.
    remove(id: number): void {
      db.delete(bookings).where(eq(bookings.id, id)).run()
    },
  }
}

export type Bookings = ReturnType<typeof createBookings>
