import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useCan } from '../contexts/AuthContext'
import { useGuestChange, useGuestDetail, useGuestDuplicates, useGuestsPage } from '../hooks/useAdminApi'
import { useDebounced } from '../hooks/useDebounced'
import { adminApi, getErrorCode, getErrorMessage } from '../lib/apiClient'
import { calcNights } from '../lib/format'
import { BOOKING_STATUS_CONFIG as STATUS_CONFIG, GUEST_FLAGS, GUEST_FLAG_BADGE, GUEST_FLAG_LABEL, roomTypeLabel } from '../lib/constants'
import type { GuestDetail, GuestDuplicate, GuestFlag, GuestPII, GuestSummary, GuestUpdate, Room } from '../types/admin'
import HistoryList from './HistoryList'
import PhoneInput from './PhoneInput'
import { locale, ltr, tr } from '../lib/i18n'

const FIELD = 'w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 transition-all'
const BTN = 'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed'
const QUIET = `${BTN} text-white/70 bg-white/[0.04] border-white/[0.10] hover:bg-white/[0.08]`
const MAIN = `${BTN} text-white bg-primary border-primary hover:bg-primary-dark`
const CAPTION = 'text-[10px] uppercase tracking-widest text-white/30 font-medium'
const PANEL = 'p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08]'

const nightsText = (n: number) => tr('{0} night{1}', n, n === 1 ? '' : 's')
const staysText = (n: number) => tr('{0} stay{1}', n, n === 1 ? '' : 's')

function Box({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
      <div className="flex items-center justify-between gap-2 mb-1"><p className={CAPTION}>{label}</p>{action}</div>
      {children}
    </div>
  )
}

function Failed({ error }: { error: unknown }) {
  return error ? <p role="alert" className="text-xs text-red-400">{getErrorMessage(error)}</p> : null
}

// ─── Identity (masked ID + reveal) ────────────────────────────────────────────

function Identity({ guest }: { guest: GuestSummary }) {
  const [pii, setPii] = useState<GuestPII | null>(null)
  const [revealing, setRevealing] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const canReveal = useCan('guests.view_pii')
  useEffect(() => setPii(null), [guest.national_id_masked]) // the number was changed

  async function reveal() {
    setRevealing(true)
    setError(null)
    try {
      setPii((await adminApi.revealGuestPII(guest.id)).data)
    } catch (err) {
      setError(err)
    } finally {
      setRevealing(false)
    }
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Box label={tr('University ID')}><p className="text-xs text-white/70 font-mono">{guest.university_id || '—'}</p></Box>
      <Box label={tr('National ID')} action={canReveal && guest.national_id_masked && (
        pii ? (
          <button type="button" onClick={() => setPii(null)} className="text-[10px] text-white/40 hover:text-white/70 transition-colors">{tr('Hide')}</button>
        ) : (
          <button type="button" onClick={reveal} disabled={revealing}
            className="text-[10px] text-primary/80 hover:text-primary disabled:opacity-50 transition-colors">
            {revealing ? tr('Revealing…') : tr('Reveal')}
          </button>
        )
      )}>
        <p className="text-xs text-white/70 font-mono" data-testid="national-id">{pii ? (pii.national_id || '—') : (guest.national_id_masked || '—')}</p>
        {pii && <p className="text-[10px] text-amber-400/70 mt-1">{tr('Viewing is recorded.')}</p>}
        <Failed error={error} />
      </Box>
      <Box label={tr('Nationality')}><p className="text-xs text-white/70">{guest.nationality || '—'}</p></Box>
    </div>
  )
}

// ─── Flags ────────────────────────────────────────────────────────────────────

