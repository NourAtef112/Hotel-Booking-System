import { useEffect, useState } from 'react'
import { Page, SITE } from '../layout'
import { api, ApiError, clearSession, egp, GARDEN_PHOTO, niceDate, nightsBetween, nightsText, OFFICE_PHONE, readName, readToken, roomType, signOut, today, type Room } from '../guest'
import { PageLink, useGo } from '../navigation'
import { Photo } from '../components/Photo'
import { SplitHero } from '../components/SplitHero'

type Booking = { id: number; room_id: number; start_date: string; end_date: string; status: string; total_cost: number }

type Status = { label: string; tone: 'good' | 'wait' | 'bad' | 'quiet'; note: string }
const STAY_OVER: Status = { label: 'Completed', tone: 'quiet', note: 'Thank you for staying with us.' }
const STATUS: Record<string, Status> = {
    pending: { label: 'Pending', tone: 'wait', note: 'The room is held for you while the housing office reviews your request.' },
    confirmed: { label: 'Confirmed', tone: 'good', note: 'Bring your ID and pay at reception when you arrive.' },
    checked_in: { label: 'Checked in', tone: 'good', note: 'Enjoy your stay.' },
    rejected: { label: 'Not approved', tone: 'bad', note: 'The housing office could not approve this request. You can ask for other dates or another room.' },
    cancelled: { label: 'Cancelled', tone: 'quiet', note: 'The dates are free again.' },
    no_show: { label: 'No-show', tone: 'bad', note: 'You did not arrive for this stay. Contact the housing office if this is a mistake.' },
    checked_out: STAY_OVER,
    completed: STAY_OVER,
}

// Stays still to come or in progress; everything else is under "Past"
const isCurrent = (b: Booking) => ['pending', 'confirmed', 'checked_in'].includes(b.status) && b.end_date >= today()

function BookingCard({ booking, room }: { booking: Booking; room?: Room }) {
    const status = STATUS[booking.status] ?? { label: booking.status, tone: 'quiet', note: '' }
    const type = roomType(room?.room_type)
    return (
        <article className="g-booking">
            <Photo src={type.photo} sizes="(min-width: 810px) 280px, 100vw" />
            <div>
                <h3>{type.name}</h3>
                <p>{room ? `Room ${room.name}, booking ${booking.id}` : `Booking ${booking.id}`}</p>
                <dl>
                    <div>
                        <dt>Check-in</dt>
                        <dd>{niceDate(booking.start_date)}</dd>
                    </div>
                    <div>
                        <dt>Check-out</dt>
                        <dd>{niceDate(booking.end_date)}</dd>
                    </div>
                    <div>
                        <dt>{nightsText(nightsBetween(booking.start_date, booking.end_date))}</dt>
                        <dd>{egp(booking.total_cost)}</dd>
                    </div>
                </dl>
            </div>
            <div className={`g-status g-${status.tone}`}>
                <strong>{status.label}</strong>
                <p>{status.note}</p>
            </div>
        </article>
    )
}

export default function MyBookingsPage() {
    const go = useGo()
    const [state, setState] = useState<'loading' | 'signedOut' | 'error' | 'ready'>(() => (readToken() ? 'loading' : 'signedOut'))
    const [bookings, setBookings] = useState<Booking[]>([])
    const [rooms, setRooms] = useState<Room[]>([])
    const [error, setError] = useState('')
    const [attempt, setAttempt] = useState(0)

    useEffect(() => {
        const token = readToken()
        if (!token) return
        let gone = false
        Promise.all([
            api<Booking[]>('/api/v1/bookings/me', { token }),
            // Only for the photo and room number: the list is useful without them
            api<{ rooms: Room[] }>('/api/v1/rooms/?page_size=100').catch(() => ({ rooms: [] })),
        ]).then(
            ([list, all]) => {
                if (gone) return
                setBookings(list)
                setRooms(all.rooms)
                setState('ready')
            },
            (e: ApiError) => {
                if (gone) return
                if (e.status === 401) {
                    clearSession()
                    setState('signedOut')
                } else {
                    setError(e.message)
                    setState('error')
                }
            },
        )
        return () => {
            gone = true
        }
    }, [attempt])

    const title = `My Bookings - ${SITE}`
    if (state === 'signedOut')
        return (
            <Page desktop={1200} title={title}>
                <SplitHero photo={roomType('double').photo} alt="A double room at the E-JUST Guest House">
                    <h1 className="g-display">My bookings</h1>
                    <p className="g-lead">Sign in to see your stays and whether the housing office has confirmed them.</p>
                    <div className="g-actions">
                        <PageLink className="g-button" href="/login?next=/my-bookings">
                            Sign in
                        </PageLink>
                        <PageLink className="g-button g-white" href="/register?next=/my-bookings">
                            Create an account
                        </PageLink>
                    </div>
                </SplitHero>
            </Page>
        )

    const leave = (
        <button
            className="g-button g-outline"
            type="button"
            onClick={() => {
                signOut()
                go('/login')
            }}
        >
            Sign out
        </button>
    )

    if (state === 'ready' && !bookings.length)
        return (
            <Page desktop={1200} title={title}>
                <SplitHero photo={GARDEN_PHOTO} alt="The E-JUST campus garden">
                    <h1 className="g-display">No bookings yet</h1>
                    <p className="g-lead">Choose a room and your dates. Your request and its status will appear here.</p>
                    <div className="g-actions">
                        <PageLink className="g-button" href="/booking">
                            Book a room
                        </PageLink>
                        {leave}
                    </div>
                </SplitHero>
            </Page>
        )

    const current = bookings.filter(isCurrent).sort((a, b) => a.start_date.localeCompare(b.start_date))
    const past = bookings.filter((b) => !isCurrent(b)).sort((a, b) => b.start_date.localeCompare(a.start_date))
    const group = (heading: string, list: Booking[]) =>
        list.length > 0 && (
            <section>
                <h2 className="g-heading">{heading}</h2>
                {list.map((b) => (
                    <BookingCard key={b.id} booking={b} room={rooms.find((r) => r.id === b.room_id)} />
                ))}
            </section>
        )

    return (
        <Page desktop={1200} title={title}>
            <section className="g-band">
                <div>
                    <h1 className="g-display">My bookings</h1>
                    {readName() && <p className="g-lead">Signed in as {readName()}</p>}
                </div>
                <div className="g-actions">
                    <PageLink className="g-button" href="/booking">
                        Book a room
                    </PageLink>
                    {leave}
                </div>
            </section>
            <div className="g-bookings" aria-live="polite">
                {state === 'loading' && <p>Loading your bookings</p>}
                {state === 'error' && (
                    <div className="g-error" role="alert">
                        {error}{' '}
                        <button
                            type="button"
                            onClick={() => {
                                setState('loading')
                                setAttempt(attempt + 1)
                            }}
                        >
                            Try again
                        </button>
                    </div>
                )}
                {state === 'ready' && (
                    <>
                        {group('Upcoming', current)}
                        {group('Past', past)}
                        <p>
                            To change or cancel a booking, call the housing office on <a href={`tel:${OFFICE_PHONE.replace(/ /g, '')}`}>{OFFICE_PHONE}</a>.
                        </p>
                    </>
                )}
            </div>
        </Page>
    )
}
