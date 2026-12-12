import axios from 'axios'
import { endSession, getToken } from './auth'
import type { Booking, BookingStatus, BookingUpdate, ManualBookingCreate, Room, RoomCreate, RoomUpdate } from '../types/admin'

const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000',
})

/**
 * Non-fatal API events the UI should surface. Fired for a 403 that is about a
 * specific permission (the session stays valid), so pages don't each need to
 * handle it. Listen with `apiEvents.addEventListener('forbidden', ...)`.
 */
export const apiEvents = new EventTarget()
export type ForbiddenEvent = CustomEvent<{ message: string }>

function errorDetail(err: unknown): { error_code?: string; message?: string } {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  return detail && typeof detail === 'object' ? (detail as { error_code?: string; message?: string }) : {}
}

// Every /api/admin route requires a staff JWT.
http.interceptors.request.use((config) => {
  const token = getToken()
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

http.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err?.response?.status
    if (status === 401) {
      // Expired, revoked, or unknown token.
      endSession('expired')
    } else if (status === 403) {
      const { error_code, message } = errorDetail(err)
      if (error_code === 'NOT_STAFF') {
        // Valid token, but not a staff account at all: nothing here will work.
        endSession('not_staff')
      } else {
        // Staff member without this particular permission: keep the session.
        apiEvents.dispatchEvent(
          new CustomEvent('forbidden', { detail: { message: message ?? "You don't have permission to do that." } }),
        )
      }
    }
    return Promise.reject(err)
  },
)

export const adminApi = {
  getRooms: (skip = 0, limit = 200) =>
    http.get<Room[]>('/api/admin/rooms', { params: { skip, limit } }),

  getBookings: (skip = 0, limit = 100) =>
    http.get<Booking[]>('/api/admin/bookings', { params: { skip, limit } }),

  createRoom: (data: RoomCreate) =>
    http.post<Room>('/api/admin/rooms', data),

  createManualBooking: (data: ManualBookingCreate) =>
    http.post<Booking>('/api/admin/bookings/manual', data),

  updateBookingStatus: (id: number, status: BookingStatus) =>
    http.patch<Booking>(`/api/admin/bookings/${id}/status`, { status }),

  updateBooking: (id: number, data: BookingUpdate) =>
    http.patch<Booking>(`/api/admin/bookings/${id}`, data),

  updateRoom: (id: number, data: RoomUpdate) =>
    http.patch<Room>(`/api/admin/rooms/${id}`, data),

  deleteRoom: (id: number) =>
    http.delete(`/api/admin/rooms/${id}`),
}