function Flags({ guest }: { guest: GuestDetail }) {
  const change = useGuestChange(guest.id)
  const canEdit = useCan('guests.edit'), canManage = useCan('guests.manage')
  const [banForm, setBanForm] = useState(false)
  const [reason, setReason] = useState('')
  const has = (f: GuestFlag) => guest.flags.includes(f)
  const banned = has('do_not_rent')
  const allowed = (f: GuestFlag) => (f === 'do_not_rent' ? canManage : canEdit)
  // Nobody needs a row of buttons they can't press: the badges on the card already say it.
  const shown = GUEST_FLAGS.filter(allowed)

  const set = (f: GuestFlag, on: boolean, why?: string) => change.mutate(
    { do: 'update', data: { flags: GUEST_FLAGS.filter((x) => (x === f ? on : has(x))), ...(why && { do_not_rent_reason: why }) } },
    { onSuccess: () => { setBanForm(false); setReason('') } },
  )
  const click = (f: GuestFlag) => {
    change.reset()
    if (f === 'do_not_rent') { setReason(guest.do_not_rent_reason ?? ''); setBanForm((o) => !o) } else set(f, !has(f))
  }

  return (
    <div className="space-y-3">
      {banned && (
        <p className="px-3.5 py-2.5 rounded-xl text-xs text-red-300 bg-red-500/10 border border-red-500/25" data-testid="do-not-rent">
          <span className="font-semibold">{tr('Do not rent:')}</span> {guest.do_not_rent_reason}
          <span className="block mt-0.5 text-red-300/80">{tr('Staff can\'t book, confirm or check in this guest until a manager removes this.')}</span>
        </p>
      )}
      {shown.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tr('Flags')}>
          <span className={`${CAPTION} me-1`}>{tr('Flags')}</span>
          {shown.map((f) => (
            <button key={f} type="button" aria-pressed={has(f)} disabled={change.isPending} onClick={() => click(f)}
              className={`${BTN} ${has(f) ? GUEST_FLAG_BADGE[f] : 'text-white/50 border-white/[0.10] hover:bg-white/[0.06]'}`}>
              {has(f) ? '✓ ' : '+ '}{GUEST_FLAG_LABEL[f]}
            </button>
          ))}
        </div>
      )}
      {banForm && (
        <form aria-label={tr('Do not rent')} className={`${PANEL} space-y-3`}
          onSubmit={(e) => { e.preventDefault(); set('do_not_rent', true, reason.trim()) }}>
          <label className="block text-[11px] text-white/50">{tr('Why shouldn\'t this guest be given a room?')}
            <input required autoFocus maxLength={300} pattern=".*\S.*" title={tr('Give a reason')} value={reason}
              onChange={(e) => setReason(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
          <p className="text-[11px] text-white/50">{tr('Only staff see this. The website doesn\'t tell the guest.')}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={QUIET} onClick={() => setBanForm(false)}>{tr('Cancel')}</button>
            {banned && <button type="button" className={QUIET} disabled={change.isPending} onClick={() => set('do_not_rent', false)}>{tr('Allow this guest again')}</button>}
            <button type="submit" className={MAIN} disabled={change.isPending}>{banned ? tr('Save reason') : tr('Mark do not rent')}</button>
          </div>
        </form>
      )}
      <Failed error={change.error} />
    </div>
  )
}

// ─── Edit form ────────────────────────────────────────────────────────────────

const EDITABLE = ['full_name', 'email', 'phone', 'university_id', 'nationality', 'notes'] as const

function EditForm({ guest, onDone, onSaved }: { guest: GuestDetail; onDone: () => void; onSaved: (g: GuestDetail) => void }) {
  const change = useGuestChange(guest.id)
  // What the form started from: another person's change meanwhile isn't undone by saving ours.
  const [start] = useState(() => Object.fromEntries(EDITABLE.map((k) => [k, guest[k] ?? ''])) as Record<typeof EDITABLE[number], string>)
  const [form, setForm] = useState({ ...start, national_id: '' })
  const put = (k: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [k]: value }))

  function save(e: FormEvent) {
    e.preventDefault()
    const data: GuestUpdate = {}
    for (const k of EDITABLE) if (form[k].trim() !== start[k].trim()) data[k] = form[k].trim()
    if (form.national_id.trim()) data.national_id = form.national_id.trim()
    if (Object.keys(data).length === 0) { onDone(); return }
    change.mutate({ do: 'update', data }, { onSuccess: (g) => { onSaved(g); onDone() } })
  }

  const text = (k: keyof typeof form, label: string, max: number, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-[11px] text-white/50">{label}
      <input maxLength={max} value={form[k]} onChange={(e) => put(k)(e.target.value)} className={`${FIELD} mt-1`} {...more} />
    </label>
  )

  return (
    <form onSubmit={save} aria-label={tr('Edit guest')} className={`${PANEL} space-y-3`}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {text('full_name', tr('Name'), 255, { required: true, autoFocus: true })}
        {text('email', tr('Email'), 255, { type: 'email', pattern: '[^@\\s]+@[^@\\s]+\\.[^@\\s]+', title: 'e.g. name@example.com' })}
        <div className="text-[11px] text-white/50">{tr('Phone')}
          <div className="mt-1"><PhoneInput value={form.phone} onChange={put('phone')} /></div>
        </div>
        {text('nationality', tr('Nationality'), 100)}
        {text('university_id', tr('University ID'), 50)}
        {text('national_id', tr('National ID'), 50, { placeholder: guest.national_id_masked ? tr('{0} (blank keeps it)', guest.national_id_masked) : '', autoComplete: 'off' })}
      </div>
      <label className="block text-[11px] text-white/50">{tr('Notes (only staff see them)')}
        <textarea rows={3} maxLength={5000} value={form.notes} onChange={(e) => put('notes')(e.target.value)} className={`${FIELD} mt-1 resize-y`} />
      </label>
      <Failed error={change.error} />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className={QUIET}>{tr('Cancel')}</button>
        <button type="submit" disabled={change.isPending} className={MAIN}>{change.isPending ? tr('Saving…') : tr('Save profile')}</button>
      </div>
    </form>
  )
}

