import type { RoomBlockKind, TaskStatus } from './housekeeping'

export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'

/** Something to repair in a room. */
export interface Ticket {
  id: number
  room_id: number
  room_number: string
  title: string
  details: string | null
  priority: TicketPriority
  status: TaskStatus
  assigned_to: number | null
  assigned_to_name: string | null
  /** The room block made for this repair. `ended`: the room is open again. */
  block: { id: number; start_date: string; end_date: string; kind: RoomBlockKind; ended: boolean } | null
  resolution: string | null
  created_by_name: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  completed_by_name: string | null
}

export interface TicketList {
  items: Ticket[]
  open: number
  done: number
  staff: { id: number; name: string }[]
}

export interface BlockDates {
  start_date: string
  end_date: string
}

export interface TicketCreate {
  room_id: number
  title: string
  details?: string
  priority: TicketPriority
  block?: BlockDates
}

export interface TicketUpdate {
  priority?: TicketPriority
  status?: TaskStatus
  assigned_to?: number | null
  resolution?: string
  open_room?: boolean
}
