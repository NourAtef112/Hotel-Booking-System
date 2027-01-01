import type { Booking } from './admin'

/** Mirrors backend/app/api/admin_reports.py. Periods don't include `date_to`. */
export interface Performance {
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
}

export interface PeriodFigures extends Performance {
  arrivals: number
  /** Nights. */
  average_stay: number
  /** Days. */
  lead_time: number
  cancelled: number
  cancellation_rate: number
  no_shows: number
  no_show_rate: number
}

export interface ReportPoint { period: string; occupancy: number; revenue: number }

export interface TypeRow {
  type: string
  rooms: number
  available_nights: number
  occupied_nights: number
  sold_nights: number
  occupancy: number
  revenue: number
  adr: number
  revpar: number
}

export interface SourceRow { source: 'website' | 'staff'; stays: number; nights: number; revenue: number }

export interface SummaryReport {
  today: string
  current: PeriodFigures
  previous: PeriodFigures
  granularity: 'day' | 'month'
  points: ReportPoint[]
  by_type: TypeRow[]
  by_source: SourceRow[]
}

export type ReportBooking = Booking & { room_number: string }

export interface ClosedRoom { room_id: number; room_number: string; kind: 'out_of_order' | 'out_of_service'; reason: string | null; until: string | null }

export interface DailyReport {
  date: string
  today: string
  night: Performance
  month_to_date: Performance
  vacant_rooms: number
  out_of_order: ClosedRoom[]
  arrivals: ReportBooking[]
  departures: ReportBooking[]
  staying: ReportBooking[]
  no_shows: ReportBooking[]
  new_bookings: number
  cancellations: number
}
