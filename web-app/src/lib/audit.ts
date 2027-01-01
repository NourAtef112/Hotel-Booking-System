import type { GuestFlag } from '../types/admin'
import type { AuditEntry } from '../types/audit'
import { AVAILABILITY_LABEL, BOOKING_STATUS_LABEL, GUEST_FLAG_LABEL, HK_STATUS_LABEL, GUEST_MESSAGE_LABEL, PAYMENT_METHOD_LABEL, TASK_KIND_LABEL, TASK_STATUS_LABEL, TICKET_PRIORITY_LABEL } from './constants'
import { ROLE_LABEL } from './permissions'

export const ACTION_LABEL: Record<string, string> = {
  'booking.create': 'Created booking',
  'booking.update': 'Edited booking',
  'booking.status': 'Changed booking status',
  'booking.check_in': 'Checked guest in',
  'booking.check_out': 'Checked guest out',
  'booking.no_show': 'Marked no-show',
  'payment.create': 'Recorded payment',
  'payment.refund': 'Recorded refund',
  'folio.charge': 'Added charge',
  'folio.void_charge': 'Removed charge',
  'room.create': 'Added room',
  'room.update': 'Edited room',
  'room.delete': 'Removed room',
  'room.hk_status': 'Changed cleaning status',
  'room.availability': 'Changed room availability',
  'room_block.create': 'Blocked room',
  'room_block.update': 'Changed room block',
  'room_block.delete': 'Removed room block',
  'hk_task.create': 'Added housekeeping task',
  'hk_task.update': 'Updated housekeeping task',
  'housekeeping.daily_run': 'Daily stay-over cleans',
  'ticket.create': 'Reported a repair',
  'ticket.update': 'Changed a repair',
  'guest.update': 'Edited guest profile',
  'guest.merge': 'Merged another profile into this one',
  'night_audit.close': 'Closed the day',
  'night_audit.reopen': 'Opened the day again',
  'guest.message': 'Wrote to the guest',
  'guest.reveal_pii': "Viewed guest's ID number",
  'message.update': 'Updated message',
  'staff.create': 'Added staff account',
  'staff.update': 'Changed staff account',
  'staff.deactivate': 'Deactivated staff account',
  'staff.activate': 'Reactivated staff account',
  'staff.reset_password': 'Reset staff password',
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in',
}

export const ACTION_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All actions' },
  { value: 'booking.', label: 'Bookings' },
  { value: 'booking.check_in', label: 'Check-ins' },
  { value: 'booking.check_out', label: 'Check-outs' },
  { value: 'booking.no_show', label: 'No-shows' },
  { value: 'payment.', label: 'Payments and refunds' },
  { value: 'payment.refund', label: 'Refunds' },
  { value: 'folio.', label: 'Extra charges' },
  { value: 'room.', label: 'Rooms' },
  { value: 'room_block.', label: 'Room blocks' },
  { value: 'hk_task.', label: 'Housekeeping tasks' },
  { value: 'ticket.', label: 'Repairs' },
  { value: 'guest.', label: 'Guest profiles' },
  { value: 'guest.reveal_pii', label: 'ID number views' },
  { value: 'night_audit.', label: 'Night audit' },
  { value: 'message.', label: 'Messages' },
  { value: 'staff.', label: 'Staff accounts' },
  { value: 'auth.', label: 'Sign-ins' },
]

const FIELD_LABEL: Record<string, string> = {
  check_in: 'Check-in',
  check_out: 'Check-out',
  status: 'Status',
  room_id: 'Room',
  guest_id: 'Guest profile',
  guest_name: 'Guest name',
  guest_email: 'Email',
  guest_phone: 'Phone',
  university_id: 'University ID',
  national_id: 'National ID',
  room_number: 'Room number',
  type: 'Type',
  price_per_night: 'Price / night',
  total_price: 'Total (EGP)',
  is_active: 'Active',
  email: 'Email',
  full_name: 'Name',
  role: 'Role',
  source: 'Source',
  hk_status: 'Cleaning',
  availability: 'Availability',
  availability_reason: 'Reason',
  kind: 'Kind',
  start_date: 'From',
  end_date: 'Back on',
  reason: 'Reason',
  description: 'For',
  amount: 'Amount (EGP)',
  method: 'Method',
  reference: 'Reference',
  refund_of: 'Refund of payment #',
  assigned_to: 'Assigned to (staff #)',
  notes: 'Notes',
  phone: 'Phone',
  nationality: 'Nationality',
  flags: 'Flags',
  do_not_rent_reason: 'Do not rent because',
  merged_id: 'Merged profile #',
  due_date: 'Due',
  date: 'Date',
  rooms: 'Rooms (ids)',
  is_read: 'Read',
  channel: 'Sent by',
  message: 'Message',
  revenue: 'Room revenue (EGP)',
  title: 'Problem',
  details: 'Details',
  priority: 'Priority',
  block_id: 'Room block #',
  resolution: 'What was done',
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action
}

export function targetLabel(e: Pick<AuditEntry, 'entity' | 'entity_id'>): string {
  const name = { booking: 'Booking', room: 'Room', guest: 'Guest', user: 'Account', hk_task: 'Task', housekeeping: 'Housekeeping', room_block: 'Room block', ticket: 'Repair', night_audit: 'Night audit', message: 'Message' }[e.entity] ?? e.entity
  return e.entity_id != null ? `${name} #${e.entity_id}` : name
}

function show(v: unknown, key?: string): string {
  if (v === null || v === undefined || v === '') return '—'
  if (key === 'role' && typeof v === 'string' && v in ROLE_LABEL) return ROLE_LABEL[v as keyof typeof ROLE_LABEL]
  if (typeof v === 'string') {
    const labels: Record<string, Record<string, string>> = {
      status: { ...TASK_STATUS_LABEL, ...BOOKING_STATUS_LABEL },
      hk_status: HK_STATUS_LABEL,
      availability: AVAILABILITY_LABEL,
      method: PAYMENT_METHOD_LABEL,
      channel: { email: 'E-mail', whatsapp: 'WhatsApp' },
      message: GUEST_MESSAGE_LABEL,
      priority: TICKET_PRIORITY_LABEL,
      kind: { ...TASK_KIND_LABEL, ...AVAILABILITY_LABEL },
    }
    const label = key ? labels[key]?.[v] : undefined
    if (label) return label
  }
  if (Array.isArray(v)) return v.map((x) => (key === 'flags' && GUEST_FLAG_LABEL[x as GuestFlag]) || x).join(', ') || '—'
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  return String(v)
}

/** One line per changed field: label, old value, new value. */
export function changes(e: Pick<AuditEntry, 'before' | 'after'>): { field: string; from: string | null; to: string }[] {
  const keys = Array.from(new Set([...Object.keys(e.before ?? {}), ...Object.keys(e.after ?? {})]))
  return keys.map((k) => ({
    field: FIELD_LABEL[k] ?? k,
    from: e.before ? show(e.before[k], k) : null,
    to: show(e.after?.[k], k),
  }))
}

export function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}
