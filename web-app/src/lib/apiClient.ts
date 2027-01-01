import axios from 'axios'
import { endSession, getToken, getTokenPayload } from './auth'
import { once } from './requestId'
import type { Folio, FolioChange } from '../types/folio'
import type { DailyReport, SummaryReport } from '../types/reports'
import type {
  Booking, BookingPage, BookingQuery, BookingStatus, BookingUpdate, ContactMessage, OverviewStats, RevenueSeries, RoomActivity, FrontDeskAction, FrontDeskToday, GuestDetail, GuestDuplicate, GuestUpdate, HKStatus, RoomAvailability, GuestPage, GuestPII, GuestQuery, ManualBookingCreate, Room,
  RoomCreate, RoomUpdate,
} from '../types/admin'
import type { Me, RoleInfo, StaffCreate, StaffCreated, StaffMember, StaffUpdate } from '../types/staff'
import type { AuditPage, AuditQuery } from '../types/audit'
import type { NotificationFeed } from '../types/notifications'
import type { BlockDates, Ticket, TicketCreate, TicketList, TicketUpdate } from '../types/maintenance'
import type { BookingMessages, MessageCreate, SentMessage } from '../types/guestMessages'
import type { ClosedDay, DayCheck } from '../types/nightAudit'
import type { SearchResults } from '../types/search'
import type {
  BoardRoom, HKTask, HKTaskCreate, HKTaskUpdate, HousekeepingBoard, RoomBlock, RoomBlockCreate, RoomBlockUpdate,
} from '../types/housekeeping'
import { tr, trServer } from './i18n'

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

type ValidationIssue = { loc?: (string | number)[]; msg?: string }

/**
 * A sentence to show staff for a failed request. Understands the backend's
 * three error shapes:
 *   - {detail: {error_code, message}}   admin routes (app/api/admin_errors.py)
 *   - {detail: "text"}                  plain HTTPException
 *   - {error_code: "VALIDATION_ERROR", message, details: {errors: [...]}}   schema validation
 */
export function getErrorMessage(err: unknown, fallback = tr('Something went wrong. Please try again.')): string {
  const res = (err as { response?: { status?: number; data?: unknown } })?.response
  if (!res) {
    return (err as { code?: string })?.code === 'ERR_NETWORK'
      ? tr('Cannot reach the server. Check your connection and try again.')
      : fallback
  }
  const data = (res.data ?? {}) as {
    detail?: unknown
    message?: string
    error_code?: string
    details?: { errors?: ValidationIssue[] }
  }
  const { detail } = data
  if (typeof detail === 'string' && detail) return trServer(detail)
  if (detail && typeof detail === 'object' && typeof (detail as { message?: unknown }).message === 'string') {
    return trServer((detail as { message: string }).message)
  }
  if (data.error_code === 'VALIDATION_ERROR') {
    const first = data.details?.errors?.[0]
    if (first?.msg) {
      const field = first.loc?.filter((p) => p !== 'body').join('.')
      return field ? `${field}: ${trServer(first.msg)}` : trServer(first.msg)
    }
  }
  if (typeof data.message === 'string' && data.message) return trServer(data.message)
  if (res.status && res.status >= 500) return tr('The server had a problem. Please try again in a moment.')
  return fallback
}

/** Not a failure but a question for the desk: go ahead anyway? */
export function asksFirst(err: unknown): boolean {
  return ['ROOM_NOT_READY', 'BALANCE_DUE'].includes(getErrorCode(err) ?? '')
}

/** Machine-readable code from an API error, if any (e.g. 'BOOKING_OVERLAP'). */
export function getErrorCode(err: unknown): string | undefined {
  const data = (err as { response?: { data?: { detail?: { error_code?: string }; error_code?: string } } })?.response?.data
  return data?.detail?.error_code ?? data?.error_code
}

/** POST that makes one thing even when it is sent twice. The user is part of the form: two people may want the same. */
const createOnce = <T,>(path: string, data: object) =>
  once([getTokenPayload()?.sub, path, data], (request_id) => http.post<T>(path, { ...data, request_id }))