// ─── Duplicates and merging ───────────────────────────────────────────────────

const SAME_LABEL: Record<GuestDuplicate['same'][number], string> = {
  email: tr('email'), phone: tr('phone'), national_id: tr('national ID'), university_id: tr('university ID'), name: tr('name'),
}

function OtherProfile({ other, why, onPick }: { other: GuestSummary; why?: string; onPick?: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 border-b border-white/[0.05] last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-white/85 truncate">{other.full_name} <span className="text-[11px] text-white/40">#{other.id}</span></p>
        <p className="text-[11px] text-white/40 truncate">
          {[other.email, ltr(other.phone), other.university_id, other.national_id_masked, staysText(other.stays)].filter(Boolean).join(' · ')}
        </p>
        {why && <p className="text-[11px] text-amber-300">{why}</p>}
      </div>
      {onPick && <button type="button" className={QUIET} aria-label={tr('Merge {0} #{1}', other.full_name, other.id)} onClick={onPick}>{tr('Merge…')}</button>}
    </li>
  )
}

function SearchResults({ q, skip, onPick }: { q: string; skip: number; onPick: (g: GuestSummary) => void }) {
  const { data, error } = useGuestsPage({ q, sort: 'name', order: 'asc', page: 1, page_size: 6 })
  if (error) return <Failed error={error} />
  const found = data?.items.filter((g) => g.id !== skip) ?? []
  if (data && found.length === 0) return <p className="text-[11px] text-white/40">{tr('No other profile found.')}</p>
  return <ul className="rounded-xl border border-white/[0.06]" aria-label={tr('Found profiles')}>{found.map((g) => <OtherProfile key={g.id} other={g} onPick={() => onPick(g)} />)}</ul>
}

