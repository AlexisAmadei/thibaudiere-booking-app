import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBookings, type Booking, type BookingDraft, type Result } from './bookings.ts'
import { addMember, freshDatabase, SUPABASE_HASH } from './test-support.ts'

// The bookings over a freshly migrated database with two members, Camille and Louis.
function setup() {
  const db = freshDatabase()
  return {
    db,
    bookings: createBookings(db),
    camille: addMember(db, 'camille@example.test', SUPABASE_HASH, 'Camille'),
    louis: addMember(db, 'louis@example.test', SUPABASE_HASH, 'Louis'),
  }
}

const NOEL: BookingDraft = { title: 'Noël', start_date: '2026-12-24', end_date: '2026-12-27', status: 'CONFIRMED' }

function made(result: Result): Booking {
  assert.ok(result.ok, JSON.stringify(result))
  return result.booking
}

function refusedFor(result: Result) {
  assert.ok(!result.ok, JSON.stringify(result))
  return result.reason
}

test('a booking is held by its booker, with their display name', () => {
  const { bookings, camille } = setup()
  const noel = made(bookings.create(camille, NOEL))
  assert.deepEqual({ ...noel, id: undefined, created_at: undefined }, {
    ...NOEL,
    id: undefined,
    created_at: undefined,
    booker: camille,
    booker_name: 'Camille',
  })
  assert.deepEqual(bookings.list('2026-01-01'), [noel])
})

test('a title is stored trimmed, and one that is blank is refused', () => {
  const { bookings, camille } = setup()
  assert.equal(made(bookings.create(camille, { ...NOEL, title: '  Noël  ' })).title, 'Noël')
  for (const title of ['', '   ']) {
    assert.equal(refusedFor(bookings.create(camille, { ...NOEL, title, start_date: '2027-01-10', end_date: '2027-01-11' })), 'empty-title')
  }
  assert.equal(bookings.list('2026-01-01').length, 1)
})

test('a booking may last a single day, but cannot end before it starts', () => {
  const { bookings, camille } = setup()
  made(bookings.create(camille, { ...NOEL, start_date: '2026-12-24', end_date: '2026-12-24' }))
  assert.equal(refusedFor(bookings.create(camille, { ...NOEL, start_date: '2027-01-05', end_date: '2027-01-04' })), 'inverted-range')
})

test('no two bookings share a calendar day, whatever their status', () => {
  const { bookings, camille, louis } = setup()
  const noel = made(bookings.create(camille, NOEL))

  for (const status of ['CONFIRMED', 'PENDING'] as const) {
    for (const [start_date, end_date] of [
      ['2026-12-20', '2026-12-24'], // ends on its first day
      ['2026-12-27', '2026-12-30'], // starts on its last day
      ['2026-12-25', '2026-12-25'], // inside it
      ['2026-12-01', '2027-01-31'], // around it
    ]) {
      const result = bookings.create(louis, { title: 'Chez Louis', start_date, end_date, status })
      assert.ok(!result.ok && result.reason === 'conflict', `${status} ${start_date}..${end_date}`)
      assert.equal(result.conflict.id, noel.id)
    }
  }

  // The days on either side are free.
  made(bookings.create(louis, { title: 'Avant', start_date: '2026-12-20', end_date: '2026-12-23', status: 'PENDING' }))
  made(bookings.create(louis, { title: 'Après', start_date: '2026-12-28', end_date: '2026-12-30', status: 'PENDING' }))
})

test('the booker edits their booking', () => {
  const { bookings, camille } = setup()
  const noel = made(bookings.create(camille, NOEL))
  const changes: BookingDraft = { title: 'Noël en famille', start_date: '2026-12-23', end_date: '2026-12-28', status: 'PENDING' }
  assert.deepEqual(made(bookings.edit(camille, noel.id, changes)), { ...noel, ...changes })
})

test('an edit is held to the same rules, but a booking never conflicts with itself', () => {
  const { bookings, camille, louis } = setup()
  const noel = made(bookings.create(camille, NOEL))
  made(bookings.create(louis, { title: 'Nouvel an', start_date: '2026-12-30', end_date: '2027-01-02', status: 'CONFIRMED' }))

  assert.equal(made(bookings.edit(camille, noel.id, { start_date: '2026-12-25', end_date: '2026-12-29' })).end_date, '2026-12-29')
  assert.equal(refusedFor(bookings.edit(camille, noel.id, { end_date: '2026-12-30' })), 'conflict')
  assert.equal(refusedFor(bookings.edit(camille, noel.id, { end_date: '2026-12-20' })), 'inverted-range')
  assert.equal(refusedFor(bookings.edit(camille, noel.id, { title: ' ' })), 'empty-title')
})

