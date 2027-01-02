// Booking: dates first, then the rooms that are free for them, the guest's
// details, and a summary with the full price before the request is sent.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { Page, SITE } from '../layout'
import {
    addDays, api, ApiError, clearDraft, clearSession, egp, niceDate, nightsBetween, nightsText, OFFICE_PHONE, readDraft, readToken,
    ROOM_TYPES, roomType, today, typeFromSlug, type Room,
} from '../guest'
import { PageLink, useGo } from '../navigation'
import { Photo } from '../components/Photo'

const MAX_NIGHTS = 30 // the server's limit for one booking

type Form = { checkIn: string; checkOut: string; type?: string; roomId?: number; phone: string; universityId: string; nationalId: string; notes: string }

// What was typed, kept while the guest signs in. Only in memory: it can hold
// an ID number, which should not stay in the browser.
let unsent: Form | undefined

function startForm(search: string): Form {
    const asked = typeFromSlug(new URLSearchParams(search).get('room'))
    if (unsent) return asked && asked !== unsent.type ? { ...unsent, type: asked, roomId: undefined } : unsent
    const { checkIn: from = '', checkOut: to = '', phone = '' } = readDraft()
    const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)
    const checkIn = isDate(from) && from >= today() ? from : addDays(today(), 1)
    const checkOut = checkIn === from ? (isDate(to) && to > from ? to : addDays(from, 1)) : addDays(checkIn, 2)
    return { checkIn, checkOut, type: asked, phone, universityId: '', nationalId: '', notes: '' }
}

const roomsUrl = (dates = '') => `/api/v1/rooms/?page_size=100${dates}`
const open = (rooms: Room[]) => rooms.filter((r) => r.status !== 'maintenance')

// All rooms once, and the free ones again each time the dates change
function useRooms(checkIn: string, checkOut: string, datesValid: boolean, refresh: number) {
    const [all, setAll] = useState<Room[]>()
    const [free, setFree] = useState<{ key: string; rooms: Room[] }>()
    const [error, setError] = useState('')
    const key = `${checkIn} ${checkOut} ${refresh}`
    useEffect(() => {
        api<{ rooms: Room[] }>(roomsUrl()).then(
            (body) => setAll(open(body.rooms)),
            (e: Error) => setError(e.message),
        )
    }, [])
    useEffect(() => {
        if (!datesValid) return
        const stop = new AbortController()
        api<{ rooms: Room[] }>(roomsUrl(`&check_in=${checkIn}&check_out=${checkOut}`), { signal: stop.signal }).then(
            (body) => {
                setFree({ key, rooms: open(body.rooms) })
                setError('')
            },
            (e: Error) => !stop.signal.aborted && setError(e.message),
        )
        return () => stop.abort()
    }, [key, datesValid]) // eslint-disable-line react-hooks/exhaustive-deps
    return { all, free: free?.rooms, checking: datesValid && free?.key !== key, error }
}

function Confirmation({ booking, room, again }: { booking: any; room: Room; again: () => void }) {
    const heading = useRef<HTMLHeadingElement>(null)
    useEffect(() => {
        window.scrollTo(0, 0)
        heading.current?.focus()
    }, [])
    const type = roomType(room.room_type)
    return (
        <section className="g-split">
            <div className="g-split-text">
                <h1 className="g-display" ref={heading} tabIndex={-1}>
                    Request received
                </h1>
                <p className="g-lead">
                    Your booking number is {booking.id}. The room is held for you while the housing office reviews your request.
                </p>
                <dl className="g-facts">
                    <div>
                        <dt>{type.name}</dt>
                        <dd>Room {room.name}</dd>
                    </div>
                    <div>
                        <dt>Check-in</dt>
                        <dd>{niceDate(booking.start_date)}</dd>
                    </div>
                    <div>
                        <dt>Check-out</dt>
                        <dd>{niceDate(booking.end_date)}</dd>
                    </div>
                    <div>
                        <dt>Pay at reception</dt>
                        <dd>{egp(booking.total_cost)}</dd>
                    </div>
                </dl>
                <div className="g-actions">
                    <PageLink className="g-button" href="/my-bookings">
                        See my bookings
                    </PageLink>
                    <button className="g-button g-outline" type="button" onClick={again}>
                        Book another room
                    </button>
                </div>
            </div>
            <Photo src={type.photo} alt={type.name} sizes="(min-width: 810px) 50vw, 100vw" reveal />
        </section>
    )
}

