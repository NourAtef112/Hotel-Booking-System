import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotifications } from '../contexts/NotificationContext'
import { adminApi, getErrorMessage } from '../lib/apiClient'
import type {
  Booking, BookingStatus, BookingUpdate, FrontDeskAction, GuestQuery, ManualBookingCreate, Room, RoomCreate, RoomUpdate,
} from '../types/admin'

const ROOMS_KEY = ['admin', 'rooms'] as const
const BOOKINGS_KEY = ['admin', 'bookings'] as const
const GUESTS_KEY = ['admin', 'guests'] as const
const FRONT_DESK_KEY = ['admin', 'front-desk'] as const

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

export function useAdminRooms() {
  return useQuery({
    queryKey: ROOMS_KEY,
    queryFn: () => adminApi.getRooms().then((r) => r.data),
  })
}

export function useAdminBookings() {
  return useQuery({
    queryKey: BOOKINGS_KEY,
    queryFn: () => adminApi.getBookings().then((r) => r.data),
  })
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

    onMutate: async (newBooking) => {
      await qc.cancelQueries({ queryKey: BOOKINGS_KEY })
      const snapshot = qc.getQueryData<Booking[]>(BOOKINGS_KEY) ?? []
      const tempId = -Date.now()

      qc.setQueryData<Booking[]>(BOOKINGS_KEY, [
        ...snapshot,
        { id: tempId, ...shownFields(newBooking), status: 'confirmed' as const },
      ])
      return { snapshot, tempId }
    },

    onSuccess: (serverBooking, _vars, ctx) => {
      qc.setQueryData<Booking[]>(BOOKINGS_KEY, (old = []) =>
        old.map((b) => (b.id === ctx?.tempId ? serverBooking : b)),
      )
      notifyNewBooking(serverBooking)
    },

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(BOOKINGS_KEY, ctx?.snapshot ?? [])
    },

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

    onMutate: async ({ id, data }) => {
      await qc.cancelQueries({ queryKey: BOOKINGS_KEY })
      const snapshot = qc.getQueryData<Booking[]>(BOOKINGS_KEY)
      qc.setQueryData<Booking[]>(BOOKINGS_KEY, (old = []) =>
        old.map((b) => (b.id === id ? { ...b, ...shownFields(data) } : b)),
      )
      return { snapshot }
    },

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(BOOKINGS_KEY, ctx?.snapshot)
    },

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
      showError('Room not updated', getErrorMessage(err))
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
      showError('Room not deleted', getErrorMessage(err))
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
    mutationFn: ({ id, action }: { id: number; action: FrontDeskAction }) =>
      adminApi.frontDeskAction(id, action).then((r) => r.data),

    onSuccess: (booking) => notifyStatusChange(booking),

    onError: (err, { id }) => {
      showError(`Booking #${id} not updated`, getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
      qc.invalidateQueries({ queryKey: FRONT_DESK_KEY })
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

    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: BOOKINGS_KEY })
      const snapshot = qc.getQueryData<Booking[]>(BOOKINGS_KEY)
      qc.setQueryData<Booking[]>(BOOKINGS_KEY, (old = []) =>
        old.map((b) => (b.id === id ? { ...b, status } : b)),
      )
      return { snapshot }
    },

    onSuccess: (serverBooking) => {
      notifyStatusChange(serverBooking)
    },

    onError: (err, { id }, ctx) => {
      qc.setQueryData(BOOKINGS_KEY, ctx?.snapshot)
      showError(`Booking #${id} not updated`, getErrorMessage(err))
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
      qc.invalidateQueries({ queryKey: GUESTS_KEY })
    },
  })
}
