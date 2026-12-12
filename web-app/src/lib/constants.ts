/**
 * Single source of truth for booking statuses and room types in the dashboard.
 *
 * These mirror the backend exactly:
 *   - statuses     → booking_status enum + BookingStatus Literal (backend/app/schemas/admin.py)
 *   - transitions  → _ALLOWED_TRANSITIONS (backend/app/services/booking_service.py)
 *   - room types   → room_type enum + RoomType Literal (backend/app/schemas/admin.py)
 * The server enforces all of them; the UI uses them only to offer valid actions.
 *
 * Every map is a Record over the union type, so adding a status or room type
 * without updating this file is a compile error.
 */
import type { BookingStatus, RoomType } from '../types/admin'

// ── Booking statuses ──────────────────────────────────────────────────────────

export const BOOKING_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'rejected', 'cancelled', 'completed']

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  completed: 'Completed',
}

/** Badge classes (background + text + border) for a status pill. */
export const BOOKING_STATUS_BADGE: Record<BookingStatus, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  confirmed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  rejected: 'bg-rose-500/10 text-rose-300 border-rose-500/20',
  cancelled: 'bg-red-500/10 text-red-400 border-red-500/20',
  completed: 'bg-white/5 text-white/40 border-white/10',
}

/** Statuses a booking may move to next. Terminal statuses have none. */
export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ['confirmed', 'rejected', 'cancelled'],
  confirmed: ['completed', 'cancelled'],
  rejected: ['cancelled'],
  cancelled: [],
  completed: [],
}

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return BOOKING_TRANSITIONS[from].includes(to)
}

/** Button label + classes for the action that moves a booking *into* a status. */
export const BOOKING_STATUS_ACTION: Record<BookingStatus, { label: string; cls: string }> = {
  pending: { label: 'Mark Pending', cls: 'text-amber-400 bg-amber-500/10 border-amber-500/25 hover:bg-amber-500/20' },
  confirmed: { label: 'Confirm', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25 hover:bg-emerald-500/20' },
  rejected: { label: 'Reject', cls: 'text-rose-300 bg-rose-500/10 border-rose-500/25 hover:bg-rose-500/20' },
  cancelled: { label: 'Cancel Booking', cls: 'text-red-400 bg-red-500/10 border-red-500/25 hover:bg-red-500/20' },
  completed: { label: 'Mark Completed', cls: 'text-white/60 bg-white/[0.05] border-white/[0.10] hover:bg-white/[0.09]' },
}

/** Options for a status filter dropdown ('' = all). */
export const BOOKING_STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'All Statuses' },
  ...BOOKING_STATUSES.map((s) => ({ value: s, label: BOOKING_STATUS_LABEL[s] })),
]

// ── Room types ────────────────────────────────────────────────────────────────

export const ROOM_TYPES: readonly RoomType[] = ['single', 'double', 'suite', 'vip_suite']

export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  single: 'Single',
  double: 'Double',
  suite: 'Suite',
  vip_suite: 'VIP Suite',
}

/** Accent colour per room type (dots, chart bars, tints). */
export const ROOM_TYPE_COLOR: Record<RoomType, string> = {
  single: '#60a5fa',
  double: '#a78bfa',
  suite: '#fbbf24',
  vip_suite: '#34d399',
}

/** Colour for a room type that may come from older data; falls back to brand red. */
export function roomTypeColor(type: string): string {
  return ROOM_TYPE_COLOR[type as RoomType] ?? '#B30000'
}

export function roomTypeLabel(type: string): string {
  return ROOM_TYPE_LABEL[type as RoomType] ?? type
}

export const ROOM_TYPE_OPTIONS: { value: RoomType; label: string }[] = ROOM_TYPES.map((t) => ({
  value: t,
  label: ROOM_TYPE_LABEL[t],
}))

/** Label + badge classes per status, for pages that render status pills. */
export const BOOKING_STATUS_CONFIG = Object.fromEntries(
  BOOKING_STATUSES.map((s) => [s, { label: BOOKING_STATUS_LABEL[s], className: BOOKING_STATUS_BADGE[s] }]),
) as Record<BookingStatus, { label: string; className: string }>

/** The actions offered for a booking in its current status. */
export function bookingActions(status: BookingStatus): { status: BookingStatus; label: string; cls: string }[] {
  return BOOKING_TRANSITIONS[status].map((to) => ({ status: to, ...BOOKING_STATUS_ACTION[to] }))
}
