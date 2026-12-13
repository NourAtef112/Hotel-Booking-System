export type AuditEntity = 'booking' | 'room' | 'guest' | 'user'

export interface AuditEntry {
  id: number
  at: string
  user_id: number | null
  user_name: string | null
  user_email: string | null
  action: string
  entity: AuditEntity | string
  entity_id: number | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  ip: string | null
}

export interface AuditPage {
  items: AuditEntry[]
  total: number
  page: number
  page_size: number
}

export interface AuditQuery {
  entity?: string
  entity_id?: number
  user_id?: number
  action?: string
  date_from?: string
  date_to?: string
  page?: number
  page_size?: number
}