function Duplicates({ guest, searching, onDone, onMerged }: {
  guest: GuestDetail; searching: boolean; onDone: () => void; onMerged: (g: GuestDetail) => void
}) {
  const { data = [], error } = useGuestDuplicates(guest.id)
  const change = useGuestChange(guest.id)
  const canManage = useCan('guests.manage')
  const [picked, setPicked] = useState<GuestSummary | null>(null)
  const [text, setText] = useState('')
  const q = useDebounced(text.trim(), 300)

  const pick = (g: GuestSummary | null) => { change.reset(); setPicked(g) }
  const differentIds = getErrorCode(change.error) === 'DIFFERENT_IDS'
  const merge = () => picked && change.mutate(
    { do: 'merge', fromId: picked.id, allowDifferentIds: differentIds },
    { onSuccess: (g) => { setPicked(null); setText(''); onDone(); onMerged(g) } },
  )

  if (picked) {
    return (
      <div role="group" aria-label={tr('Merge profiles')} className={`${PANEL} space-y-3`}>
        <p className="text-xs text-white/80">
          {tr('Move everything from')}{' '}<b>{picked.full_name} #{picked.id}</b>{' '}{tr('to')}{' '}<b>{guest.full_name} #{guest.id}</b>{tr(', then delete #{0}?', picked.id)}
        </p>
        <p className="text-[11px] text-white/50">
          {tr('Bookings, notes and flags move over. Where the two differ, the details of #{0} stay. This can\'t be undone.', guest.id)}
        </p>
        {differentIds
          ? <p role="alert" className="text-xs text-amber-300">{getErrorMessage(change.error)}</p>
          : <Failed error={change.error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={QUIET} onClick={() => pick(null)}>{tr('Cancel')}</button>
          <button type="button" className={MAIN} disabled={change.isPending} onClick={merge}>
            {change.isPending ? tr('Merging…') : differentIds ? tr('Merge anyway') : tr('Merge profiles')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      <Failed error={error} />
      {data.length > 0 && (
        <div>
          <p className={`${CAPTION} mb-2`}>{tr('Possible duplicates')}</p>
          <ul className="rounded-xl bg-amber-500/[0.04] border border-amber-500/20" aria-label={tr('Possible duplicates')}>
            {data.map((d) => (
              <OtherProfile key={d.id} other={d} why={tr('Same {0}', d.same.map((s) => SAME_LABEL[s]).join(', '))} onPick={canManage ? () => pick(d) : undefined} />
            ))}
          </ul>
        </div>
      )}
      {searching && (
        <div className={`${PANEL} space-y-3`}>
          <label className="block text-[11px] text-white/50">{tr('Find the other profile of this guest')}
            <input autoFocus maxLength={100} value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('Name, email, phone or ID')} className={`${FIELD} mt-1`} />
          </label>
          {q.length >= 2 && <SearchResults q={q} skip={guest.id} onPick={pick} />}
          <div className="flex justify-end"><button type="button" className={QUIET} onClick={onDone}>{tr('Cancel')}</button></div>
        </div>
      )}
    </>
  )
}

// ─── The profile ──────────────────────────────────────────────────────────────

/** Everything about one guest: details, flags, totals, notes, bookings, changes. */
export default function GuestProfile({ guest, roomMap, onSaved }: {
  guest: GuestSummary
  roomMap: Map<number, Room>
  /** After an edit or a merge, whose result may no longer match the search. */
  onSaved: (g: GuestDetail) => void
}) {
  const { data, isLoading, isError, error } = useGuestDetail(guest.id)
  const canEdit = useCan('guests.edit'), canManage = useCan('guests.manage'), canAudit = useCan('audit.view')
  const [open, setOpen] = useState<'edit' | 'merge' | null>(null)
  const close = () => setOpen(null)

  if (isLoading) {
    return <div className="border-t border-white/[0.06] px-5 py-4"><div className="h-28 rounded-xl bg-white/[0.03] animate-pulse" /></div>
  }
  if (isError || !data) {
    return <p className="border-t border-white/[0.06] px-5 py-4 text-xs text-red-400" role="alert">{getErrorMessage(error, tr('Could not load this guest.'))}</p>
  }

  return (
    <div className="border-t border-white/[0.06] px-5 py-4 space-y-4" data-testid={`guest-profile-${guest.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-[16rem]"><Flags guest={data} /></div>
        <div className="flex gap-2">
          {canManage && <button type="button" className={QUIET} aria-expanded={open === 'merge'} onClick={() => setOpen(open === 'merge' ? null : 'merge')}>{tr('Merge with…')}</button>}
          {canEdit && <button type="button" className={QUIET} aria-expanded={open === 'edit'} onClick={() => setOpen(open === 'edit' ? null : 'edit')}>{tr('Edit profile')}</button>}
        </div>
      </div>

      {open === 'edit' && <EditForm guest={data} onDone={close} onSaved={onSaved} />}
      <Duplicates guest={data} searching={open === 'merge'} onDone={close} onMerged={onSaved} />

      <Identity guest={data} />

      <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3" aria-label={tr('Totals')}>
        {([[tr('Stays'), data.stays], [tr('Nights'), data.nights], [tr('Spent'), tr('{0} EGP', data.spent.toLocaleString(locale('en-US')))],
          [tr('Cancelled'), data.cancelled], [tr('No-shows'), data.no_shows]] as const).map(([label, value]) => (
          <div key={label} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
            <dt className={CAPTION}>{label}</dt>
            <dd className={`text-sm font-semibold mt-1 ${label === 'No-shows' && data.no_shows > 0 ? 'text-orange-300' : 'text-white'}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {data.notes && (
        <div>
          <p className={`${CAPTION} mb-1.5`}>{tr('Notes')}</p>
          <p className="text-xs text-white/60 whitespace-pre-wrap break-words">{data.notes}</p>
        </div>
      )}

      <div>
        <p className={`${CAPTION} mb-3`}>{tr('Booking History')}</p>
        {data.bookings.length === 0 ? <p className="text-xs text-white/25">{tr('No bookings yet.')}</p> : (
          <div className="space-y-2">
            {data.bookings.map((b) => {
              const room = roomMap.get(b.room_id)
              const st = STATUS_CONFIG[b.status]
              return (
                <Link key={b.id} to={`/admin/bookings?open=${b.id}`}
                  className="flex items-center gap-4 p-3 rounded-xl bg-white/[0.03] border border-white/[0.05] hover:bg-white/[0.06] transition-colors">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono text-white/25">#{b.id}</span>
                      {room ? (
                        <span className="text-xs text-white/70 font-medium">{tr('Room {0}', room.room_number)}
                          <span className="text-white/30 ms-1">· {roomTypeLabel(room.type)}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-white/40">{tr('Room #{0}', b.room_id)}</span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-white/35">
                      <span className="font-mono">{b.start_date} → {b.end_date}</span> · {nightsText(calcNights(b.start_date, b.end_date))}
                    </p>
                  </div>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.className} shrink-0`}>
                    <span className="w-1 h-1 rounded-full bg-current" />
                    {st.label}
                  </span>
                  {b.total_price != null && <span className="text-xs font-semibold text-white/60 shrink-0">{tr('{0} EGP', b.total_price.toLocaleString(locale('en-US')))}</span>}
                </Link>
              )
            })}
          </div>
        )}
      </div>

      {canAudit && (
        <div>
          <p className={`${CAPTION} mb-3`}>{tr('Changes to this profile')}</p>
          <HistoryList entity="guest" entityId={guest.id} />
        </div>
      )}
    </div>
  )
}
