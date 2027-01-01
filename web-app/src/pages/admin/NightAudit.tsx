import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import DatePicker from '../../components/DatePicker'
import { Button, EmptyState, ErrorState, Modal, Skeleton, inputClass } from '../../components/ui'
import { useAuth } from '../../contexts/AuthContext'
import { useClosedDays, useDayCheck, useNightAuditChange } from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import { fmtWhen } from '../../lib/audit'
import { PAYMENT_METHOD_LABEL } from '../../lib/constants'
import { fmtDay } from '../../lib/dates'
import type { AuditBooking, ClosedDay, DayCheck, DayFigures } from '../../types/nightAudit'
import { locale, tr } from '../../lib/i18n'

const egp = (n: number) => tr('{0} EGP', n.toLocaleString(locale('en-US'), { maximumFractionDigits: 2 }))
const LONG = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const
const SHORT = { day: 'numeric', month: 'short', year: 'numeric' } as const

function Check({ title, help, rows, warnOnly }: { title: string; help: string; rows: AuditBooking[]; warnOnly?: boolean }) {
  const ok = rows.length === 0
  return (
    <section aria-label={title} className="glass rounded-2xl p-4">
      <h2 className="flex items-center gap-2.5 text-sm font-semibold text-white">
        <span aria-hidden="true" className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${
          ok ? 'bg-emerald-500/15 text-emerald-300' : warnOnly ? 'bg-amber-500/15 text-amber-300' : 'bg-red-500/15 text-red-300'}`}>
          {ok ? '✓' : warnOnly ? '!' : rows.length}
        </span>
        {title}
        <span className="ms-auto text-xs font-medium text-white/50">{ok ? tr('Nothing left') : warnOnly ? tr('{0} to note', rows.length) : tr('{0} to do', rows.length)}</span>
      </h2>
      {!ok && <>
        <p className="text-xs text-white/45 mt-2">{help}</p>
        <ul className="mt-2 space-y-1.5">
          {rows.map((b) => (
            <li key={b.id}>
              <Link to={`/admin/bookings?open=${b.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 rounded-xl border border-white/[0.08] text-sm text-white/80 hover:bg-white/[0.05]">
                <span className="font-medium">{b.guest_name}</span>
                <span className="text-xs text-white/50">{tr('Room {0} · {1} – {2} · #{3}', b.room_number, fmtDay(b.check_in), fmtDay(b.check_out), b.id)}</span>
                {b.owes != null && <span className="ms-auto text-xs font-semibold text-amber-300">{tr('owes {0}', egp(b.owes))}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </>}
    </section>
  )
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] text-white/45">{label}</dt>
      <dd className="text-base font-semibold text-white">{children}</dd>
    </div>
  )
}

function Figures({ f }: { f: DayFigures }) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Figure label={tr('Rooms taken')}>{tr('{0} of {1} ({2}%)', f.occupied, f.rooms, f.occupancy)}</Figure>
        <Figure label={tr('Room revenue')}>{egp(f.revenue)}</Figure>
        <Figure label={tr('Arrivals')}>{f.arrivals}</Figure>
        <Figure label={tr('Departures')}>{f.departures}</Figure>
        <Figure label={tr('No-shows')}>{f.no_shows}</Figure>
        <Figure label={tr('Out of order')}>{f.out_of_order}</Figure>
        <Figure label={tr('New bookings')}>{f.new_bookings}</Figure>
        <Figure label={tr('Cancellations')}>{f.cancellations}</Figure>
      </dl>
      <div className="border-t border-white/[0.06] pt-3">
        <h3 className="text-xs font-semibold text-white/70 mb-1.5">{tr('Money taken that day')}</h3>
        {f.money.length === 0 && <p className="text-xs text-white/45">{tr('None')}</p>}
        <ul className="space-y-1 text-sm text-white/80">
          {f.money.map((m) => (
            <li key={m.method} className="flex flex-wrap justify-between gap-x-3">
              <span>{PAYMENT_METHOD_LABEL[m.method]} <span className="text-xs text-white/45">({m.payments})</span></span>
              <span className="font-medium">
                {egp(m.taken - m.refunded)}
                {m.refunded > 0 && <span className="text-xs text-white/45">{' '}{tr('· {0} taken, {1} given back', egp(m.taken), egp(m.refunded))}</span>}
              </span>
            </li>
          ))}
        </ul>
        {f.left_owing > 0 && <p className="text-xs text-amber-300 mt-2">{tr('Guests who left owing: {0} ({1})', f.left_owing, egp(f.left_owing_amount))}</p>}
      </div>
    </div>
  )
}

function CloseDialog({ check, onClose }: { check: DayCheck; onClose: () => void }) {
  const change = useNightAuditChange()
  const [note, setNote] = useState('')
  return (
    <Modal title={tr('Close the day')} sub={fmtDay(check.day, LONG)} onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>{tr('Cancel')}</Button>
      <Button className="flex-1" look="primary" disabled={change.isPending}
        onClick={() => change.mutate({ do: 'close', day: check.day, note: note.trim() }, { onSuccess: onClose })}>
        {change.isPending ? tr('Closing…') : tr('Close the day')}
      </Button>
    </>}>
      <div className="space-y-4">
        {check.day === check.today && (
          <p role="note" className="px-3.5 py-2.5 rounded-xl text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25">
            {tr('This is today. Payments and changes after closing won\'t be in its figures.')}
          </p>
        )}
        <textarea className={inputClass} rows={3} maxLength={1000} aria-label={tr('Note')} placeholder={tr('Note for the managers (optional)')}
          value={note} onChange={(e) => setNote(e.target.value)} />
        {change.isError && <ErrorState>{getErrorMessage(change.error)}</ErrorState>}
      </div>
    </Modal>
  )
}

