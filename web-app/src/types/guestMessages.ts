export type MessageLanguage = 'en' | 'ar'
export type MessageChannel = 'email' | 'whatsapp'

export interface SentMessage {
  id: number
  channel: MessageChannel
  kind: string
  recipient: string
  subject: string | null
  body: string
  /** WhatsApp messages are only ever "opened": nobody tells us whether they were sent. */
  status: 'queued' | 'sent' | 'failed' | 'opened'
  error: string | null
  /** null: sent automatically. */
  created_by_name: string | null
  created_at: string
}

/** GET /api/admin/bookings/{id}/messages */
export interface BookingMessages {
  email_ready: boolean
  email: string | null
  whatsapp: string | null
  texts: { kind: string; language: MessageLanguage; subject: string; body: string }[]
  sent: SentMessage[]
}

export interface MessageCreate {
  channel: MessageChannel
  kind: string
  subject: string
  body: string
}
