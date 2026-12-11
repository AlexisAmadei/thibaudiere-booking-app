import { eq } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { csrf } from 'hono/csrf'
import { defaultAppUrl, type Auth } from './auth.ts'
import { createBookings, type BookingDraft, type Refusal } from './bookings.ts'
import type { Db } from './db/index.ts'
import { BOOKING_STATUSES, user } from './db/schema.ts'
import { bookingNotificationEmail, formatDay, sendEmail as sendEmailViaResend, type SendEmail } from './email.ts'

type ApiOptions = {
  // Where the booking notification's button points. Defaults as in `createAuth`.
  appUrl?: string
  // Receives the booking notification. Defaults to ADMIN_EMAIL.
  adminEmail?: string
  sendEmail?: SendEmail
}

type Member = { id: string; name: string; email: string }
type Env = { Variables: { member: Member } }

// The bookings and member API. Authorization lived in Supabase's RLS policies; the database
// no longer enforces anything (ADR 0001). The booking rules, authorization included, live in
// `bookings.ts`; these routes check the request's shape and turn results into HTTP.
export function createApi(
  db: Db,
  auth: Auth,
  { appUrl = defaultAppUrl(), adminEmail = process.env.ADMIN_EMAIL, sendEmail = sendEmailViaResend }: ApiOptions = {},
) {
  const api = new Hono<Env>()
  const bookings = createBookings(db)

  // `/bookings/*` matches `/bookings` itself too.
  for (const path of ['/bookings/*', '/me']) {
    // The session is now a cookie, which a browser attaches to a form posted from any site
    // (Supabase's token never left the SPA), so changes must come from the app's own origin.
    api.use(path, csrf({ origin: appUrl }))
    // Every route is for signed-in members only, as every policy was `TO authenticated`.
    api.use(path, async (c, next) => {
      const session = await auth.api.getSession({ headers: c.req.raw.headers })
      if (!session) return c.json({ error: 'Vous devez être connecté.' }, 401)
      c.set('member', session.user)
      await next()
    })
  }

  // Bookings that have not finished by `from`. `from` is the browser's today: the server's
  // could be a day off.
  api.get('/bookings', (c) => {
    const from = c.req.query('from')
    if (!isCivilDate(from)) return c.json({ error: 'Paramètre invalide : from (AAAA-MM-JJ attendu).' }, 400)
    return c.json(bookings.list(from))
  })

  // The booker is the signed-in member, never the request's (RLS: `booker = auth.uid()`).
  api.post('/bookings', async (c) => {
    const read = readFields(await jsonObject(c), ALL_FIELDS, { partial: false })
    if ('error' in read) return c.json({ error: read.error }, 400)
    const result = bookings.create(c.get('member').id, read.fields as BookingDraft)
    if (!result.ok) return refused(c, result)
    // Deliberately not awaited: the booking is made whatever happens to the email.
    // A created booking always has its title and dates, so it is the draft as stored.
    void notifyAdmin(result.booking as BookingDraft).catch((error) => console.error('Booking notification not sent:', error))
    return c.json(result.booking, 201)
  })

  api.patch('/bookings/:id{[0-9]+}', async (c) => {
    const read = readFields(await jsonObject(c), ALL_FIELDS, { partial: true })
    if ('error' in read) return c.json({ error: read.error }, 400)
    const result = bookings.edit(c.get('member').id, Number(c.req.param('id')), read.fields)
    return result.ok ? c.json(result.booking) : refused(c, result)
  })

  api.post('/bookings/:id{[0-9]+}/status', async (c) => {
    const read = readFields(await jsonObject(c), ['status'], { partial: false })
    if ('error' in read) return c.json({ error: read.error }, 400)
    const result = bookings.setStatus(Number(c.req.param('id')), read.fields.status!)
    return result.ok ? c.json(result.booking) : refused(c, result)
  })

  api.delete('/bookings/:id{[0-9]+}', (c) => {
    bookings.remove(Number(c.req.param('id')))
    return c.body(null, 204)
  })

  // The signed-in member's own email and display name. Under RLS any member could read every
  // member's, but the SPA only reads its own; other display names come joined into the bookings.
  const memberById = (id: string) => db.select({ id: user.id, email: user.email, name: user.name }).from(user).where(eq(user.id, id)).get()

  api.get('/me', (c) => c.json(memberById(c.get('member').id)))

  // Own display name only (RLS: `auth.uid() = id`), and nothing else about the member.
  api.patch('/me', async (c) => {
    const body = await jsonObject(c)
    if (!body || Object.keys(body).join() !== 'name' || typeof body.name !== 'string') {
      return c.json({ error: 'Requête invalide : seul le nom affiché (name) peut être modifié.' }, 400)
    }
    const { id } = c.get('member')
    db.update(user).set({ name: body.name }).where(eq(user.id, id)).run()
    return c.json(memberById(id))
  })

  async function notifyAdmin(booking: BookingDraft) {
    if (!adminEmail) throw new Error('ADMIN_EMAIL is not set')
    await sendEmail({ to: adminEmail, ...bookingNotificationEmail(booking, appUrl) })
  }

  return api
}

