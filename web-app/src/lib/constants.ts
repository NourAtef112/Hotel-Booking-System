/**
 * Single source of truth for booking statuses and room types in the dashboard.
 *
 * These mirror the backend exactly:
 *   - statuses     → booking_status enum + BookingStatus Literal (backend/app/schemas/admin.py)
 *   - transitions  → _ALLOWED_TRANSITIONS (backend/app/services/booking_service.py)
 *   - front desk   → checked_in / checked_out / no_show only through the front desk
 *                    actions (backend/app/api/admin_front_desk.py)
 *   - room types   → room_type enum + RoomType Literal (backend/app/schemas/admin.py)
 * The server enforces all of them; the UI uses them only to offer valid actions.
 *
 * Every map is a Record over the union type, so adding a status or room type
 * without updating this file is a compile error.
 */
import type { TicketPriority } from '../types/maintenance'
import type { PaymentMethod } from '../types/folio'
import type { BookingStatus, FrontDeskAction, GuestFlag, HKStatus, RoomAvailability, RoomType } from '../types/admin'
import type { Perm } from '../types/staff'
import type { TaskKind, TaskStatus } from '../types/housekeeping'
import { tr } from './i18n'

// ── Booking statuses ──────────────────────────────────────────────────────────

export const BOOKING_STATUSES: readonly BookingStatus[] = [
  'pending', 'confirmed', 'checked_in', 'checked_out', 'no_show', 'rejected', 'cancelled', 'completed',
]

/** Set only by the front desk actions (check in / check out / no-show), never by a plain status change. */
export const FRONT_DESK_STATUSES: readonly BookingStatus[] = ['checked_in', 'checked_out', 'no_show']

/** Statuses that hold the room (mirrors ACTIVE_STATUSES and the no-overlap constraint). */
export const ACTIVE_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'checked_in']

export const isActive = (s: BookingStatus): boolean => ACTIVE_STATUSES.includes(s)

export const BOOKING_STATUS_LABEL: Record<BookingStatus, string> = {
  pending: tr('Pending'),
  confirmed: tr('Confirmed'),
  checked_in: tr('Checked in'),
  checked_out: tr('Checked out'),
  no_show: tr('No-show'),
  rejected: tr('Rejected'),
  cancelled: tr('Cancelled'),
  completed: tr('Completed'),
}

/** Badge classes (background + text + border) for a status pill. */
export const BOOKING_STATUS_BADGE: Record<BookingStatus, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  confirmed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  checked_in: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  checked_out: 'bg-white/5 text-white/50 border-white/10',
  no_show: 'bg-orange-500/10 text-orange-300 border-orange-500/20',
  rejected: 'bg-rose-500/10 text-rose-300 border-rose-500/20',
  cancelled: 'bg-red-500/10 text-red-400 border-red-500/20',
  completed: 'bg-white/5 text-white/40 border-white/10',
}

/** Statuses a booking may move to next. Terminal statuses have none. */
export const BOOKING_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ['confirmed', 'rejected', 'cancelled'],
  confirmed: ['checked_in', 'no_show', 'completed', 'cancelled'],
  checked_in: ['checked_out'],
  checked_out: [],
  no_show: [],
  rejected: ['cancelled'],
  cancelled: [],
  completed: [],
}

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return BOOKING_TRANSITIONS[from].includes(to)
}

/** Button label + classes for the action that moves a booking *into* a status. */
export const BOOKING_STATUS_ACTION: Record<BookingStatus, { label: string; cls: string }> = {
  pending: { label: tr('Mark Pending'), cls: 'text-amber-400 bg-amber-500/10 border-amber-500/25 hover:bg-amber-500/20' },
  confirmed: { label: tr('Confirm'), cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25 hover:bg-emerald-500/20' },
  checked_in: { label: tr('Check in'), cls: 'text-sky-300 bg-sky-500/10 border-sky-500/25 hover:bg-sky-500/20' },
  checked_out: { label: tr('Check out'), cls: 'text-white/70 bg-white/[0.05] border-white/[0.12] hover:bg-white/[0.09]' },
  no_show: { label: tr('Mark no-show'), cls: 'text-orange-300 bg-orange-500/10 border-orange-500/25 hover:bg-orange-500/20' },
  rejected: { label: tr('Reject'), cls: 'text-rose-300 bg-rose-500/10 border-rose-500/25 hover:bg-rose-500/20' },
  cancelled: { label: tr('Cancel Booking'), cls: 'text-red-400 bg-red-500/10 border-red-500/25 hover:bg-red-500/20' },
  completed: { label: tr('Mark Completed'), cls: 'text-white/60 bg-white/[0.05] border-white/[0.10] hover:bg-white/[0.09]' },
}

/** Options for a status filter dropdown ('' = all). */
export const BOOKING_STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: tr('All Statuses') },
  ...BOOKING_STATUSES.map((s) => ({ value: s, label: BOOKING_STATUS_LABEL[s] })),
]

// ── Room types ────────────────────────────────────────────────────────────────

export const ROOM_TYPES: readonly RoomType[] = ['single', 'double', 'suite', 'vip_suite']

export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  single: tr('Single'),
  double: tr('Double'),
  suite: tr('Suite'),
  vip_suite: tr('VIP Suite'),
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

