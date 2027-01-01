import type { Me, Perm, StaffRole } from '../types/staff'
import { tr } from './i18n'

export const STAFF_ROLES: StaffRole[] = ['manager', 'front_desk', 'housekeeping', 'maintenance', 'viewer', 'admin']

export const ROLE_LABEL: Record<StaffRole | 'guest', string> = {
  admin: tr('Admin'),
  manager: tr('Manager'),
  front_desk: tr('Front Desk'),
  housekeeping: tr('Housekeeping'),
  maintenance: tr('Maintenance'),
  viewer: tr('Viewer'),
  guest: tr('Guest'),
}

export const ROLE_DESCRIPTION: Record<StaffRole, string> = {
  admin: tr('Everything, including admin accounts.'),
  manager: tr('Everything except admin accounts.'),
  front_desk: tr('Bookings (create, edit, status), payments and charges, rooms, guest profiles, writing to guests and contact messages. Reports repairs and closes the day. No refunds, ID numbers, do-not-rent or merging guests.'),
  housekeeping: tr('Room cleaning status and housekeeping tasks; reports repairs; read-only bookings. Lands on Housekeeping.'),
  maintenance: tr('Repair tickets; takes rooms out of order and back; read-only bookings. Lands on Maintenance.'),
  viewer: tr('Read-only bookings, payments, rooms, repairs, guests, messages, reports and the audit log.'),
}

export function hasPerm(me: Pick<Me, 'permissions'> | null | undefined, perm: Perm): boolean {
  return !!me?.permissions.includes(perm)
}

export function isStaff(me: Pick<Me, 'permissions'> | null | undefined): boolean {
  return !!me && me.permissions.length > 0
}

/** Where a role starts after sign-in. */
export function landingPath(me: Pick<Me, 'role'> | null | undefined): string {
  if (me?.role === 'housekeeping') return '/admin/housekeeping'
  if (me?.role === 'maintenance') return '/admin/maintenance'
  if (me?.role === 'front_desk') return '/admin/front-desk'
  return '/admin/overview'
}
