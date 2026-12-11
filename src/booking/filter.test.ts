import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Booking } from '../api/booking.ts'
import { bookersOf, filterBookings, isFiltered, NO_FILTER } from './filter.ts'

let nextId = 1
function booking(fields: Partial<Booking>): Booking {
  return {
    id: nextId++,
    title: 'Séjour',
    start_date: '2027-07-01',
    end_date: '2027-07-05',
    status: 'CONFIRMED',
    created_at: '2027-01-01T00:00:00Z',
    booker: 'camille-id',
    booker_name: 'Camille',
    ...fields,
  }
}

const titles = (list: Booking[]) => list.map((b) => b.title)

test('no criteria keeps every booking', () => {
  const list = [booking({ title: 'A' }), booking({ title: 'B' })]
  assert.deepEqual(titles(filterBookings(list, {})), ['A', 'B'])
})

test('text search matches the title or the booker’s name, ignoring case and accents', () => {
  const list = [
    booking({ title: 'Vacances d’été', booker_name: 'Louis' }),
    booking({ title: 'Week-end', booker_name: 'Hélène' }),
    booking({ title: 'Pâques', booker_name: 'Louis' }),
  ]
  assert.deepEqual(titles(filterBookings(list, { text: 'ETE' })), ['Vacances d’été'])
  assert.deepEqual(titles(filterBookings(list, { text: 'helene' })), ['Week-end'])
  assert.deepEqual(titles(filterBookings(list, { text: '  ' })), ['Vacances d’été', 'Week-end', 'Pâques'])
})

test('status keeps only bookings with that status', () => {
  const list = [
    booking({ title: 'Ferme', status: 'CONFIRMED' }),
    booking({ title: 'Provisoire', status: 'PENDING' }),
  ]
  assert.deepEqual(titles(filterBookings(list, { status: 'PENDING' })), ['Provisoire'])
  assert.deepEqual(titles(filterBookings(list, { status: 'CONFIRMED' })), ['Ferme'])
})

test('a date range keeps bookings that touch at least one of its days, bounds included', () => {
  const list = [
    booking({ title: 'Juin', start_date: '2027-06-10', end_date: '2027-06-20' }),
    booking({ title: 'Fin juin', start_date: '2027-06-28', end_date: '2027-07-02' }),
    booking({ title: 'Août', start_date: '2027-08-01T00:00:00.000Z', end_date: '2027-08-15T00:00:00.000Z' }),
  ]
  assert.deepEqual(titles(filterBookings(list, { from: '2027-07-01', to: '2027-07-31' })), ['Fin juin'])
  assert.deepEqual(titles(filterBookings(list, { from: '2027-06-20', to: '2027-06-20' })), ['Juin'])
  assert.deepEqual(titles(filterBookings(list, { from: '2027-07-03' })), ['Août'])
  assert.deepEqual(titles(filterBookings(list, { to: '2027-06-28' })), ['Juin', 'Fin juin'])
})

test('booker keeps only the bookings that member made', () => {
  const list = [
    booking({ title: 'De Camille', booker: 'camille-id', booker_name: 'Camille' }),
    booking({ title: 'De Louis', booker: 'louis-id', booker_name: 'Louis' }),
  ]
  assert.deepEqual(titles(filterBookings(list, { booker: 'louis-id' })), ['De Louis'])
})

test('the bookers on offer are each member who made a listed booking, once, by name', () => {
  const list = [
    booking({ booker: 'louis-id', booker_name: 'Louis' }),
    booking({ booker: 'camille-id', booker_name: 'Camille' }),
    booking({ booker: 'louis-id', booker_name: 'Louis' }),
    booking({ booker: null, booker_name: null }),
  ]
  assert.deepEqual(bookersOf(list), [
    { id: 'camille-id', name: 'Camille' },
    { id: 'louis-id', name: 'Louis' },
  ])
})

test('text search treats typed and typographic apostrophes, and œ / oe, alike', () => {
  const list = [booking({ title: 'Fête d’été' }), booking({ title: 'Cœur de l\'hiver' })]
  assert.deepEqual(titles(filterBookings(list, { text: "d'ete" })), ['Fête d’été'])
  assert.deepEqual(titles(filterBookings(list, { text: 'coeur de l’hiver' })), ['Cœur de l\'hiver'])
})

test('a date range typed back to front means the same days', () => {
  const list = [
    booking({ title: 'Juin', start_date: '2027-06-10', end_date: '2027-06-20' }),
    booking({ title: 'Août', start_date: '2027-08-01', end_date: '2027-08-15' }),
  ]
  assert.deepEqual(titles(filterBookings(list, { from: '2027-06-30', to: '2027-06-01' })), ['Juin'])
})

test('a filter counts as set when any criterion holds something besides blanks', () => {
  assert.equal(isFiltered(NO_FILTER), false)
  assert.equal(isFiltered({ ...NO_FILTER, text: '  ' }), false)
  assert.equal(isFiltered({ ...NO_FILTER, status: 'PENDING' }), true)
})