/** The same colour for text: darkened in light mode so it stays readable. */
export function roomTypeText(type: string): string {
  return `color-mix(in srgb, ${roomTypeColor(type)}, rgb(var(--ink)) var(--ink-mix))`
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

const FRONT_DESK_ACTION: Partial<Record<BookingStatus, FrontDeskAction>> = {
  checked_in: 'check-in',
  checked_out: 'check-out',
  no_show: 'no-show',
}

/** The front desk actions offered for a booking in its current status. */
export function frontDeskActions(status: BookingStatus): { action: FrontDeskAction; label: string; cls: string }[] {
  return BOOKING_TRANSITIONS[status]
    .filter((to) => FRONT_DESK_STATUSES.includes(to))
    .map((to) => ({ action: FRONT_DESK_ACTION[to]!, ...BOOKING_STATUS_ACTION[to] }))
}

/** The plain status changes offered for a booking (front desk actions are offered separately). */
export function bookingActions(status: BookingStatus): { status: BookingStatus; label: string; cls: string }[] {
  return BOOKING_TRANSITIONS[status]
    .filter((to) => !FRONT_DESK_STATUSES.includes(to))
    .map((to) => ({ status: to, ...BOOKING_STATUS_ACTION[to] }))
}

// ── Papers ────────────────────────────────────────────────────────────────────

export type PrintKind = 'registration' | 'confirmation' | 'receipt'

export const PRINT_LABEL: Record<PrintKind, string> = {
  registration: tr('Registration card'),
  confirmation: tr('Booking confirmation'),
  receipt: tr('Receipt'),
}

/** The papers that make sense for a booking and that this person may see. */
export function printables(status: BookingStatus, can: (p: Perm) => boolean): PrintKind[] {
  if (!can('guests.view')) return []
  const kinds: PrintKind[] = []
  if (status === 'confirmed' || status === 'checked_in') kinds.push('registration')
  if (isActive(status)) kinds.push('confirmation')
  if (status !== 'pending' && can('payments.view')) kinds.push('receipt')
  return kinds
}

// ── Guest flags ───────────────────────────────────────────────────────────────

export const GUEST_FLAGS: readonly GuestFlag[] = ['vip', 'faculty', 'do_not_rent']

export const GUEST_FLAG_LABEL: Record<GuestFlag, string> = {
  vip: 'VIP',
  faculty: tr('Faculty'),
  do_not_rent: tr('Do not rent'),
}

export const GUEST_FLAG_BADGE: Record<GuestFlag, string> = {
  vip: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  faculty: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
  do_not_rent: 'bg-red-500/10 text-red-300 border-red-500/25',
}

/** The Guests page, searched for this guest with their profile open. */
export function guestLink(id: number, ...contact: (string | null | undefined)[]): string {
  return `/admin/guests?q=${encodeURIComponent(contact.find(Boolean) ?? '')}&open=${id}`
}

// ── Housekeeping ──────────────────────────────────────────────────────────────
// Mirrors backend/app/services/housekeeping_service.py.

export const HK_STATUSES: readonly HKStatus[] = ['dirty', 'pickup', 'clean', 'inspected']

/** Clean or inspected: a guest can check in without the desk confirming. */
export const isReady = (s: HKStatus | undefined): boolean => s === undefined || s === 'clean' || s === 'inspected'

export const HK_STATUS_LABEL: Record<HKStatus, string> = {
  dirty: tr('Dirty'),
  pickup: tr('Pickup'),
  clean: tr('Clean'),
  inspected: tr('Inspected'),
}

export const HK_STATUS_BADGE: Record<HKStatus, string> = {
  dirty: 'bg-red-500/10 text-red-300 border-red-500/25',
  pickup: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  clean: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  inspected: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
}

/** The button that moves a room into a cleaning status. */
export const HK_STATUS_ACTION: Record<HKStatus, string> = {
  dirty: tr('Mark dirty'),
  pickup: tr('Needs pickup'),
  clean: tr('Mark clean'),
  inspected: tr('Inspected'),
}

export const AVAILABILITY_LABEL: Record<RoomAvailability, string> = {
  in_service: tr('In service'),
  out_of_order: tr('Out of order'),
  out_of_service: tr('Out of service'),
}

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: tr('Cash'),
  bank_transfer: tr('Bank transfer'),
  paymob: tr('Paymob (card)'),
}

export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = { low: tr('Low'), normal: tr('Normal'), high: tr('High'), urgent: tr('Urgent') }

export const GUEST_MESSAGE_LABEL: Record<string, string> = {
  received: tr('Request received'),
  confirmed: tr('Booking confirmed'),
  reminder: tr('Reminder before arrival'),
  thanks: tr('Thank you'),
  rejected: tr('Request declined'),
  cancelled: tr('Booking cancelled'),
  custom: tr('Own text'),
}

export const GUEST_MESSAGE_STATUS_LABEL = { queued: tr('Sending…'), sent: tr('Sent'), failed: tr('Not sent'), opened: tr('Opened in WhatsApp') }

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  departure: tr('Departure clean'),
  stayover: tr('Stay-over clean'),
  pickup: tr('Pickup'),
  inspection: tr('Inspection'),
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  open: tr('To do'),
  in_progress: tr('In progress'),
  done: tr('Done'),
  cancelled: tr('Cancelled'),
}
