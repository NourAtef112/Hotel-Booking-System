import type { GuestFlag } from '../types/admin'
import type { AuditEntry } from '../types/audit'
import { AVAILABILITY_LABEL, BOOKING_STATUS_LABEL, GUEST_FLAG_LABEL, HK_STATUS_LABEL, GUEST_MESSAGE_LABEL, PAYMENT_METHOD_LABEL, TASK_KIND_LABEL, TASK_STATUS_LABEL, TICKET_PRIORITY_LABEL } from './constants'
import { ROLE_LABEL } from './permissions'
import { locale, tr } from './i18n'

export const ACTION_LABEL: Record<string, string> = {
  'booking.create': tr('Created booking'),
  'booking.update': tr('Edited booking'),
  'booking.status': tr('Changed booking status'),
  'booking.check_in': tr('Checked guest in'),
  'booking.check_out': tr('Checked guest out'),
  'booking.no_show': tr('Marked no-show'),
  'payment.create': tr('Recorded payment'),
  'payment.refund': tr('Recorded refund'),
  'folio.charge': tr('Added charge'),
  'folio.void_charge': tr('Removed charge'),
  'room.create': tr('Added room'),
  'room.update': tr('Edited room'),
  'room.delete': tr('Removed room'),
  'room.hk_status': tr('Changed cleaning status'),
  'room.availability': tr('Changed room availability'),
  'room_block.create': tr('Blocked room'),
  'room_block.update': tr('Changed room block'),
  'room_block.delete': tr('Removed room block'),
  'hk_task.create': tr('Added housekeeping task'),
  'hk_task.update': tr('Updated housekeeping task'),
  'housekeeping.daily_run': tr('Daily stay-over cleans'),
  'ticket.create': tr('Reported a repair'),
  'ticket.update': tr('Changed a repair'),
  'guest.update': tr('Edited guest profile'),
  'guest.merge': tr('Merged another profile into this one'),
  'night_audit.close': tr('Closed the day'),
  'night_audit.reopen': tr('Opened the day again'),
  'guest.message': tr('Wrote to the guest'),
  'guest.reveal_pii': tr('Viewed guest\'s ID number'),
  'message.update': tr('Updated message'),
  'staff.create': tr('Added staff account'),
  'staff.update': tr('Changed staff account'),
  'staff.deactivate': tr('Deactivated staff account'),
  'staff.activate': tr('Reactivated staff account'),
  'staff.reset_password': tr('Reset staff password'),
  'auth.change_password': tr('Changed own password'),
  'auth.login': tr('Signed in'),
  'auth.login_failed': tr('Failed sign-in'),
}

export const ACTION_FILTERS: { value: string; label: string }[] = [
  { value: '', label: tr('All actions') },
  { value: 'booking.', label: tr('Bookings') },
  { value: 'booking.check_in', label: tr('Check-ins') },
  { value: 'booking.check_out', label: tr('Check-outs') },
  { value: 'booking.no_show', label: tr('No-shows') },
  { value: 'payment.', label: tr('Payments and refunds') },
  { value: 'payment.refund', label: tr('Refunds') },
  { value: 'folio.', label: tr('Extra charges') },
  { value: 'room.', label: tr('Rooms') },
  { value: 'room_block.', label: tr('Room blocks') },
  { value: 'hk_task.', label: tr('Housekeeping tasks') },
  { value: 'ticket.', label: tr('Repairs') },
  { value: 'guest.', label: tr('Guest profiles') },
  { value: 'guest.reveal_pii', label: tr('ID number views') },
  { value: 'night_audit.', label: tr('Night audit') },
  { value: 'message.', label: tr('Messages') },
  { value: 'staff.', label: tr('Staff accounts') },
  { value: 'auth.', label: tr('Sign-ins') },
]

const FIELD_LABEL: Record<string, string> = {
  check_in: tr('Check-in'),
  check_out: tr('Check-out'),
  status: tr('Status'),
  room_id: tr('Room'),
  guest_id: tr('Guest profile'),
  guest_name: tr('Guest name'),
  guest_email: tr('Email'),
  guest_phone: tr('Phone'),
  university_id: tr('University ID'),
  national_id: tr('National ID'),
  room_number: tr('Room number'),
  type: tr('Type'),
  price_per_night: tr('Price / night'),
  total_price: tr('Total (EGP)'),
  is_active: tr('Active'),
  email: tr('Email'),
  full_name: tr('Name'),
  role: tr('Role'),
  source: tr('Source'),
  hk_status: tr('Cleaning'),
  availability: tr('Availability'),
  availability_reason: tr('Reason'),
  kind: tr('Kind'),
  start_date: tr('From'),
  end_date: tr('Back on'),
  reason: tr('Reason'),
  description: tr('For'),
  amount: tr('Amount (EGP)'),
  method: tr('Method'),
  reference: tr('Reference'),
  refund_of: tr('Refund of payment #'),
  assigned_to: tr('Assigned to (staff #)'),
  notes: tr('Notes'),
  phone: tr('Phone'),
  nationality: tr('Nationality'),
  flags: tr('Flags'),
  do_not_rent_reason: tr('Do not rent because'),
  merged_id: tr('Merged profile #'),
  due_date: tr('Due'),
  date: tr('Date'),
  rooms: tr('Rooms (ids)'),
  is_read: tr('Read'),
  channel: tr('Sent by'),
  message: tr('Message'),
  revenue: tr('Room revenue (EGP)'),
  title: tr('Problem'),
  details: tr('Details'),
  priority: tr('Priority'),
  block_id: tr('Room block #'),
  resolution: tr('What was done'),
}

export function actionLabel(action: string): string {
  return ACTION_LABEL[action] ?? action
}

export function targetLabel(e: Pick<AuditEntry, 'entity' | 'entity_id'>): string {
  const name = { booking: tr('Booking'), room: tr('Room'), guest: tr('Guest'), user: tr('Account'), hk_task: tr('Task'), housekeeping: tr('Housekeeping'), room_block: tr('Room block'), ticket: tr('Repair'), night_audit: tr('Night audit'), message: tr('Message') }[e.entity] ?? e.entity
  return e.entity_id != null ? tr('{0} #{1}', name, e.entity_id) : name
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
      channel: { email: tr('E-mail'), whatsapp: tr('WhatsApp') },
      message: GUEST_MESSAGE_LABEL,
      priority: TICKET_PRIORITY_LABEL,
      kind: { ...TASK_KIND_LABEL, ...AVAILABILITY_LABEL },
    }
    const label = key ? labels[key]?.[v] : undefined
    if (label) return label
  }
  if (Array.isArray(v)) return v.map((x) => (key === 'flags' && GUEST_FLAG_LABEL[x as GuestFlag]) || x).join(', ') || '—'
  if (typeof v === 'boolean') return v ? tr('yes') : tr('no')
  return tr('{0}', String(v))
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
  return new Date(iso).toLocaleString(locale('en-GB'), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' })
}
