// Shared by the pages written for this site (sign-in, register, booking, My
// Bookings): the guest's session, calls to the housing API and room details.
import { ROOMS } from './content'

// Same keys as the Framer code components in ../framer, which the home page
// booking form still uses.
const TOKEN_KEY = 'ejust_guest_token'
const NAME_KEY = 'ejust_guest_name'
const DRAFT_KEY = 'ejust_booking_draft'

export const OFFICE_PHONE = '+20 2 3537 1712'

// ---------------------------------------------------------------------------
// Session. Storage can be blocked in the browser, so every access is guarded.

function read(key: string): string | null {
    try {
        return window.localStorage.getItem(key)
    } catch {
        return null
    }
}

export const readToken = () => read(TOKEN_KEY)
export const readName = () => read(NAME_KEY) ?? ''

export function saveSession(token: string, name: string) {
    try {
        window.localStorage.setItem(TOKEN_KEY, token)
        window.localStorage.setItem(NAME_KEY, name)
    } catch {}
}

export function clearSession() {
    try {
        window.localStorage.removeItem(TOKEN_KEY)
        window.localStorage.removeItem(NAME_KEY)
    } catch {}
}

// Ends the session on the server too, so a copy of the token stops working.
// keepalive: the request is sent even if the visitor closes the page.
export function signOut() {
    const token = readToken()
    clearSession()
    if (token) api('/api/v1/auth/logout', { method: 'POST', token, keepalive: true }).catch(() => {})
}

// Typed into the home page booking form
export type Draft = { firstName?: string; lastName?: string; email?: string; phone?: string; checkIn?: string; checkOut?: string }

export function readDraft(): Draft {
    try {
        return JSON.parse(read(DRAFT_KEY) || 'null') ?? {}
    } catch {
        return {}
    }
}

export function clearDraft() {
    try {
        window.localStorage.removeItem(DRAFT_KEY)
    } catch {}
}

// ---------------------------------------------------------------------------
// API

export class ApiError extends Error {
    status: number
    constructor(message: string, status: number) {
        super(message)
        this.status = status
    }
}

function errorMessage(body: any, status: number): string {
    if (body?.detail?.message) return body.detail.message
    if (typeof body?.detail === 'string') return body.detail
    const first = body?.details?.errors?.[0]
    if (first) return first.ctx?.error || String(first.msg || '').replace(/^Value error, /, '')
    if (body?.message) return body.message
    return `Something went wrong (error ${status}). Please try again.`
}

type Options = { method?: string; token?: string | null; json?: unknown; keepalive?: boolean; signal?: AbortSignal }

export async function api<T = any>(path: string, { token, json, ...init }: Options = {}): Promise<T> {
    let res: Response
    try {
        res = await fetch((window as any).EJUST_API_BASE + path, {
            ...init,
            headers: {
                ...(json ? { 'Content-Type': 'application/json' } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: json ? JSON.stringify(json) : undefined,
        })
    } catch (error) {
        if (init.signal?.aborted) throw error
        throw new ApiError("Can't reach the booking server. Please try again in a few minutes.", 0)
    }
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw new ApiError(errorMessage(body, res.status), res.status)
    return body
}

// ---------------------------------------------------------------------------
// Rooms

export type Room = { id: number; name: string; room_type: string; capacity: number; price_per_night: number; status: string }

export const CAMPUS_PHOTO = 'https://framerusercontent.com/images/3pdygEiS3IDUobrARN3O81ums.jpeg'
export const GARDEN_PHOTO = 'https://framerusercontent.com/images/xfOV9cPxl2uKJuG7znAg83UmWlE.jpeg'

// The API's room types, in the order they are offered, with the slug of their page
const TYPE_SLUGS: Record<string, string> = {
    single: 'single-room',
    double: 'double-room',
    suite: 'suite',
    vip_suite: 'vip-suite',
}
export const ROOM_TYPES = Object.keys(TYPE_SLUGS)

export const typeFromSlug = (slug: string | null) => ROOM_TYPES.find((type) => TYPE_SLUGS[type] === slug)

export function roomType(type: string | undefined): { name: string; photo: string } {
    const room = type && ROOMS.find((r) => r.slug === TYPE_SLUGS[type])
    if (room) return { name: room.name, photo: room.image }
    const name = (type || 'room').replace(/_/g, ' ')
    return { name: name[0].toUpperCase() + name.slice(1), photo: CAMPUS_PHOTO }
}

// ---------------------------------------------------------------------------
// Dates ("2027-01-31", without a time zone) and money

const utc = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
}

export function today(): string {
    const d = new Date()
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10)
}

export const addDays = (iso: string, days: number) => new Date(utc(iso) + days * 86400000).toISOString().slice(0, 10)
export const nightsBetween = (from: string, to: string) => (from && to ? Math.round((utc(to) - utc(from)) / 86400000) : 0)
export const nightsText = (n: number) => `${n} night${n === 1 ? '' : 's'}`
export const niceDate = (iso: string) =>
    new Date(utc(iso)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const egp = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} EGP`