/** Tell the server to stop accepting the current token, so a copy of it is useless after signing out. */
export function revokeToken() {
  const token = getToken()
  if (!token) return
  // Plain fetch: a 401 here (already expired) needs no handling. keepalive lets it finish if the tab closes.
  fetch(`${http.defaults.baseURL}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    keepalive: true,
  }).catch(() => {})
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
      // Expired, revoked, or unknown token, or a deactivated account.
      endSession(errorDetail(err).error_code === 'ACCOUNT_DISABLED' ? 'disabled' : 'expired')
    } else if (status === 403) {
      const { error_code, message } = errorDetail(err)
      if (error_code === 'NOT_STAFF') {
        // Valid token, but not a staff account at all: nothing here will work.
        endSession('not_staff')
      } else {
        // Staff member without this particular permission: keep the session.
        apiEvents.dispatchEvent(
          new CustomEvent('forbidden', { detail: { message: message ?? tr('You don\'t have permission to do that.') } }),
        )
      }
    }
    return Promise.reject(err)
  },
)

export const adminApi = {
  getRooms: (skip = 0, limit = 200) =>
    http.get<Room[]>('/api/admin/rooms', { params: { skip, limit } }),

  getBookings: (query: BookingQuery) => http.get<BookingPage>('/api/admin/bookings', { params: query }),

  getOverviewStats: (dateFrom: string, dateTo: string) =>
    http.get<OverviewStats>('/api/admin/stats/overview', { params: { date_from: dateFrom, date_to: dateTo } }),
  getRevenueSeries: (dateFrom: string, dateTo: string, granularity: 'month' | 'day' = 'month') =>
    http.get<RevenueSeries>('/api/admin/stats/revenue', { params: { date_from: dateFrom, date_to: dateTo, granularity } }),
  getSummaryReport: (dateFrom: string, dateTo: string) =>
    http.get<SummaryReport>('/api/admin/reports/summary', { params: { date_from: dateFrom, date_to: dateTo } }),
  /** null: today. */
  getDailyReport: (date: string | null) =>
    http.get<DailyReport>('/api/admin/reports/daily', { params: { date: date ?? undefined } }),
  getRoomActivity: (id: number) => http.get<RoomActivity>(`/api/admin/rooms/${id}/activity`),
  /** Rooms that can't be sold for a stay: booked, blocked or out of order. */
  getUnavailableRooms: (dateFrom: string, dateTo: string) =>
    http.get<number[]>('/api/admin/rooms/unavailable', { params: { date_from: dateFrom, date_to: dateTo } }),

  search: (q: string, signal?: AbortSignal) => http.get<SearchResults>('/api/admin/search', { params: { q }, signal }),

  getBooking: (id: number) => http.get<Booking>(`/api/admin/bookings/${id}`),

  getNotifications: () => http.get<NotificationFeed>('/api/admin/notifications'),
  readNotifications: (upTo: number) => http.post('/api/admin/notifications/read', { up_to_id: upTo }),
  clearNotifications: (upTo: number) => http.post('/api/admin/notifications/clear', { up_to_id: upTo }),
  dismissNotification: (id: number) => http.post(`/api/admin/notifications/${id}/dismiss`),

  /** Bookings that hold a room on any day in [dateFrom, dateTo). */
  getCalendarBookings: (dateFrom: string, dateTo: string) =>
    http.get<Booking[]>('/api/admin/bookings/calendar', { params: { date_from: dateFrom, date_to: dateTo } }),

  createRoom: (data: RoomCreate) =>
    http.post<Room>('/api/admin/rooms', data),

  createManualBooking: (data: ManualBookingCreate) =>
    createOnce<Booking>('/api/admin/bookings/manual', data),

  updateBookingStatus: (id: number, status: BookingStatus) =>
    http.patch<Booking>(`/api/admin/bookings/${id}/status`, { status }),

  /** anyway: the desk confirmed checking in to a room that isn't clean, or out a guest who still owes money. */
  frontDeskAction: (id: number, action: FrontDeskAction, anyway = false) =>
    http.post<Booking>(`/api/admin/bookings/${id}/${action}`,
      anyway ? (action === 'check-out' ? { allow_unpaid: true } : { allow_not_ready: true }) : undefined),

  getFolio: (id: number) => http.get<Folio>(`/api/admin/bookings/${id}/folio`),
  changeFolio: (id: number, change: FolioChange) => {
    const base = `/api/admin/bookings/${id}`
    switch (change.do) {
      case 'charge': { const { do: _, ...body } = change; return http.post<Folio>(`${base}/charges`, body) }
      case 'payment': { const { do: _, ...body } = change; return http.post<Folio>(`${base}/payments`, body) }
      case 'void': return http.post<Folio>(`${base}/charges/${change.chargeId}/void`, { reason: change.reason })
      case 'refund': { const { do: _, paymentId, ...body } = change; return http.post<Folio>(`${base}/payments/${paymentId}/refund`, body) }
    }
  },

  getRoomBlocks: (dateFrom: string, dateTo: string) =>
    http.get<RoomBlock[]>('/api/admin/room-blocks', { params: { date_from: dateFrom, date_to: dateTo } }),
  createRoomBlock: (data: RoomBlockCreate) => createOnce<RoomBlock>('/api/admin/room-blocks', data),
  updateRoomBlock: (id: number, data: RoomBlockUpdate) => http.patch<RoomBlock>(`/api/admin/room-blocks/${id}`, data),
  deleteRoomBlock: (id: number) => http.delete(`/api/admin/room-blocks/${id}`),
  getGuestMessages: (bookingId: number) => http.get<BookingMessages>(`/api/admin/bookings/${bookingId}/messages`),
  sendGuestMessage: (bookingId: number, data: MessageCreate) =>
    createOnce<{ message: SentMessage; link: string | null }>(`/api/admin/bookings/${bookingId}/messages`, data),
  getDayCheck: (day?: string) => http.get<DayCheck>('/api/admin/night-audit', { params: { date: day } }),
  getClosedDays: (limit: number) => http.get<{ items: ClosedDay[]; total: number }>('/api/admin/night-audit/days', { params: { limit } }),
  closeDay: (day: string, note?: string) => http.post<ClosedDay>('/api/admin/night-audit/close', { day, note }),
  reopenDay: (day: string) => http.delete(`/api/admin/night-audit/${day}`),
  getTickets: (view: 'open' | 'done') => http.get<TicketList>('/api/admin/maintenance/tickets', { params: { view } }),
  createTicket: (data: TicketCreate) => createOnce<Ticket>('/api/admin/maintenance/tickets', data),
  updateTicket: (id: number, data: TicketUpdate) => http.patch<Ticket>(`/api/admin/maintenance/tickets/${id}`, data),
  closeRoomForTicket: (id: number, data: BlockDates) => http.post<Ticket>(`/api/admin/maintenance/tickets/${id}/block`, data),

  getHousekeepingBoard: () => http.get<HousekeepingBoard>('/api/admin/housekeeping/board'),

  setRoomHKStatus: (roomId: number, hk_status: HKStatus) =>
    http.patch<BoardRoom>(`/api/admin/rooms/${roomId}/housekeeping`, { hk_status }),

  setRoomAvailability: (roomId: number, availability: RoomAvailability, reason?: string) =>
    http.patch<BoardRoom>(`/api/admin/rooms/${roomId}/availability`, { availability, reason }),

  createHKTask: (data: HKTaskCreate) => createOnce<HKTask>('/api/admin/housekeeping/tasks', data),

  updateHKTask: (id: number, data: HKTaskUpdate) => http.patch<HKTask>(`/api/admin/housekeeping/tasks/${id}`, data),

  getFrontDeskToday: () => http.get<FrontDeskToday>('/api/admin/front-desk/today'),

  updateBooking: (id: number, data: BookingUpdate) =>
    http.patch<Booking>(`/api/admin/bookings/${id}`, data),

  updateRoom: (id: number, data: RoomUpdate) =>
    http.patch<Room>(`/api/admin/rooms/${id}`, data),

  deleteRoom: (id: number) =>
    http.delete(`/api/admin/rooms/${id}`),

  getGuests: (query: GuestQuery) =>
    http.get<GuestPage>('/api/admin/guests', { params: { ...query, q: query.q?.trim() || undefined } }),

  getGuest: (id: number) =>
    http.get<GuestDetail>(`/api/admin/guests/${id}`),

  updateGuest: (id: number, data: GuestUpdate) =>
    http.patch<GuestDetail>(`/api/admin/guests/${id}`, data),

  getGuestDuplicates: (id: number) =>
    http.get<GuestDuplicate[]>(`/api/admin/guests/${id}/duplicates`),

  /** Moves everything of `fromId` to `id` and deletes `fromId`. */
  mergeGuest: (id: number, fromId: number, allowDifferentIds: boolean) =>
    http.post<GuestDetail>(`/api/admin/guests/${id}/merge`, { from_id: fromId, allow_different_ids: allowDifferentIds }),

  revealGuestPII: (id: number) =>
    http.post<GuestPII>(`/api/admin/guests/${id}/reveal-pii`),

  getMe: () => http.get<Me>('/api/v1/auth/me'),
  changeMyPassword: (current_password: string, new_password: string) =>
    http.post<void>('/api/v1/auth/me/password', { current_password, new_password }),

  getAudit: (query: AuditQuery) => http.get<AuditPage>('/api/admin/audit', { params: query }),

  getStaff: () => http.get<StaffMember[]>('/api/admin/staff'),
  getRoles: () => http.get<RoleInfo[]>('/api/admin/staff/roles'),
  createStaff: (data: StaffCreate) => http.post<StaffCreated>('/api/admin/staff', data),
  updateStaff: (id: number, data: StaffUpdate) => http.patch<StaffMember>(`/api/admin/staff/${id}`, data),
  setStaffActive: (id: number, active: boolean) =>
    http.post<StaffMember>(`/api/admin/staff/${id}/${active ? 'activate' : 'deactivate'}`),
  resetStaffPassword: (id: number) =>
    http.post<{ temporary_password: string }>(`/api/admin/staff/${id}/reset-password`),

  getMessages: (skip = 0, limit = 200) =>
    http.get<ContactMessage[]>('/api/admin/messages', { params: { skip, limit } }),

  setMessageRead: (id: number, isRead: boolean) =>
    http.patch<ContactMessage>(`/api/admin/messages/${id}`, { is_read: isRead }),
}
