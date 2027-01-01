import { useState, type FormEvent } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { useGuestMessages, useSendGuestMessage } from '../hooks/useAdminApi'
import { getErrorMessage } from '../lib/apiClient'
import { fmtWhen } from '../lib/audit'
import { GUEST_MESSAGE_LABEL, GUEST_MESSAGE_STATUS_LABEL } from '../lib/constants'
import type { BookingMessages, MessageChannel, MessageLanguage, SentMessage } from '../types/guestMessages'
import CustomSelect from './CustomSelect'
import { Button, ErrorState, Skeleton, inputClass } from './ui'
import { tr, trServer } from '../lib/i18n'

const CHANNEL_LABEL: Record<MessageChannel, string> = { email: tr('E-mail'), whatsapp: tr('WhatsApp') }

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl border border-white/[0.08] p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} disabled={o.disabled} onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed ${value === o.value ? 'bg-primary/20 text-white' : 'text-white/50 hover:text-white'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Compose({ bookingId, data, onDone }: { bookingId: number; data: BookingMessages; onDone: () => void }) {
  const canEmail = data.email_ready && !!data.email
  const find = (k: string, l: MessageLanguage) => data.texts.find((t) => t.kind === k && t.language === l)
  const send = useSendGuestMessage(bookingId)
  const [channel, setChannel] = useState<MessageChannel>(canEmail ? 'email' : 'whatsapp')
  const [kind, setKind] = useState(data.texts[0]?.kind ?? 'custom')
  const [language, setLanguage] = useState<MessageLanguage>('en')
  const [subject, setSubject] = useState(find(kind, 'en')?.subject ?? '')
  const [body, setBody] = useState(find(kind, 'en')?.body ?? '')

  function pick(k: string, l: MessageLanguage) {
    setKind(k)
    setLanguage(l)
    const text = find(k, l)
    if (text) { setSubject(text.subject); setBody(text.body) }
    else if (k !== kind) { setSubject(''); setBody('') }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (send.isPending) return
    // Opened before the request: browsers block a tab opened after waiting.
    const tab = channel === 'whatsapp' ? window.open('', '_blank') : null
    if (tab) tab.opener = null
    send.mutate({ channel, kind, subject, body }, {
      onSuccess: ({ link, message }) => {
        if (link && tab) tab.location.href = link
        else if (link) window.location.href = link
        if (message.status !== 'failed') onDone()
      },
      onError: () => tab?.close(),
    })
  }

  const kinds = [...new Set(data.texts.map((t) => t.kind)), 'custom']
  const failed = send.data?.message.status === 'failed' ? trServer(send.data.message.error ?? '') : null
  const dir = language === 'ar' ? 'rtl' : 'ltr'
  return (
    <form aria-label={tr('Write to guest')} className="space-y-3 rounded-xl border border-white/[0.08] p-3.5" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-2">
        <Choice label={tr('Send by')} value={channel} onChange={setChannel} options={[
          { value: 'email', label: CHANNEL_LABEL.email, disabled: !canEmail },
          { value: 'whatsapp', label: CHANNEL_LABEL.whatsapp, disabled: !data.whatsapp },
        ]} />
        <Choice label={tr('Language')} value={language} onChange={(l) => pick(kind, l)}
          options={[{ value: 'en', label: tr('English') }, { value: 'ar', label: 'العربية' }]} />
        <CustomSelect ariaLabel={tr('Message')} size="sm" className="w-44" value={kind} onChange={(k) => pick(k, language)}
          options={kinds.map((k) => ({ value: k, label: GUEST_MESSAGE_LABEL[k] ?? k }))} />
      </div>
      {!data.email_ready
        ? <p className="text-[11px] text-white/40">{tr('E-mail is not set up on this server yet.')}</p>
        : !data.email && <p className="text-[11px] text-white/40">{tr('This guest has no e-mail address.')}</p>}
      {!data.whatsapp && <p className="text-[11px] text-white/40">{tr('This guest has no phone number WhatsApp can use.')}</p>}
      {channel === 'email' && (
        <input className={inputClass} dir={dir} aria-label={tr('Subject')} placeholder={tr('Subject')} required maxLength={200}
          value={subject} onChange={(e) => setSubject(e.target.value)} />
      )}
      <textarea className={inputClass} dir={dir} aria-label={tr('Message text')} rows={9} required maxLength={4000}
        value={body} onChange={(e) => setBody(e.target.value)} />
      {(send.isError || failed) && <ErrorState>{failed ? tr('Not sent. {0}', failed) : getErrorMessage(send.error)}</ErrorState>}
      <div className="flex items-center justify-end gap-2">
        <span className="me-auto text-[11px] text-white/40 break-all" dir="ltr">
          {channel === 'email' ? data.email : data.whatsapp && `+${data.whatsapp}`}
        </span>
        <Button small onClick={onDone}>{tr('Cancel')}</Button>
        <Button small look="primary" type="submit" disabled={send.isPending || (channel === 'email' ? !canEmail : !data.whatsapp)}>
          {send.isPending ? tr('Sending…') : channel === 'email' ? tr('Send e-mail') : tr('Open WhatsApp')}
        </Button>
      </div>
    </form>
  )
}

function Sent({ message: m }: { message: SentMessage }) {
  const bad = m.status === 'failed'
  return (
    <li className="rounded-xl bg-white/[0.03] border border-white/[0.05]">
      <details>
        <summary className="px-3 py-2.5 cursor-pointer text-xs text-white/70">
          <span className="font-medium text-white/80">{GUEST_MESSAGE_LABEL[m.kind] ?? m.kind}</span> · {CHANNEL_LABEL[m.channel]} ·{' '}
          <span className={bad ? 'text-red-300' : 'text-white/60'}>{GUEST_MESSAGE_STATUS_LABEL[m.status]}</span>
          <span className="block text-[11px] text-white/40">{fmtWhen(m.created_at)} · {m.created_by_name ?? tr('Sent automatically')}</span>
          {m.error && <span className="block text-[11px] text-red-300">{trServer(m.error)}</span>}
        </summary>
        <div className="px-3 pb-3 text-xs text-white/60 space-y-1">
          <p className="text-white/40" dir="ltr">{m.channel === 'whatsapp' ? `+${m.recipient}` : m.recipient}</p>
          {m.subject && <p dir="auto" className="font-medium">{m.subject}</p>}
          <p dir="auto" className="whitespace-pre-wrap break-words">{m.body}</p>
        </div>
      </details>
    </li>
  )
}

/** What was written to a booking's guest, and a form to write again. Needs guests.view. */
export default function GuestMessages({ bookingId }: { bookingId: number }) {
  const { can } = useAuth()
  const { data, isLoading, isError, error, refetch } = useGuestMessages(bookingId)
  const [writing, setWriting] = useState(false)

  if (isLoading) return <Skeleton className="h-10" />
  if (isError || !data) return <ErrorState onRetry={() => refetch()}>{getErrorMessage(error, tr('Could not load the messages.'))}</ErrorState>
  return (
    <div className="space-y-2">
      {data.sent.length > 0 && <ul className="space-y-2" aria-label={tr('Messages to the guest')}>{data.sent.map((m) => <Sent key={m.id} message={m} />)}</ul>}
      {data.sent.length === 0 && !writing && <p className="text-xs text-white/40">{tr('Nothing written yet.')}</p>}
      {can('guests.message') && (writing
        ? <Compose bookingId={bookingId} data={data} onDone={() => setWriting(false)} />
        : <Button small onClick={() => setWriting(true)}>{tr('Write to guest')}</Button>)}
    </div>
  )
}
