import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useNotifications } from '../contexts/NotificationContext'
import { adminApi, asksFirst, getErrorMessage } from '../lib/apiClient'
import type {
  Booking, BookingPage, BookingQuery, BookingStatus, BookingUpdate, ContactMessage, FrontDeskAction, GuestQuery, GuestUpdate, HKStatus, RoomAvailability, ManualBookingCreate, Room, RoomCreate, RoomUpdate,
} from '../types/admin'
import type { FolioChange } from '../types/folio'
import type { HKTaskCreate, HKTaskUpdate, RoomBlockCreate, RoomBlockUpdate } from '../types/housekeeping'
import type { BlockDates, TicketCreate, TicketUpdate } from '../types/maintenance'
import type { MessageCreate } from '../types/guestMessages'
import type { SearchResults } from '../types/search'
import { tr } from '../lib/i18n'

const ROOMS_KEY = ['admin', 'rooms'] as const
const BOOKINGS_KEY = ['admin', 'bookings'] as const
const GUESTS_KEY = ['admin', 'guests'] as const
const FRONT_DESK_KEY = ['admin', 'front-desk'] as const
const HK_KEY = ['admin', 'housekeeping'] as const
const MESSAGES_KEY = ['admin', 'messages'] as const
const BLOCKS_KEY = ['admin', 'room-blocks'] as const
const TICKETS_KEY = ['admin', 'maintenance'] as const

/** What a booking form may put in the cached list before the server answers: never the raw national ID. */
function shownFields<T extends { national_id?: string }>(data: T): Omit<T, 'national_id'> {
  const rest = { ...data }
  delete rest.national_id
  return rest
}

export function useGuestsPage(query: GuestQuery) {
  return useQuery({
    queryKey: [...GUESTS_KEY, 'page', query],
    queryFn: () => adminApi.getGuests(query).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

export function useGuestDetail(id: number | null) {
  return useQuery({
    queryKey: [...GUESTS_KEY, 'detail', id],
    queryFn: () => adminApi.getGuest(id as number).then((r) => r.data),
    enabled: id != null,
  })
}

/** Other profiles that may be the same person. */
export function useGuestDuplicates(id: number) {
  return useQuery({
    queryKey: [...GUESTS_KEY, 'duplicates', id],
    queryFn: () => adminApi.getGuestDuplicates(id).then((r) => r.data),
  })
}

type GuestChange = { do: 'update'; data: GuestUpdate } | { do: 'merge'; fromId: number; allowDifferentIds: boolean }

/** Edit a profile, or merge another one into it. The caller shows errors next to its form. */
export function useGuestChange(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: GuestChange) =>
      (c.do === 'update' ? adminApi.updateGuest(id, c.data) : adminApi.mergeGuest(id, c.fromId, c.allowDifferentIds)).then((r) => r.data),
    onSuccess: (guest) => qc.setQueryData([...GUESTS_KEY, 'detail', id], guest),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: FRONT_DESK_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

export function useAdminRooms() {
  return useQuery({
    queryKey: ROOMS_KEY,
    queryFn: () => adminApi.getRooms().then((r) => r.data),
  })
}

const BOOKING_PAGES_KEY = [...BOOKINGS_KEY, 'page'] as const
const UNAVAILABLE_KEY = [...BOOKINGS_KEY, 'unavailable'] as const

// Everything below is under BOOKINGS_KEY, so any booking change refreshes it.

/** One page of bookings; filtering, sorting and paging happen on the server. */
export function useBookingsPage(query: BookingQuery) {
  return useQuery({
    queryKey: [...BOOKING_PAGES_KEY, query],
    queryFn: () => adminApi.getBookings(query).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

export function useOverviewStats(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'stats', 'overview', dateFrom, dateTo],
    queryFn: () => adminApi.getOverviewStats(dateFrom, dateTo).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

export function useSummaryReport(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'reports', 'summary', dateFrom, dateTo],
    queryFn: () => adminApi.getSummaryReport(dateFrom, dateTo).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

/** One day's report; null is today. */
export function useDailyReport(date: string | null) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'reports', 'daily', date],
    queryFn: () => adminApi.getDailyReport(date).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

/** A booking's charges, payments and balance. */
export function useFolio(bookingId: number) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'folio', bookingId],
    queryFn: () => adminApi.getFolio(bookingId).then((r) => r.data),
  })
}

/** The caller shows errors next to its form. */
export function useFolioChange(bookingId: number) {
  const qc = useQueryClient()
  const key = [...BOOKINGS_KEY, 'folio', bookingId]
  return useMutation({
    mutationFn: (change: FolioChange) => adminApi.changeFolio(bookingId, change).then((r) => r.data),
    onSuccess: (folio) => {
      qc.setQueryData(key, folio)
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
    // E.g. someone else just took the payment: show what is true now.
    onError: () => qc.invalidateQueries({ queryKey: key }),
  })
}

export function useRevenueSeries(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'stats', 'revenue', dateFrom, dateTo],
    queryFn: () => adminApi.getRevenueSeries(dateFrom, dateTo).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

export function useRoomActivity(roomId: number) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'room', roomId],
    queryFn: () => adminApi.getRoomActivity(roomId).then((r) => r.data),
  })
}