// A refused booking change as the HTTP status and French message the SPA shows.
function refused(c: Context, refusal: Refusal) {
  switch (refusal.reason) {
    case 'not-found':
      return c.json({ error: 'Réservation introuvable.' }, 404)
    case 'forbidden':
      return c.json({ error: 'Seul le membre qui a fait la réservation peut la modifier.' }, 403)
    case 'empty-title':
      return c.json({ error: 'La réservation doit avoir un titre.' }, 400)
    case 'inverted-range':
      return c.json({ error: "La date de départ doit être le jour d'arrivée ou après." }, 400)
    case 'conflict': {
      const { title, start_date, end_date } = refusal.conflict
      const days = (day: string | null) => (day ? formatDay(day, { weekday: false }) : '?')
      return c.json({ error: `Ces dates chevauchent la réservation « ${title ?? ''} » du ${days(start_date)} au ${days(end_date)}.` }, 409)
    }
  }
}

const FIELD_CHECKS: { [K in keyof BookingDraft]: (value: unknown) => value is BookingDraft[K] } = {
  title: (value) => typeof value === 'string',
  start_date: isCivilDate,
  end_date: isCivilDate,
  status: (value): value is BookingDraft['status'] => BOOKING_STATUSES.includes(value as BookingDraft['status']),
}

const ALL_FIELDS = Object.keys(FIELD_CHECKS) as (keyof BookingDraft)[]

// The fields named by `keys` in a request body, all of them unless `partial`. Any other key,
// `booker` included, is refused rather than ignored.
function readFields(
  body: Record<string, unknown> | undefined,
  keys: (keyof BookingDraft)[],
  { partial }: { partial: boolean },
): { fields: Partial<BookingDraft> } | { error: string } {
  if (!body) return { error: 'Requête invalide : objet JSON attendu.' }
  for (const key of Object.keys(body)) {
    if (!keys.includes(key as keyof BookingDraft)) return { error: `Champ non modifiable : ${key}.` }
  }
  const fields: Partial<BookingDraft> = {}
  for (const key of keys) {
    const value = body[key]
    if (value === undefined) {
      if (!partial) return { error: `Champ manquant : ${key}.` }
    } else if (!FIELD_CHECKS[key](value)) {
      return { error: `Champ invalide : ${key}.` }
    } else {
      Object.assign(fields, { [key]: value })
    }
  }
  return { fields }
}

// The request body when it is a JSON object, undefined for anything else.
async function jsonObject(c: Context): Promise<Record<string, unknown> | undefined> {
  const body: unknown = await c.req.json().catch(() => undefined)
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined
}

function toColumns(fields: Partial<BookingDraft>) {
  return { title: fields.title, startDate: fields.start_date, endDate: fields.end_date, status: fields.status }
}

// A real calendar day written `YYYY-MM-DD`, as the date columns hold (see "Calendar day" in CONTEXT.md).
function isCivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}