test('a booking that already overlaps another can still be edited, as long as its days stay put', () => {
  const { db, bookings, camille, louis } = setup()
  const noel = made(bookings.create(camille, NOEL))
  // An overlap from before the rule, as the import may have brought.
  db.$client
    .prepare("insert into bookings (title, start_date, end_date, status, booker) values ('Doublon', '2026-12-26', '2026-12-28', 'PENDING', ?)")
    .run(louis)
  const doublon = bookings.list('2026-01-01').find((b) => b.title === 'Doublon')!

  assert.equal(made(bookings.edit(louis, doublon.id, { title: 'Doublon corrigé', start_date: '2026-12-26', end_date: '2026-12-28' })).title, 'Doublon corrigé')
  assert.equal(refusedFor(bookings.edit(louis, doublon.id, { end_date: '2026-12-29' })), 'conflict')
  assert.equal(made(bookings.edit(camille, noel.id, { status: 'PENDING' })).status, 'PENDING')
})

test('only the booker edits a booking', () => {
  const { bookings, camille, louis } = setup()
  const noel = made(bookings.create(camille, NOEL))
  assert.equal(refusedFor(bookings.edit(louis, noel.id, { title: 'Chez Louis' })), 'forbidden')
  assert.deepEqual(bookings.list('2026-01-01'), [noel])
})

test('a booking whose booker was deleted can no longer be edited', () => {
  const { db, bookings, camille } = setup()
  const noel = made(bookings.create(camille, NOEL))
  db.$client.prepare('delete from user where id = ?').run(camille)
  assert.equal(refusedFor(bookings.edit(camille, noel.id, { title: 'Encore moi' })), 'forbidden')
})

test('editing or changing the status of a booking that does not exist is not found', () => {
  const { bookings, camille } = setup()
  assert.equal(refusedFor(bookings.edit(camille, 999, { title: 'Fantôme' })), 'not-found')
  assert.equal(refusedFor(bookings.setStatus(999, 'PENDING')), 'not-found')
})

test('an empty edit changes nothing', () => {
  const { bookings, camille } = setup()
  const noel = made(bookings.create(camille, NOEL))
  assert.deepEqual(made(bookings.edit(camille, noel.id, {})), noel)
})

test("any member changes a booking's status, even where it already overlaps another", () => {
  const { db, bookings, camille, louis } = setup()
  const noel = made(bookings.create(camille, NOEL))
  db.$client
    .prepare("insert into bookings (title, start_date, end_date, status, booker) values ('Doublon', '2026-12-26', '2026-12-28', 'PENDING', ?)")
    .run(louis)
  const doublon = bookings.list('2026-01-01').find((b) => b.title === 'Doublon')!

  assert.deepEqual(made(bookings.setStatus(noel.id, 'PENDING')), { ...noel, status: 'PENDING' })
  assert.equal(made(bookings.setStatus(doublon.id, 'CONFIRMED')).status, 'CONFIRMED')
})

// Parity with the `USING (true)` delete policy; restricting it is #20.
test('any booking can be deleted, and deleting what is gone is not an error', () => {
  const { bookings, camille } = setup()
  const noel = made(bookings.create(camille, NOEL))
  bookings.remove(noel.id)
  bookings.remove(noel.id)
  assert.deepEqual(bookings.list('2026-01-01'), [])
})

test('the list holds the bookings not finished by `from`, in order of arrival', () => {
  const { bookings, camille, louis } = setup()
  made(bookings.create(camille, { title: 'Été', start_date: '2026-07-01', end_date: '2026-07-14', status: 'PENDING' }))
  made(bookings.create(louis, { title: 'Finie', start_date: '2026-05-01', end_date: '2026-05-07', status: 'PENDING' }))
  made(bookings.create(louis, { title: 'En cours', start_date: '2026-05-08', end_date: '2026-05-10', status: 'PENDING' }))
  made(bookings.create(camille, { title: 'Arrivée après', start_date: '2026-05-11', end_date: '2026-05-12', status: 'PENDING' }))

  assert.deepEqual(
    bookings.list('2026-05-10').map((b) => b.title),
    ['En cours', 'Arrivée après', 'Été'],
  )
})
