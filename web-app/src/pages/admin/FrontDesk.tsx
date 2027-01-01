import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import GuestFlags from '../../components/GuestFlags'
import { useCan } from '../../contexts/AuthContext'
import { useAdminRooms, useFrontDeskAction, useFrontDeskToday } from '../../hooks/useAdminApi'
import { asksFirst, getErrorMessage } from '../../lib/apiClient'
import {
  AVAILABILITY_LABEL, BOOKING_STATUS_BADGE, BOOKING_STATUS_LABEL, HK_STATUS_BADGE, HK_STATUS_LABEL,
  PRINT_LABEL, roomTypeText, roomTypeLabel,
} from '../../lib/constants'
import type { Booking, FrontDeskAction, Room } from '../../types/admin'
import { locale, tr } from '../../lib/i18n'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtDay(iso: string, withWeekday = false): string {
  return new Date(iso + 'T00:00:00').toLocaleDateString(locale('en-GB'), {
    weekday: withWeekday ? 'long' : undefined, day: 'numeric', month: 'short', year: withWeekday ? 'numeric' : undefined,
  })
}

function nights(start: string, end: string): number {
  return Math.round((new Date(end + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime()) / 86_400_000)
}

function matches(b: Booking, room: Room | undefined, q: string): boolean {
  if (!q) return true
  const hay = [b.guest_name, b.guest_email, b.guest_phone, b.university_id, room?.room_number, `#${b.id}`]
  return hay.some((v) => v?.toLowerCase().includes(q))
}

const BTN = 'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed'
const ACTION_STYLE: Record<FrontDeskAction, string> = {
  'check-in': 'text-sky-300 bg-sky-500/10 border-sky-500/25 hover:bg-sky-500/20',
  'check-out': 'text-white/80 bg-white/[0.06] border-white/[0.14] hover:bg-white/[0.10]',
  'no-show': 'text-orange-300 bg-orange-500/10 border-orange-500/25 hover:bg-orange-500/20',
}

// ─── Row ──────────────────────────────────────────────────────────────────────

interface RowAction {
  action: FrontDeskAction
  label: string
  /** Asks once more before acting (for things that are hard to undo). */
  confirm?: string
}

function BookingRow({ booking, room, actions, note }: {
  booking: Booking
  room: Room | undefined
  actions: RowAction[]
  note?: { text: string; cls: string }
}) {
  const run = useFrontDeskAction()
  const canPrint = useCan('guests.view')
  const [armed, setArmed] = useState<FrontDeskAction | null>(null)
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(null), 4000)
    return () => clearTimeout(t)
  }, [armed])

  const busy = run.isPending
  const n = nights(booking.start_date, booking.end_date)

  const click = (a: RowAction) => {
    if (a.confirm && armed !== a.action) { setArmed(a.action); return }
    setArmed(null)
    run.mutate({ id: booking.id, action: a.action })
  }

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 border-b border-white/[0.05] last:border-0"
      data-testid={`fd-row-${booking.id}`}>
      <div className="w-14 shrink-0">
        <p className="text-base font-semibold text-white leading-none">{room?.room_number ?? `#${booking.room_id}`}</p>
        <p className="text-[10px] mt-1 font-medium" style={{ color: room ? roomTypeText(room.type) : undefined }}>{room ? roomTypeLabel(room.type) : tr('Room')}</p>
        {room?.availability && room.availability !== 'in_service' ? (
          <p className="text-[10px] mt-1 font-semibold text-red-300" data-testid="room-hk">{AVAILABILITY_LABEL[room.availability]}</p>
        ) : room?.hk_status && booking.status !== 'checked_in' && booking.status !== 'checked_out' && (
          <span className={`inline-block mt-1 px-1.5 py-px rounded-md text-[9px] font-semibold border ${HK_STATUS_BADGE[room.hk_status]}`}
            data-testid="room-hk">
            {HK_STATUS_LABEL[room.hk_status]}
          </span>
        )}
      </div>
      <div className="flex-1 min-w-[10rem]">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-white/90">{booking.guest_name}<GuestFlags flags={booking.guest_flags} /></p>
        <p className="text-[11px] text-white/35">
          {tr('#{0} · {1} → {2} · {3} night{4}{5}', booking.id, fmtDay(booking.start_date), fmtDay(booking.end_date), n, n === 1 ? '' : 's', booking.guest_phone ? ` · ${booking.guest_phone}` : '')}
          {canPrint && booking.status === 'confirmed' && (
            <> · <a href={`/admin/print/registration/${booking.id}`} target="_blank" rel="noopener"
              className="underline underline-offset-2 decoration-white/20 hover:text-white">{PRINT_LABEL.registration}</a></>
          )}
        </p>
      </div>
      {note && <span className={`text-[11px] font-medium ${note.cls}`}>{note.text}</span>}
      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${BOOKING_STATUS_BADGE[booking.status]}`}>
        {BOOKING_STATUS_LABEL[booking.status]}
      </span>
      {actions.length > 0 && (
        <div className="flex items-center gap-2">
          {actions.map((a) => (
            <button key={a.action} disabled={busy} onClick={() => click(a)}
              className={`${BTN} ${ACTION_STYLE[a.action]} ${armed === a.action ? 'ring-1 ring-current' : ''}`}>
              {busy && run.variables?.action === a.action ? tr('Saving…') : armed === a.action ? a.confirm : a.label}
            </button>
          ))}
        </div>
      )}
      {run.isError && asksFirst(run.error) && run.variables ? (
        <div className="basis-full flex flex-wrap items-center gap-2 text-[11px] text-amber-300" role="alert">
          {getErrorMessage(run.error)}
          {run.variables.action === 'check-out' && (
            <Link to={`/admin/bookings?open=${booking.id}`} className={`${BTN} ${ACTION_STYLE['check-in']}`}>{tr('Take payment')}</Link>
          )}
          <button disabled={busy} className={`${BTN} ${ACTION_STYLE[run.variables.action]}`}
            onClick={() => run.mutate({ id: booking.id, action: run.variables!.action, anyway: true })}>
            {run.variables.action === 'check-out' ? tr('Check out anyway') : tr('Check in anyway')}
          </button>
          <button className={`${BTN} text-white/50 border-transparent`} onClick={() => run.reset()}>{tr('Not now')}</button>
        </div>
      ) : run.isError && (
        <p className="basis-full text-[11px] text-red-400" role="alert">{getErrorMessage(run.error)}</p>
      )}
    </li>
  )
}

// ─── Section ──────────────────────────────────────────────────────────────────

function Section({ id, title, hint, count, children }: {
  id: string; title: string; hint: string; count: number; children: React.ReactNode
}) {
  return (
    <section className="glass rounded-2xl overflow-hidden" data-testid={`fd-${id}`}>
      <header className="flex items-baseline justify-between px-5 pt-4 pb-3 border-b border-white/[0.06]">
        <div>
          <h2 className="text-sm font-semibold text-white">{title}</h2>
          <p className="text-[11px] text-white/30">{hint}</p>
        </div>
        <span className="text-xs text-white/40 font-medium">{count}</span>
      </header>
      {count === 0
        ? <p className="px-5 py-8 text-center text-xs text-white/25">{tr('Nobody here.')}</p>
        : <ul>{children}</ul>}
    </section>
  )
}

function Tile({ label, value, sub, accent }: { label: string; value: number | string; sub?: string; accent: string }) {
  return (
    <div className="glass rounded-2xl px-5 py-4">
      <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium">{label}</p>
      <p className={`text-3xl font-semibold mt-1 ${accent}`}>{value}</p>
      {sub && <p className="text-[11px] text-white/30 mt-0.5">{sub}</p>}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function FrontDesk() {
  const { data, isLoading, isError, error, dataUpdatedAt, isFetching } = useFrontDeskToday()
  const { data: rooms = [] } = useAdminRooms()
  const canAct = useCan('bookings.status')
  const [q, setQ] = useState('')
  const query = q.trim().toLowerCase()

  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms])
  const byRoom = (a: Booking, b: Booking) =>
    (roomMap.get(a.room_id)?.room_number ?? '').localeCompare(roomMap.get(b.room_id)?.room_number ?? '', undefined, { numeric: true })
  const pick = (list: Booking[] | undefined) =>
    (list ?? []).filter((b) => matches(b, roomMap.get(b.room_id), query)).sort(byRoom)

  if (isLoading) {
    return <div className="space-y-6"><div className="glass rounded-2xl h-28 animate-pulse" /><div className="glass rounded-2xl h-72 animate-pulse" /></div>
  }
  if (isError || !data) {
    return <p className="text-sm text-red-400" role="alert">{getErrorMessage(error, tr('Could not load today\'s front desk.'))}</p>
  }

  const today = data.date
  const arrivals = pick(data.arrivals)
  const departures = pick(data.departures)
  const inHouse = pick(data.in_house)
  const notArrived = pick(data.not_arrived)

  const arrivalsLeft = data.arrivals.filter((b) => b.status !== 'checked_in').length
  const departuresLeft = data.departures.filter((b) => b.status === 'checked_in').length
  const overdue = data.departures.filter((b) => b.status === 'checked_in' && b.end_date < today).length

  const act = (list: RowAction[]) => (canAct ? list : [])
  const checkIn: RowAction = { action: 'check-in', label: tr('Check in') }
  const noShow: RowAction = { action: 'no-show', label: tr('No-show'), confirm: tr('Confirm no-show?') }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Operations')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Front Desk')}</h1>
          <p className="text-xs text-white/40 mt-1" data-testid="fd-date">{fmtDay(today, true)}</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[11px] text-white/25">
            {isFetching ? tr('Refreshing…') : tr('Updated {0}', new Date(dataUpdatedAt).toLocaleTimeString(locale('en-GB'), { hour: '2-digit', minute: '2-digit' }))}
          </span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Guest, room, phone…')} aria-label={tr('Search')}
            className="bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 w-56" />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" data-testid="fd-tiles">
        <Tile label={tr('Arrivals')} value={arrivalsLeft} sub={tr('of {0} due today', data.arrivals.length)} accent="text-sky-300" />
        <Tile label={tr('Departures')} value={departuresLeft} sub={overdue ? tr('{0} overdue', overdue) : tr('of {0} due out', data.departures.length)} accent={overdue ? 'text-orange-300' : 'text-white'} />
        <Tile label={tr('In house')} value={data.in_house.length} sub={tr('guests checked in')} accent="text-emerald-400" />
        <Tile label={tr('Not arrived')} value={data.not_arrived.length} sub={tr('arrival date passed')} accent={data.not_arrived.length ? 'text-orange-300' : 'text-white/60'} />
      </div>

      {!canAct && (
        <p className="text-xs text-white/35">{tr('You can see today\'s lists, but checking guests in or out needs the front desk role.')}</p>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Section id="arrivals" title={tr('Arrivals')} hint={tr('Due in today')} count={arrivals.length}>
          {arrivals.map((b) => (
            <BookingRow key={b.id} booking={b} room={roomMap.get(b.room_id)}
              note={b.status === 'pending' ? { text: tr('Confirm the booking first'), cls: 'text-amber-400/80' } : undefined}
              actions={b.status === 'confirmed' ? act([checkIn, noShow]) : []} />
          ))}
        </Section>

        <Section id="departures" title={tr('Departures')} hint={tr('Due out today, or overdue')} count={departures.length}>
          {departures.map((b) => (
            <BookingRow key={b.id} booking={b} room={roomMap.get(b.room_id)}
              note={b.status === 'checked_in' && b.end_date < today ? { text: tr('Overdue since {0}', fmtDay(b.end_date)), cls: 'text-orange-300' } : undefined}
              actions={b.status === 'checked_in' ? act([{ action: 'check-out', label: tr('Check out') }]) : []} />
          ))}
        </Section>

        <Section id="in-house" title={tr('In house')} hint={tr('Checked in now')} count={inHouse.length}>
          {inHouse.map((b) => {
            const early = b.end_date > today
            return (
              <BookingRow key={b.id} booking={b} room={roomMap.get(b.room_id)}
                note={early ? { text: tr('Leaves {0}', fmtDay(b.end_date)), cls: 'text-white/35' } : undefined}
                actions={act([early
                  ? { action: 'check-out', label: tr('Check out early'), confirm: tr('Free the remaining nights?') }
                  : { action: 'check-out', label: tr('Check out') }])} />
            )
          })}
        </Section>

        <Section id="not-arrived" title={tr('Not arrived')} hint={tr('Confirmed, arrival date passed, never checked in')} count={notArrived.length}>
          {notArrived.map((b) => (
            <BookingRow key={b.id} booking={b} room={roomMap.get(b.room_id)}
              note={{ text: tr('Was due {0}', fmtDay(b.start_date)), cls: 'text-orange-300/80' }}
              actions={act(b.end_date > today ? [checkIn, noShow] : [noShow])} />
          ))}
        </Section>
      </div>
    </div>
  )
}
