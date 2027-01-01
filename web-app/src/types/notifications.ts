export type NotificationType =
  | 'new_booking'
  | 'booking_confirmed'
  | 'booking_completed'
  | 'booking_cancelled'
  | 'new_room'
  | 'needs_cleaning'
  | 'room_out'
  | 'task'
  | 'error'

export interface AppNotification {
  id: string
  type: NotificationType
  title: string
  message: string
  timestamp: Date
  read: boolean
  /** Feed entries only: the audit_log id, and where clicking it goes. */
  serverId?: number
  link?: string | null
}

/** GET /api/admin/notifications */
export interface NotificationFeed {
  items: { id: number; kind: string; title: string; body: string; link: string | null; at: string; read: boolean }[]
  unread: number
  latest_id: number
}
