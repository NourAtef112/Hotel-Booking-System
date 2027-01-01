import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { adminApi, apiEvents, type ForbiddenEvent } from '../lib/apiClient'
import { connectLive, type LiveStatus } from '../lib/liveEvents'
import { ME_KEY } from './AuthContext'
import type { Booking, Room } from '../types/admin'
import type { AppNotification, NotificationFeed, NotificationType } from '../types/notifications'
import { tr, trServer } from '../lib/i18n'

/**
 * Notifications and live updates.
 *
 * - The bell lists this user's feed from the server (GET /api/admin/notifications):
 *   what other staff did that matters to this role. Read / cleared / dismissed
 *   state is kept on the server, so it follows the user between devices.
 * - The live connection (/api/admin/events) tells us the moment anything is
 *   saved; we refetch the affected data and the feed. New feed entries pop up as toasts.
 * - The user's own actions only get a short confirmation toast.
 */

interface NotificationContextValue {
  notifications: AppNotification[]
  toasts: AppNotification[]
  unreadCount: number
  live: LiveStatus
  markAllRead: () => void
  clearAll: () => void
  dismiss: (id: string) => void
  dismissToast: (id: string) => void
  /** Transient error toast; not kept in the notification list. */
  showError: (title: string, message: string) => void
  // Confirmation toasts for the user's own actions
  notifyNewBooking: (booking: Booking) => void
  notifyStatusChange: (booking: Booking) => void
  notifyNewRoom: (room: Room) => void
}

const NOTES_KEY = ['admin', 'notifications'] as const
const KNOWN_KINDS: NotificationType[] = [
  'new_booking', 'booking_confirmed', 'booking_completed', 'booking_cancelled', 'new_room', 'needs_cleaning', 'room_out', 'task',
]

/** Which cached data each kind of change can affect. */
const AFFECTS: Record<string, QueryKey[]> = {
  night_audit: [['admin', 'night-audit']],
  booking: [['admin', 'night-audit'], ['admin', 'bookings'], ['admin', 'guests'], ['admin', 'front-desk'], ['admin', 'housekeeping']],
  // Room counts and availability feed the figures and the room picker.
  room: [['admin', 'rooms'], ['admin', 'bookings', 'stats'], ['admin', 'bookings', 'unavailable'], ['admin', 'housekeeping'], ['admin', 'front-desk']],
  hk_task: [['admin', 'housekeeping']],
  housekeeping: [['admin', 'housekeeping'], ['admin', 'rooms']],
  ticket: [['admin', 'maintenance']],
  room_block: [['admin', 'maintenance'], ['admin', 'room-blocks'], ['admin', 'bookings', 'unavailable'], ['admin', 'housekeeping']],
  guest: [['admin', 'guests'], ['admin', 'bookings'], ['admin', 'front-desk']],
  message: [['admin', 'messages']],
  user: [['admin', 'staff'], ME_KEY],
}
const ALWAYS: QueryKey[] = [['admin', 'audit'], NOTES_KEY]

/** The notification for a booking that just reached `b.status`, if that status is worth one. */
function statusNotice(b: Booking): [NotificationType, string, string] | null {
  const who = tr('Booking #{0} ({1})', b.id, b.guest_name)
  switch (b.status) {
    case 'confirmed': return ['booking_confirmed', tr('Booking Confirmed'), tr('{0} confirmed', who)]
    case 'checked_in': return ['booking_confirmed', tr('Guest Checked In'), tr('{0} checked in', who)]
    case 'checked_out': return ['booking_completed', tr('Guest Checked Out'), tr('{0} checked out', who)]
    case 'completed': return ['booking_completed', tr('Payment Received'), tr('{0} marked as completed', who)]
    case 'no_show': return ['booking_cancelled', tr('No-show'), tr('{0} did not arrive', who)]
    case 'cancelled': return ['booking_cancelled', tr('Booking Cancelled'), tr('{0} cancelled', who)]
    default: return null
  }
}

function fromFeed(i: NotificationFeed['items'][number]): AppNotification {
  return {
    id: String(i.id),
    serverId: i.id,
    type: (KNOWN_KINDS as string[]).includes(i.kind) ? (i.kind as NotificationType) : 'new_booking',
    title: trServer(i.title),
    message: trServer(i.body),
    timestamp: new Date(i.at),
    read: i.read,
    link: i.link,
  }
}

