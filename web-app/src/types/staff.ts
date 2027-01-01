/** Mirrors backend/app/core/permissions.py. */
export type Perm =
  | 'bookings.view'
  | 'bookings.create'
  | 'bookings.edit'
  | 'bookings.status'
  | 'rooms.view'
  | 'rooms.manage'
  | 'rooms.availability'
  | 'housekeeping.update'
  | 'guests.view'
  | 'guests.view_pii'
  | 'guests.edit'
  | 'guests.manage'
  | 'guests.message'
  | 'messages.view'
  | 'messages.manage'
  | 'staff.manage'
  | 'audit.view'
  | 'reports.view'
  | 'payments.view'
  | 'payments.take'
  | 'payments.refund'
  | 'maintenance.view'
  | 'maintenance.report'
  | 'maintenance.manage'
  | 'night_audit.view'
  | 'night_audit.run'
  | 'night_audit.reopen'

export type StaffRole = 'admin' | 'manager' | 'front_desk' | 'housekeeping' | 'maintenance' | 'viewer'

/** GET /api/v1/auth/me */
export interface Me {
  id: number
  full_name: string
  email: string
  role: StaffRole | 'guest'
  permissions: Perm[]
}

export interface StaffMember {
  id: number
  email: string
  full_name: string
  role: StaffRole
  is_active: boolean
  created_at: string
}

export interface StaffCreate {
  email: string
  full_name: string
  role: StaffRole
  password?: string
}

export interface StaffUpdate {
  full_name?: string
  role?: StaffRole
}

export interface StaffCreated {
  member: StaffMember
  temporary_password: string | null
}

export interface RoleInfo {
  role: StaffRole
  permissions: Perm[]
}