function ReopenDialog({ day, onClose }: { day: string; onClose: () => void }) {
  const change = useNightAuditChange()
  return (
    <Modal title={tr('Open the day again')} sub={fmtDay(day, LONG)} onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>{tr('Cancel')}</Button>
      <Button className="flex-1" look="danger" disabled={change.isPending}
        onClick={() => change.mutate({ do: 'reopen', day }, { onSuccess: onClose })}>{tr('Open again')}</Button>
    </>}>
      <p className="text-sm text-white/70">{tr('Its saved figures and note are removed. Close the day again to save new ones.')}</p>
      {change.isError && <div className="mt-4"><ErrorState>{getErrorMessage(change.error)}</ErrorState></div>}
    </Modal>
  )
}

function Closed({ d, last }: { d: ClosedDay; last: boolean }) {
  const { can } = useAuth()
  const [reopen, setReopen] = useState(false)
  return (
    <li className="glass rounded-2xl" data-testid={`closed-${d.day}`}>
      <details>
        <summary className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 cursor-pointer text-sm text-white/80">
          <span className="font-semibold text-white">{fmtDay(d.day, SHORT)}</span>
          <span>{tr('{0}% full', d.figures.occupancy)}</span>
          <span>{egp(d.figures.revenue)}</span>
          <span className="sm:ms-auto text-xs text-white/45">{tr('Closed {0}{1}', fmtWhen(d.closed_at), d.closed_by_name ? tr(' by {0}', d.closed_by_name) : '')}</span>
        </summary>
        <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-4">
          {d.note && <p className="text-sm text-white/70 whitespace-pre-wrap break-words">{d.note}</p>}
          <Figures f={d.figures} />
          {last && can('night_audit.reopen') && <Button small onClick={() => setReopen(true)}>{tr('Open this day again…')}</Button>}
        </div>
      </details>
      {reopen && <ReopenDialog day={d.day} onClose={() => setReopen(false)} />}
    </li>
  )
}

export default function NightAudit() {
  const { can } = useAuth()
  const [day, setDay] = useState('') // '' = the next day to close
  const { data, isLoading, isError, error, refetch } = useDayCheck(day)
  const days = useClosedDays()
  const [closing, setClosing] = useState(false)
  const left = data ? data.not_arrived.length + data.unanswered.length + data.not_left.length : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Operations')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Night Audit')}</h1>
          <p className="text-xs text-white/45 mt-1">{tr('Finish what is left from the day, then close it to keep its figures.')}</p>
        </div>
        <DatePicker ariaLabel={tr('Day')} className="w-44" clearable={false} max={data?.today} value={day || data?.day || ''} onChange={setDay} />
      </div>

      {isError && <ErrorState onRetry={() => refetch()}>{getErrorMessage(error, tr('Could not load the day.'))}</ErrorState>}
      {isLoading && <div className="space-y-4"><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-40" /></div>}
      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start" data-testid="day-check">
          <div className="space-y-3">
            <Check title={tr('Guests who should have arrived')} rows={data.not_arrived}
              help={tr('Check them in, mark them as no-show, or change their dates.')} />
            <Check title={tr('Requests without an answer')} rows={data.unanswered} help={tr('Confirm or decline them.')} />
            <Check title={tr('Guests who should have left')} rows={data.not_left} help={tr('Check them out, or extend their stay.')} />
            <Check title={tr('Left with money to pay')} rows={data.left_owing} warnOnly help={tr('This doesn\'t stop you from closing the day.')} />
          </div>
          <section aria-label={tr('Figures of the day')} className="glass rounded-2xl p-5 space-y-5">
            <h2 className="text-sm font-semibold text-white">{fmtDay(data.day, LONG)}</h2>
            <Figures f={data.figures} />
            <div className="border-t border-white/[0.06] pt-4">
              {data.closed ? <p className="text-sm text-emerald-300">{tr('✓ This day is closed. Its saved figures are below.')}</p>
                : can('night_audit.run') ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <Button look="primary" disabled={left > 0} onClick={() => setClosing(true)}>{tr('Close the day')}</Button>
                    {left > 0 && <span className="text-xs text-white/50">{tr('Bookings to finish first: {0}', left)}</span>}
                  </div>
                ) : <p className="text-xs text-white/50">{tr('This day is still open.')}</p>}
            </div>
          </section>
        </div>
      )}

      <section aria-label={tr('Closed days')} className="space-y-3">
        <h2 className="text-sm font-semibold text-white">{tr('Closed days')}</h2>
        {days.isError && <ErrorState onRetry={() => days.refetch()}>{getErrorMessage(days.error)}</ErrorState>}
        {days.data?.items.length === 0 && <EmptyState>{tr('No day has been closed yet.')}</EmptyState>}
        <ul className="space-y-2">
          {days.data?.items.map((d, i) => <Closed key={d.day} d={d} last={i === 0} />)}
        </ul>
        {days.data && days.data.total > days.data.items.length && days.data.items.length < 366 && (
          <Button small onClick={days.more}>{tr('Show more')}</Button>
        )}
      </section>
      {closing && data && <CloseDialog check={data} onClose={() => setClosing(false)} />}
    </div>
  )
}
