import type { PaymentMethod } from './folio'

export interface AuditBooking {
  id: number
  guest_name: string
  room_number: string
  check_in: string
  check_out: string
  owes: number | null
}

export interface DayFigures {
  rooms: number
  occupied: number
  occupancy: number
  revenue: number
  adr: number
  revpar: number
  arrivals: number
  departures: number
  no_shows: number
  out_of_order: number
  new_bookings: number
  cancellations: number
  money: { method: PaymentMethod; payments: number; taken: number; refunded: number }[]
  left_owing: number
  left_owing_amount: number
}

/** GET /api/admin/night-audit */
export interface DayCheck {
  day: string
  today: string
  last_closed: string | null
  closed: boolean
  not_arrived: AuditBooking[]
  unanswered: AuditBooking[]
  not_left: AuditBooking[]
  left_owing: AuditBooking[]
  figures: DayFigures
}

/** A closed day, with its figures as they were then. */
export interface ClosedDay {
  day: string
  figures: DayFigures
  note: string | null
  closed_by_name: string | null
  closed_at: string
}
