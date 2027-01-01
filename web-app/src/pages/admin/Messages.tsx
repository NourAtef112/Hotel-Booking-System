import { useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { useAdminMessages, useSetMessageRead } from '../../hooks/useAdminApi'
import { hasPerm } from '../../lib/permissions'
import type { ContactMessage } from '../../types/admin'
import { locale, ltr, tr } from '../../lib/i18n'

// Messages sent from the guest site's contact form

function when(iso: string) {
  return new Date(iso).toLocaleString(locale('en-GB'), {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function MessageCard({ message }: { message: ContactMessage }) {
  const { me } = useAuth()
  const canManage = hasPerm(me, 'messages.manage')
  const setRead = useSetMessageRead()
  const [open, setOpen] = useState(!message.is_read)

  function toggle() {
    setOpen((o) => !o)
    if (canManage && !message.is_read) setRead.mutate({ id: message.id, isRead: true })
  }

  return (
    <div
      className="glass rounded-2xl overflow-hidden"
      style={{ border: message.is_read ? '1px solid rgb(var(--ink) / 0.06)' : '1px solid rgba(207,33,49,0.45)' }}
    >
      <button type="button" onClick={toggle} className="w-full flex items-center gap-4 px-5 py-4 text-start hover:bg-white/[0.04] transition-colors">
        {!message.is_read && <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" aria-label={tr('Unread')} />}
        <div className="flex-1 min-w-0">
          <p className={`text-sm truncate ${message.is_read ? 'text-white/70' : 'text-white font-semibold'}`}>{message.name}</p>
          <p className="text-[11px] text-white/35 truncate">{message.message}</p>
        </div>
        <span className="text-[11px] text-white/30 shrink-0">{when(message.created_at)}</span>
      </button>
      {open && (
        <div className="px-5 pb-5 space-y-3 border-t border-white/[0.06] pt-4">
          <p className="text-sm text-white/80 whitespace-pre-wrap">{message.message}</p>
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <a className="text-red-400 hover:underline" href={`mailto:${message.email}`}>{message.email}</a>
            {message.phone && <a className="text-white/60 hover:underline" href={`tel:${message.phone.replace(/\s+/g, '')}`}>{ltr(message.phone)}</a>}
            {canManage && (
              <button
                type="button"
                className="ms-auto text-white/40 hover:text-white/70"
                onClick={() => setRead.mutate({ id: message.id, isRead: !message.is_read })}
              >
                {tr('Mark as {0}', message.is_read ? tr('unread') : tr('read'))}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default function Messages() {
  const { data: messages = [], isLoading, isError } = useAdminMessages()
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const unread = messages.filter((m) => !m.is_read).length
  const shown = useMemo(() => (filter === 'unread' ? messages.filter((m) => !m.is_read) : messages), [messages, filter])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Guest site')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Messages')}</h1>
        </div>
        <div className="flex items-center gap-2">
          {(['all', 'unread'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${filter === key ? 'bg-white/[0.08] text-white' : 'text-white/40 hover:text-white/70'}`}
            >
              {key === 'all' ? tr('All ({0})', messages.length) : tr('Unread ({0})', unread)}
            </button>
          ))}
        </div>
      </div>

      {isLoading && <p className="text-sm text-white/40">{tr('Loading messages...')}</p>}
      {isError && <p className="text-sm text-red-400">{tr('Could not load messages. Please refresh the page.')}</p>}
      {!isLoading && !isError && shown.length === 0 && (
        <p className="text-sm text-white/40">
          {filter === 'unread' ? tr('No unread messages.') : tr('No messages yet. Messages sent from the contact page appear here.')}
        </p>
      )}

      <div className="space-y-3">
        {shown.map((m) => (
          <MessageCard key={m.id} message={m} />
        ))}
      </div>
    </div>
  )
}
