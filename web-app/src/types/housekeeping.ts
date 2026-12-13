import type { HKStatus, RoomAvailability, RoomType } from './admin'

export type TaskKind = 'departure' | 'stayover' | 'pickup' | 'inspection'
export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled'

export interface HKTask {
  id: number
  room_id: number
  booking_id: number | null
  kind: TaskKind
  status: TaskStatus
  due_date: string
  assigned_to: number | null
  assigned_to_name: string | null
  notes: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  completed_by_name: string | null
}

/** One room on GET /api/admin/housekeeping/board. */
export interface BoardRoom {
  id: number
  room_number: string
  type: RoomType
  hk_status: HKStatus
  availability: RoomAvailability
  availability_reason: string | null
  occupied: boolean
  guest_name: string | null
  arrival_today: boolean
  departure_today: boolean
  hk_updated_at: string | null
  hk_updated_by_name: string | null
  tasks: HKTask[]
}

export interface HousekeepingBoard {
  date: string
  rooms: BoardRoom[]
  staff: { id: number; name: string }[]
}

export interface HKTaskCreate {
  room_id: number
  kind: 'pickup' | 'inspection'
  notes?: string
  assigned_to?: number | null
}

export interface HKTaskUpdate {
  status?: TaskStatus
  assigned_to?: number | null
  notes?: string | null
}
