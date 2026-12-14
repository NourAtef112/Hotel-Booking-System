import type { BookingStatus, HKStatus, RoomAvailability, RoomType } from './admin'
import type { StaffRole } from './staff'

/** GET /api/admin/search?q= — each group is empty when the role can't see it. */
export interface SearchResults {
  q: string
  bookings: { id: number; guest_name: string; room_number: string | null; check_in: string; check_out: string; status: BookingStatus }[]
  guests: { id: number; full_name: string; email: string | null; phone: string | null }[]
  rooms: { id: number; room_number: string; type: RoomType; hk_status: HKStatus; availability: RoomAvailability }[]
  staff: { id: number; full_name: string | null; email: string; role: StaffRole; is_active: boolean }[]
}