const NotificationContext = createContext<NotificationContextValue>({
  notifications: [],
  toasts: [],
  unreadCount: 0,
  live: 'connecting',
  markAllRead: () => {},
  clearAll: () => {},
  dismiss: () => {},
  dismissToast: () => {},
  showError: () => {},
  notifyNewBooking: () => {},
  notifyStatusChange: () => {},
  notifyNewRoom: () => {},
})

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient()
  const [toasts, setToasts] = useState<AppNotification[]>([])
  const [live, setLive] = useState<LiveStatus>('connecting')

  const toast = useCallback((item: Omit<AppNotification, 'id' | 'timestamp'> & { id?: string }) => {
    const full: AppNotification = { timestamp: new Date(), ...item, id: item.id ?? crypto.randomUUID() }
    setToasts((prev) => [full, ...prev.filter((t) => t.id !== full.id)].slice(0, 5))
  }, [])

  const showError = useCallback((title: string, message: string) => {
    toast({ type: 'error', title, message, read: true })
  }, [toast])

  // 403 on a specific action (the session is still fine): tell the user why.
  useEffect(() => {
    const onForbidden = (e: Event) => showError(tr('Not allowed'), (e as ForbiddenEvent).detail.message && trServer((e as ForbiddenEvent).detail.message as string))
    apiEvents.addEventListener('forbidden', onForbidden)
    return () => apiEvents.removeEventListener('forbidden', onForbidden)
  }, [showError])

  // ── The feed ──
  const { data: feed } = useQuery({
    queryKey: NOTES_KEY,
    queryFn: () => adminApi.getNotifications().then((r) => r.data),
    // The live connection triggers refetches; poll only while it is down.
    refetchInterval: live === 'live' ? false : 60_000,
  })
  const notifications = useMemo(() => (feed?.items ?? []).map(fromFeed), [feed])

  // New entries since the last fetch pop up (not on first load).
  const newestShown = useRef<number | null>(null)
  useEffect(() => {
    if (!feed) return
    const top = feed.items[0]?.id ?? 0
    if (newestShown.current === null) { newestShown.current = top; return }
    const fresh = feed.items.filter((i) => i.id > (newestShown.current ?? 0) && !i.read)
    fresh.slice(0, 3).reverse().forEach((i) => toast(fromFeed(i)))
    newestShown.current = Math.max(newestShown.current, top)
  }, [feed, toast])

  // ── Live connection ──
  const pending = useRef(new Map<string, QueryKey>())
  const flushTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    const queue = (keys: QueryKey[]) => {
      for (const k of keys) pending.current.set(JSON.stringify(k), k)
      window.clearTimeout(flushTimer.current)
      // Batch bursts (a check-out writes several rows) into one refetch per query.
      flushTimer.current = window.setTimeout(() => {
        for (const k of pending.current.values()) qc.invalidateQueries({ queryKey: k })
        pending.current.clear()
      }, 300)
    }
    const stop = connectLive({
      onChange: (c) => queue([...(AFFECTS[c.entity] ?? []), ...ALWAYS]),
      onResync: () => queue([['admin'], ME_KEY]),
      onStatus: setLive,
    })
    return () => {
      stop()
      window.clearTimeout(flushTimer.current)
    }
  }, [qc])

  // ── Feed actions (optimistic; the server is the source of truth) ──
  const patchFeed = (fn: (f: NotificationFeed) => NotificationFeed) =>
    qc.setQueryData<NotificationFeed>(NOTES_KEY, (old) => (old ? fn(old) : old))
  const settle = () => qc.invalidateQueries({ queryKey: NOTES_KEY })

  const markAllRead = useCallback(() => {
    const upTo = feed?.latest_id ?? 0
    if (!upTo) return
    patchFeed((f) => ({ ...f, unread: 0, items: f.items.map((i) => ({ ...i, read: true })) }))
    adminApi.readNotifications(upTo).catch(() => {}).finally(settle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed])

  const clearAll = useCallback(() => {
    const upTo = feed?.latest_id ?? 0
    if (!upTo) return
    patchFeed((f) => ({ ...f, unread: 0, items: [] }))
    adminApi.clearNotifications(upTo).catch(() => {}).finally(settle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed])

  const dismiss = useCallback((id: string) => {
    const n = Number(id)
    if (!Number.isFinite(n)) return
    patchFeed((f) => {
      const gone = f.items.find((i) => i.id === n)
      return { ...f, unread: f.unread - (gone && !gone.read ? 1 : 0), items: f.items.filter((i) => i.id !== n) }
    })
    adminApi.dismissNotification(n).catch(() => {}).finally(settle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  // ── Confirmations for the user's own actions ──
  const notifyNewBooking = useCallback((b: Booking) => {
    toast({ type: 'new_booking', title: tr('Booking created'), message: tr('Booking #{0} for {1}', b.id, b.guest_name), read: true })
  }, [toast])
  const notifyStatusChange = useCallback((b: Booking) => {
    const notice = statusNotice(b)
    if (notice) toast({ type: notice[0], title: notice[1], message: notice[2], read: true })
  }, [toast])
  const notifyNewRoom = useCallback((r: Room) => {
    toast({ type: 'new_room', title: tr('Room added'), message: tr('Room {0} ({1})', r.room_number, r.type), read: true })
  }, [toast])

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        toasts,
        unreadCount: feed?.unread ?? 0,
        live,
        markAllRead,
        clearAll,
        dismiss,
        dismissToast,
        showError,
        notifyNewBooking,
        notifyStatusChange,
        notifyNewRoom,
      }}
    >
      {children}
    </NotificationContext.Provider>
  )
}

export const useNotifications = () => useContext(NotificationContext)
