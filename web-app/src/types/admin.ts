export type RoomType = 'single' | 'double' | 'suite' | 'vip_suite'
export type BookingStatus = 'pending' | 'confirmed' | 'rejected' | 'cancelled' | 'completed'

export interface Room {
  id: number
  room_number: string
  type: RoomType
  price_per_night: number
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
  guest_name: string
  guest_email?: string
  guest_phone?: string
  room_id: number
  start_date: string
  end_date: string
  status: BookingStatus
}

export interface ManualBookingCreate {
  guest_name: string
  guest_email?: string
  guest_phone?: string
  room_id: number
  start_date: string
  end_date: string
}

export interface BookingUpdate {
  guest_name?: string
  guest_email?: string
  guest_phone?: string
  start_date?: string
  end_date?: string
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