/** Ids of rooms that can't be sold for the stay; asks only once both dates make sense. */
export function useUnavailableRooms(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...UNAVAILABLE_KEY, dateFrom, dateTo],
    queryFn: () => adminApi.getUnavailableRooms(dateFrom, dateTo).then((r) => r.data),
    enabled: !!dateFrom && !!dateTo && dateTo > dateFrom,
  })
}

/** Change one booking in every loaded page before the server answers; returns the undo. */
async function patchBooking(qc: QueryClient, id: number, change: Partial<Booking>): Promise<() => void> {
  await qc.cancelQueries({ queryKey: BOOKING_PAGES_KEY })
  const before = qc.getQueriesData<BookingPage>({ queryKey: BOOKING_PAGES_KEY })
  qc.setQueriesData<BookingPage>({ queryKey: BOOKING_PAGES_KEY }, (page) =>
    page && { ...page, items: page.items.map((b) => (b.id === id ? { ...b, ...change } : b)) },
  )
  return () => before.forEach(([key, page]) => qc.setQueryData(key, page))
}

export function useCreateRoom() {
  const qc = useQueryClient()
  const { notifyNewRoom } = useNotifications()

  return useMutation({
    mutationFn: (data: RoomCreate) => adminApi.createRoom(data).then((r) => r.data),

    onMutate: async (newRoom) => {
      await qc.cancelQueries({ queryKey: ROOMS_KEY })
      const snapshot = qc.getQueryData<Room[]>(ROOMS_KEY) ?? []
      const tempId = -Date.now()

      qc.setQueryData<Room[]>(ROOMS_KEY, [...snapshot, { id: tempId, ...newRoom }])
      return { snapshot, tempId }
    },

    onSuccess: (serverRoom, _vars, ctx) => {
      qc.setQueryData<Room[]>(ROOMS_KEY, (old = []) =>
        old.map((r) => (r.id === ctx?.tempId ? serverRoom : r)),
      )
      notifyNewRoom(serverRoom)
    },

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(ROOMS_KEY, ctx?.snapshot ?? [])
    },
  })
}

export function useCreateManualBooking() {
  const qc = useQueryClient()
  const { notifyNewBooking } = useNotifications()

  return useMutation({
    mutationFn: (data: ManualBookingCreate) =>
      adminApi.createManualBooking(data).then((r) => r.data),

    onSuccess: notifyNewBooking,

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
    },
  })
}

export function useUpdateBooking() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: BookingUpdate }) =>
      adminApi.updateBooking(id, data).then((r) => r.data),

    onMutate: async ({ id, data }) => ({ undo: await patchBooking(qc, id, shownFields(data)) }),
    onError: (_err, _vars, ctx) => ctx?.undo(),

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
    },
  })
}

export function useUpdateRoom() {
  const qc = useQueryClient()
  const { showError } = useNotifications()

  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: RoomUpdate }) =>
      adminApi.updateRoom(id, data).then((r) => r.data),

    onMutate: async ({ id, data }) => {
      await qc.cancelQueries({ queryKey: ROOMS_KEY })
      const snapshot = qc.getQueryData<Room[]>(ROOMS_KEY)
      qc.setQueryData<Room[]>(ROOMS_KEY, (old = []) =>
        old.map((r) => (r.id === id ? { ...r, ...data } : r)),
      )
      return { snapshot }
    },

    onError: (err, _vars, ctx) => {
      qc.setQueryData(ROOMS_KEY, ctx?.snapshot)
      showError(tr('Room not updated'), getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
    },
  })
}

export function useDeleteRoom() {
  const qc = useQueryClient()
  const { showError } = useNotifications()

  return useMutation({
    mutationFn: (id: number) => adminApi.deleteRoom(id),

    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ROOMS_KEY })
      const snapshot = qc.getQueryData<Room[]>(ROOMS_KEY)
      qc.setQueryData<Room[]>(ROOMS_KEY, (old = []) => old.filter((r) => r.id !== id))
      return { snapshot }
    },

    onError: (err, _vars, ctx) => {
      qc.setQueryData(ROOMS_KEY, ctx?.snapshot)
      showError(tr('Room not deleted'), getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
    },
  })
}