export default function BookingPage() {
    const go = useGo()
    const { search } = useLocation()
    const [form, setForm] = useState(() => startForm(search))
    const [signedIn, setSignedIn] = useState(() => !!readToken())
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [refresh, setRefresh] = useState(0)
    const [done, setDone] = useState<{ booking: any; room: Room }>()

    const set = (change: Partial<Form>) => {
        setError('')
        setForm((f) => ({ ...f, ...change }))
    }

    const { checkIn, checkOut } = form
    const nights = nightsBetween(checkIn, checkOut)
    const datesProblem =
        !checkIn || !checkOut
            ? 'Choose your check-in and check-out dates.'
            : checkIn < today()
              ? 'Check-in cannot be in the past.'
              : nights < 1
                ? 'Check-out must be after check-in.'
                : nights > MAX_NIGHTS
                  ? `One booking can cover up to ${MAX_NIGHTS} nights.`
                  : ''
    const { all, free, checking, error: roomsError } = useRooms(checkIn, checkOut, !datesProblem, refresh)

    const types = [...new Set([...ROOM_TYPES, ...(all ?? []).map((r) => r.room_type)])]
        .map((type) => ({ type, rooms: (all ?? []).filter((r) => r.room_type === type), free: (free ?? []).filter((r) => r.room_type === type).sort((a, b) => a.price_per_night - b.price_per_night) }))
        .filter((t) => t.rooms.length)
    const chosen = types.find((t) => t.type === form.type) ?? types.find((t) => t.free.length) ?? types[0]
    const room = chosen?.free.find((r) => r.id === form.roomId) ?? chosen?.free[0]
    const chosenType = chosen && roomType(chosen.type)

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        if (!room || datesProblem || checking) return
        const token = readToken()
        if (!token) {
            unsent = { ...form, type: room.room_type, roomId: room.id }
            return go('/login?next=/booking')
        }
        setBusy(true)
        setError('')
        try {
            const booking = await api('/api/v1/bookings/', {
                method: 'POST',
                token,
                json: {
                    room_id: room.id,
                    start_date: checkIn,
                    end_date: checkOut,
                    phone_number: form.phone.trim() || null,
                    university_id: form.universityId.trim() || null,
                    national_id: form.nationalId.trim() || null,
                    special_requests: form.notes.trim() || null,
                },
            })
            unsent = undefined
            clearDraft()
            setDone({ booking, room })
        } catch (e) {
            const { status, message } = e as ApiError
            if (status === 401) {
                clearSession()
                setSignedIn(false)
                setError('Your session has ended. Sign in again to send your request.')
            } else {
                setError(message)
                // Someone else may have just taken the room: look again
                if (status === 409) setRefresh(refresh + 1)
            }
        } finally {
            setBusy(false)
        }
    }

    const title = `Book a room - ${SITE}`
    if (done)
        return (
            <Page desktop={1200} title={title}>
                <Confirmation
                    {...done}
                    again={() => {
                        setDone(undefined)
                        setRefresh(refresh + 1)
                        set({ notes: '', roomId: undefined })
                        window.scrollTo(0, 0)
                    }}
                />
            </Page>
        )

    return (
        <Page desktop={1200} title={title}>
            <div className="g-opening">
                <p className="g-kicker">E-JUST Guest House</p>
                <h1 className="g-display">Book your room on campus.</h1>
            </div>

            <form className="g-book" onSubmit={submit}>
                <div className="g-book-steps">
                    <fieldset>
                        <legend className="g-heading">Your dates</legend>
                        <div className="g-row">
                            <label className="g-field">
                                Check-in
                                <input
                                    type="date"
                                    required
                                    min={today()}
                                    value={checkIn}
                                    onChange={(e) => {
                                        const from = e.target.value
                                        set({ checkIn: from, checkOut: from && nightsBetween(from, checkOut) < 1 ? addDays(from, 1) : checkOut })
                                    }}
                                />
                            </label>
                            <label className="g-field">
                                Check-out
                                <input
                                    type="date"
                                    required
                                    min={checkIn ? addDays(checkIn, 1) : today()}
                                    value={checkOut}
                                    onChange={(e) => set({ checkOut: e.target.value })}
                                />
                            </label>
                        </div>
                        {datesProblem && (
                            <p className="g-error" role="alert">
                                {datesProblem}
                            </p>
                        )}
                    </fieldset>

                    <fieldset>
                        <legend className="g-heading">Your room</legend>
                        {!all && !roomsError && <p className="g-note">Loading rooms</p>}
                        {roomsError && (
                            <p className="g-error" role="alert">
                                {roomsError} You can also call the housing office on {OFFICE_PHONE}.
                            </p>
                        )}
                        {all && !types.length && <p className="g-note">No rooms can be booked online right now. Call the housing office on {OFFICE_PHONE}.</p>}
                        <div className={`g-types ${checking ? 'is-checking' : ''}`}>
                            {types.map(({ type, rooms, free: left }) => {
                                const { name, photo } = roomType(type)
                                const prices = (left.length ? left : rooms).map((r) => r.price_per_night)
                                const lowest = Math.min(...prices)
                                const guests = Math.max(...rooms.map((r) => r.capacity))
                                const none = !!free && !datesProblem && !left.length
                                return (
                                    <label key={type} className={`g-type ${none ? 'is-full' : ''}`}>
                                        <input
                                            type="radio"
                                            name="type"
                                            value={type}
                                            checked={chosen?.type === type}
                                            disabled={none && chosen?.type !== type}
                                            onChange={() => set({ type, roomId: undefined })}
                                        />
                                        <Photo src={photo} sizes="(min-width: 1200px) 360px, 50vw" />
                                        <span className="g-type-name">{name}</span>
                                        <span>
                                            {guests === 1 ? '1 guest' : `Up to ${guests} guests`}
                                            {none ? '. Full on these dates' : ''}
                                        </span>
                                        <span className="g-type-price">
                                            {lowest < Math.max(...prices) ? 'From ' : ''}
                                            {egp(lowest)} <small>a night</small>
                                        </span>
                                    </label>
                                )
                            })}
                        </div>
                        {chosen && chosen.free.length > 1 && (
                            <label className="g-field g-room-number">
                                Room number
                                <select value={room?.id} onChange={(e) => set({ type: chosen.type, roomId: Number(e.target.value) })}>
                                    {chosen.free.map((r) => (
                                        <option key={r.id} value={r.id}>
                                            {`Room ${r.name}, ${egp(r.price_per_night)} a night`}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}
                    </fieldset>

                    <fieldset>
                        <legend className="g-heading">Your details</legend>
                        <div className="g-row">
                            <label className="g-field">
                                Phone number
                                <input type="tel" required maxLength={30} autoComplete="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
                            </label>
                            <label className="g-field">
                                National ID or passport (optional)
                                <input maxLength={50} value={form.nationalId} onChange={(e) => set({ nationalId: e.target.value })} />
                            </label>
                            <label className="g-field">
                                E-JUST university ID (optional)
                                <input maxLength={50} value={form.universityId} onChange={(e) => set({ universityId: e.target.value })} />
                            </label>
                        </div>
                        <label className="g-field">
                            Special requests (optional)
                            <textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                        </label>
                    </fieldset>
                </div>

                <aside className="g-summary" aria-label="Your stay">
                    {/* The photos lie on top of each other, so a new choice fades in */}
                    <div className="g-fade">
                        {types.map(({ type }) => (
                            <Photo key={type} src={roomType(type).photo} sizes="(min-width: 1200px) 420px, 100vw" className={type === chosen?.type ? 'is-shown' : ''} />
                        ))}
                    </div>
                    <div className="g-summary-text">
                        <h2 className="g-heading">{chosenType?.name ?? 'Your stay'}</h2>
                        {!datesProblem && (
                            <p>
                                {niceDate(checkIn)} to {niceDate(checkOut)}
                            </p>
                        )}
                        <div aria-live="polite">
                            {room && !datesProblem ? (
                                <dl className="g-facts">
                                    <div>
                                        <dt>Room {room.name}</dt>
                                        <dd>
                                            {nightsText(nights)} x {egp(room.price_per_night)}
                                        </dd>
                                    </div>
                                    <div className="g-total">
                                        <dt>Total</dt>
                                        <dd>{egp(room.price_per_night * nights)}</dd>
                                    </div>
                                </dl>
                            ) : (
                                chosenType && !datesProblem && free && !checking && (
                                    <p className="g-error">{chosenType.name}: full on these dates. Choose other dates or another room.</p>
                                )
                            )}
                        </div>
                        {error && (
                            <p className="g-error" role="alert">
                                {error}
                            </p>
                        )}
                        <button className="g-button" type="submit" disabled={busy || checking || !room || !!datesProblem}>
                            {busy ? 'Sending' : signedIn ? 'Request booking' : 'Sign in to book'}
                        </button>
                        <p className="g-note">Nothing to pay now. The housing office confirms your request and you pay at reception.</p>
                    </div>
                </aside>
            </form>
        </Page>
    )
}
