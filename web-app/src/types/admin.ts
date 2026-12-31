export type RoomType = 'single' | 'double' | 'suite' | 'vip_suite'
export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'checked_in'
  | 'checked_out'
  | 'no_show'
  | 'rejected'
  | 'cancelled'
  | 'completed'

export type HKStatus = 'clean' | 'dirty' | 'inspected' | 'pickup'
export type RoomAvailability = 'in_service' | 'out_of_order' | 'out_of_service'

export interface Room {
  id: number
  room_number: string
  type: RoomType
  price_per_night: number
  hk_status?: HKStatus
  availability?: RoomAvailability
  availability_reason?: string | null
}

export interface RoomCreate {
  room_number: string
  type: RoomType
  price_per_night: number
}

export interface RoomUpdate {
  room_number?: string
  type?: RoomType
  price_per_night?: number
}

export interface Booking {
  id: number
  guest_id?: number | null
  guest_name: string
  guest_flags?: string[]
  guest_email?: string | null
  guest_phone?: string | null
  university_id?: string | null
  /** e.g. "•••• 4567"; the full number needs a reveal (see revealGuestPII). */
  national_id_masked?: string | null
  room_id: number
  start_date: string
  end_date: string
  status: BookingStatus
  /** EGP for the whole stay, at the rate it was booked at. */
  total_price?: number | null
}

export type BookingSort = 'created' | 'check_in' | 'check_out' | 'guest'

export interface BookingQuery {
  status?: BookingStatus
  q?: string
  /** Arrival date bounds, both included. */
  date_from?: string
  date_to?: string
  sort?: BookingSort
  order?: 'asc' | 'desc'
  page?: number
  page_size?: number
}

export interface BookingPage {
  items: Booking[]
  /** Bookings matching the filters. */
  total: number
  page: number
  page_size: number
  /** All bookings by status, whatever the filters. */
  counts: Partial<Record<BookingStatus, number>>
}

/** GET /api/admin/stats/overview for [date_from, date_to). Definitions: backend/app/services/stats.py. */
export interface OverviewStats {
  date_from: string
  date_to: string
  rooms: number
  available_nights: number
  occupied_nights: number
  sold_nights: number
  /** Percent. */
  occupancy: number
  revenue: number
  adr: number
  revpar: number
  /** Every booking ever, by status. */
  counts: Partial<Record<BookingStatus, number>>
  confirmed_revenue: number
  pending_revenue: number
}

export interface RevenueSeries {
  date_from: string
  date_to: string
  granularity: 'month' | 'day'
  points: { period: string; arrivals: number; revenue: number }[]
  by_type: { type: string; revenue: number }[]
}

/** GET /api/admin/rooms/{id}/activity */
export interface RoomActivity {
  total: number
  revenue: number
  occupied_today: boolean
  upcoming: Booking[]
  recent: Booking[]
}

export interface ManualBookingCreate {
  guest_name: string
  guest_email?: string
  guest_phone?: string
  university_id?: string
  national_id?: string
  room_id: number
  start_date: string
  end_date: string
}

export interface BookingUpdate {
  guest_name?: string
  guest_email?: string
  guest_phone?: string
  university_id?: string
  /** Leave out to keep the stored number. */
  national_id?: string
  start_date?: string
  end_date?: string
  /** Move to another room (tape chart). */
  room_id?: number
}

export type GuestSort = 'last_visit' | 'stays' | 'nights' | 'spent' | 'name'

export type GuestFlag = 'vip' | 'faculty' | 'do_not_rent'

export interface GuestSummary {
  id: number
  full_name: string
  email?: string | null
  phone?: string | null
  university_id?: string | null
  national_id_masked?: string | null
  nationality?: string | null
  flags: string[]
  do_not_rent_reason?: string | null
  stays: number
  nights: number
  spent: number
  last_visit?: string | null
  confirmed: number
  pending: number
  cancelled: number
  no_shows: number
}

export interface GuestPage {
  items: GuestSummary[]
  total: number
  page: number
  page_size: number
  totals: { guests: number; stays: number; revenue: number }
}

export interface GuestDetail extends GuestSummary {
  notes?: string | null
  bookings: Booking[]
}

/** Another profile that may be the same person, and what the two share. */
export interface GuestDuplicate extends GuestSummary {
  same: ('email' | 'phone' | 'national_id' | 'university_id' | 'name')[]
}

/** Only the fields sent change; an empty one is cleared. */
export interface GuestUpdate {
  full_name?: string
  email?: string
  phone?: string
  university_id?: string
  national_id?: string
  nationality?: string
  notes?: string
  flags?: GuestFlag[]
  /** Needed with the do_not_rent flag. */
  do_not_rent_reason?: string
}

export type GuestShow = GuestFlag | 'duplicates'

export interface GuestPII {
  national_id?: string | null
  university_id?: string | null
}

export interface GuestQuery {
  q?: string
  show?: GuestShow
  sort: GuestSort
  order: 'asc' | 'desc'
  page: number
  page_size: number
}

/** A front desk action: check in, check out, or mark a no-show. */
export type FrontDeskAction = 'check-in' | 'check-out' | 'no-show'

/** GET /api/admin/front-desk/today. "Today" is the guest house's day (Cairo). */
export interface FrontDeskToday {
  date: string
  /** Due in today, including those already checked in. */
  arrivals: Booking[]
  /** Due out today or overdue, plus those who left today. */
  departures: Booking[]
  /** Checked in right now. */
  in_house: Booking[]
  /** Confirmed, arrival date passed, never checked in. */
  not_arrived: Booking[]
}

export interface ContactMessage {
  id: number
  name: string
  email: string
  phone: string | null
  message: string
  is_read: boolean
  created_at: string
}