/** Today's arrivals, departures and in-house guests; refreshed every minute. */
export function useFrontDeskToday() {
  return useQuery({
    queryKey: [...FRONT_DESK_KEY, 'today'],
    queryFn: () => adminApi.getFrontDeskToday().then((r) => r.data),
    refetchInterval: 60_000,
  })
}

/** Check in, check out, or mark a no-show. The server checks dates and the room, so nothing is guessed in the cache. */
export function useFrontDeskAction() {
  const qc = useQueryClient()
  const { notifyStatusChange, showError } = useNotifications()

  return useMutation({
    mutationFn: ({ id, action, anyway = false }: { id: number; action: FrontDeskAction; anyway?: boolean }) =>
      adminApi.frontDeskAction(id, action, anyway).then((r) => r.data),

    onSuccess: (booking) => notifyStatusChange(booking),

    onError: (err, { id }) => {
      // The caller asks those itself.
      if (!asksFirst(err)) showError(tr('Booking #{0} not updated', id), getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
      qc.invalidateQueries({ queryKey: FRONT_DESK_KEY })
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
      qc.invalidateQueries({ queryKey: HK_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

export function useUpdateBookingStatus() {
  const qc = useQueryClient()
  const { notifyStatusChange, showError } = useNotifications()

  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: BookingStatus }) =>
      adminApi.updateBookingStatus(id, status).then((r) => r.data),

    onMutate: async ({ id, status }) => ({ undo: await patchBooking(qc, id, { status }) }),

    onSuccess: (serverBooking) => {
      notifyStatusChange(serverBooking)
    },

    onError: (err, { id }, ctx) => {
      ctx?.undo()
      showError(tr('Booking #{0} not updated', id), getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
    },
  })
}

// ── Housekeeping ──────────────────────────────────────────────────────────────

/** The shared housekeeping board; every device sees the same state (refreshed every 30 s). */
export function useHousekeepingBoard() {
  return useQuery({
    queryKey: [...HK_KEY, 'board'],
    queryFn: () => adminApi.getHousekeepingBoard().then((r) => r.data),
    refetchInterval: 30_000,
  })
}

type HKChange =
  | { kind: 'status'; roomId: number; hk_status: HKStatus }
  | { kind: 'availability'; roomId: number; availability: RoomAvailability; reason?: string }
  | { kind: 'task'; id: number; data: HKTaskUpdate }
  | { kind: 'newTask'; data: HKTaskCreate }

/** Any housekeeping change. The board is refetched afterwards, so nothing is guessed in the cache. */
export function useHousekeepingChange() {
  const qc = useQueryClient()
  const { showError } = useNotifications()
  return useMutation({
    mutationFn: (c: HKChange): Promise<unknown> => {
      switch (c.kind) {
        case 'status': return adminApi.setRoomHKStatus(c.roomId, c.hk_status)
        case 'availability': return adminApi.setRoomAvailability(c.roomId, c.availability, c.reason)
        case 'task': return adminApi.updateHKTask(c.id, c.data)
        case 'newTask': return adminApi.createHKTask(c.data)
      }
    },
    onError: (err) => showError(tr('Not saved'), getErrorMessage(err)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: HK_KEY })
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

// ── Messages to a booking's guest ─────────────────────────────────────────────

export function useGuestMessages(bookingId: number) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'messages', bookingId],
    queryFn: () => adminApi.getGuestMessages(bookingId).then((r) => r.data),
  })
}

export function useSendGuestMessage(bookingId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: MessageCreate) => adminApi.sendGuestMessage(bookingId, data).then((r) => r.data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: [...BOOKINGS_KEY, 'messages', bookingId] })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

// ── Night audit ───────────────────────────────────────────────────────────────

const NIGHT_KEY = ['admin', 'night-audit'] as const

/** What is left to do for a day; '' asks for the next day to close. */
export function useDayCheck(day: string) {
  return useQuery({
    queryKey: [...NIGHT_KEY, 'day', day],
    queryFn: () => adminApi.getDayCheck(day || undefined).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
}

export function useClosedDays() {
  const [limit, setLimit] = useState(30)
  const query = useQuery({
    queryKey: [...NIGHT_KEY, 'days', limit],
    queryFn: () => adminApi.getClosedDays(limit).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
  return { ...query, more: () => setLimit((n) => Math.min(n + 60, 366)) }
}

export function useNightAuditChange() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: { do: 'close'; day: string; note: string } | { do: 'reopen'; day: string }): Promise<unknown> =>
      c.do === 'close' ? adminApi.closeDay(c.day, c.note || undefined) : adminApi.reopenDay(c.day),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: NIGHT_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

// ── Maintenance ───────────────────────────────────────────────────────────────

export function useTickets(view: 'open' | 'done', enabled = true) {
  return useQuery({
    queryKey: [...TICKETS_KEY, view],
    queryFn: () => adminApi.getTickets(view).then((r) => r.data),
    enabled,
  })
}

type TicketChange =
  | { do: 'create'; data: TicketCreate }
  | { do: 'update'; id: number; data: TicketUpdate }
  | { do: 'close'; id: number; data: BlockDates }

/** Report, change or finish a repair. The caller shows errors next to its form. */
export function useTicketChange() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: TicketChange) => {
      switch (c.do) {
        case 'create': return adminApi.createTicket(c.data)
        case 'update': return adminApi.updateTicket(c.id, c.data)
        case 'close': return adminApi.closeRoomForTicket(c.id, c.data)
      }
    },
    onSettled: () => {
      for (const queryKey of [TICKETS_KEY, BLOCKS_KEY, HK_KEY, [...BOOKINGS_KEY, 'unavailable'], ['admin', 'audit']]) qc.invalidateQueries({ queryKey })
    },
  })
}

