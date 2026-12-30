import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotifications } from '../contexts/NotificationContext'
import { adminApi } from '../lib/apiClient'
import type { Booking, BookingStatus, BookingUpdate, ContactMessage, ManualBookingCreate, Room, RoomCreate, RoomUpdate } from '../types/admin'

const ROOMS_KEY = ['admin', 'rooms'] as const
const BOOKINGS_KEY = ['admin', 'bookings'] as const
const MESSAGES_KEY = ['admin', 'messages'] as const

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
        { id: tempId, ...newBooking, status: 'confirmed' as const },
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
        old.map((b) => (b.id === id ? { ...b, ...data } : b)),
      )
      return { snapshot }
    },

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(BOOKINGS_KEY, ctx?.snapshot)
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
    },
  })
}

export function useUpdateRoom() {
  const qc = useQueryClient()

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

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(ROOMS_KEY, ctx?.snapshot)
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
    },
  })
}

export function useDeleteRoom() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: (id: number) => adminApi.deleteRoom(id),

    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ROOMS_KEY })
      const snapshot = qc.getQueryData<Room[]>(ROOMS_KEY)
      qc.setQueryData<Room[]>(ROOMS_KEY, (old = []) => old.filter((r) => r.id !== id))
      return { snapshot }
    },

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(ROOMS_KEY, ctx?.snapshot)
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: ROOMS_KEY })
    },
  })
}

export function useUpdateBookingStatus() {
  const qc = useQueryClient()
  const { notifyStatusChange } = useNotifications()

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

    onError: (_err, _vars, ctx) => {
      qc.setQueryData(BOOKINGS_KEY, ctx?.snapshot)
    },

    onSettled: () => {
      qc.invalidateQueries({ queryKey: BOOKINGS_KEY })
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