// ── Search ────────────────────────────────────────────────────────────────────

/** Server search for the command palette; `q` should already be debounced. */
export function useSearch(q: string) {
  const term = q.trim()
  const id = term.replace(/^#/, '')
  return useQuery<SearchResults>({
    queryKey: ['admin', 'search', term],
    queryFn: ({ signal }) => adminApi.search(term, signal).then((r) => r.data),
    enabled: term.length >= 2 || /^\d+$/.test(id),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  })
}

// ── Tape chart ────────────────────────────────────────────────────────────────

/** Bookings for a date window (under BOOKINGS_KEY, so every booking change refreshes it). */
export function useCalendarBookings(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...BOOKINGS_KEY, 'calendar', dateFrom, dateTo],
    queryFn: () => adminApi.getCalendarBookings(dateFrom, dateTo).then((r) => r.data),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

export function useRoomBlocks(dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: [...BLOCKS_KEY, dateFrom, dateTo],
    queryFn: () => adminApi.getRoomBlocks(dateFrom, dateTo).then((r) => r.data),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

type BlockChange =
  | { kind: 'create'; data: RoomBlockCreate }
  | { kind: 'update'; id: number; data: RoomBlockUpdate }
  | { kind: 'delete'; id: number }

/** Add, change or remove a room block. Errors are left to the caller (the dialog shows them). */
export function useRoomBlockChange() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: BlockChange): Promise<unknown> => {
      switch (c.kind) {
        case 'create': return adminApi.createRoomBlock(c.data)
        case 'update': return adminApi.updateRoomBlock(c.id, c.data)
        case 'delete': return adminApi.deleteRoomBlock(c.id)
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: BLOCKS_KEY })
      qc.invalidateQueries({ queryKey: UNAVAILABLE_KEY })
      qc.invalidateQueries({ queryKey: HK_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

/** Move or stretch a booking. The chart keeps the bar where it was dropped until this settles. */
export function useMoveBooking() {
  const qc = useQueryClient()
  const { showError } = useNotifications()
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; start_date: string; end_date: string; room_id: number }) =>
      adminApi.updateBooking(id, data).then((r) => r.data),
    onError: (err, { id }) => showError(tr('Booking #{0} not moved', id), getErrorMessage(err)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
      qc.invalidateQueries({ queryKey: FRONT_DESK_KEY })
      qc.invalidateQueries({ queryKey: ['admin', 'audit'] })
    },
  })
}

// Contact-form messages from the guest site, refreshed every minute
export function useAdminMessages() {
  return useQuery({
    queryKey: MESSAGES_KEY,
    queryFn: () => adminApi.getMessages().then((r) => r.data),
    refetchInterval: 60_000,
  })
}

export function useSetMessageRead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, isRead }: { id: number; isRead: boolean }) =>
      adminApi.setMessageRead(id, isRead).then((r) => r.data),
    onSuccess: (updated) => {
      qc.setQueryData<ContactMessage[]>(MESSAGES_KEY, (old = []) =>
        old.map((m) => (m.id === updated.id ? updated : m)),
      )
    },
  })
}
