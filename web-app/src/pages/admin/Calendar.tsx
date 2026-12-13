import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useCan } from '../../contexts/AuthContext'
import {
  useAdminRooms, useCalendarBookings, useCreateManualBooking, useMoveBooking, useRoomBlockChange, useRoomBlocks,
} from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import {
  AVAILABILITY_LABEL, BOOKING_STATUS_BADGE, BOOKING_STATUS_LABEL, HK_STATUS_BADGE, HK_STATUS_LABEL, isActive, isReady,
  roomTypeColor, roomTypeLabel,
} from '../../lib/constants'
import type { Booking, BookingStatus, Room } from '../../types/admin'
import type { RoomBlock, RoomBlockKind } from '../../types/housekeeping'

// ─── Dates (ISO strings; arithmetic in UTC so DST never shifts a day) ─────────

const DAY_MS = 86_400_000
const toUtc = (iso: string) => Date.parse(iso + 'T00:00:00Z')
const addDays = (iso: string, n: number) => new Date(toUtc(iso) + n * DAY_MS).toISOString().slice(0, 10)
const diffDays = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS)
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(toUtc(iso)).toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts })

// ─── Layout ───────────────────────────────────────────────────────────────────

const SPANS = [
  { days: 14, width: 72 },
  { days: 30, width: 44 },
  { days: 60, width: 26 },
] as const
const ROOM_W = 136
const ROW_H = 46
const HEAD_H = 52

const STATUS_COLOR: Record<BookingStatus, { bg: string; border: string; text: string }> = {
  pending:     { bg: 'rgba(245,158,11,0.22)',  border: 'rgba(245,158,11,0.55)',  text: '#fcd34d' },
  confirmed:   { bg: 'rgba(16,185,129,0.22)',  border: 'rgba(16,185,129,0.55)',  text: '#6ee7b7' },
  checked_in:  { bg: 'rgba(14,165,233,0.26)',  border: 'rgba(14,165,233,0.65)',  text: '#bae6fd' },
  checked_out: { bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.30)', text: '#cbd5e1' },
  completed:   { bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.30)', text: '#cbd5e1' },
  no_show:     { bg: 'rgba(249,115,22,0.12)',  border: 'rgba(249,115,22,0.30)',  text: '#fdba74' },
  cancelled:   { bg: 'rgba(239,68,68,0.12)',   border: 'rgba(239,68,68,0.30)',   text: '#fca5a5' },
  rejected:    { bg: 'rgba(244,63,94,0.10)',   border: 'rgba(244,63,94,0.28)',   text: '#fda4af' },
}
const LEGEND: BookingStatus[] = ['pending', 'confirmed', 'checked_in', 'checked_out']

/** What a booking allows on the chart (mirrors the server's rules in admin_routes._check_stay_change). */
function dragRights(b: Booking, canEdit: boolean): { move: boolean; start: boolean; end: boolean } {
  if (!canEdit || b.id < 0) return { move: false, start: false, end: false }
  if (b.status === 'pending' || b.status === 'confirmed') return { move: true, start: true, end: true }
  if (b.status === 'checked_in') return { move: false, start: false, end: true }
  return { move: false, start: false, end: false }
}

interface Place { start: string; end: string; roomId: number }
type DragMode = 'move' | 'start' | 'end'
interface Drag { id: number; mode: DragMode; x0: number; y0: number; dDays: number; dRows: number; moved: boolean }
interface Selection { roomId: number; a: number; b: number }

// ─── Quick booking dialog ─────────────────────────────────────────────────────

const FIELD = 'w-full bg-white/[0.04] border border-white/[0.10] rounded-xl px-3 py-2 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 [color-scheme:dark]'

function Buttons({ busy, label, onClose }: { busy: boolean; label: string; onClose: () => void }) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-semibold text-white/60 border border-white/[0.10] hover:bg-white/[0.06]">Cancel</button>
      <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-primary/80 border border-primary hover:bg-primary disabled:opacity-50">
        {busy ? 'Saving…' : label}
      </button>
    </div>
  )
}

/** Drag-selected days: make a booking, or block the room (whichever the user may do). */
function NewOnChart({ rooms, initial, canBook, canBlock, onClose }: {
  rooms: Room[]; initial: Place; canBook: boolean; canBlock: boolean; onClose: () => void
}) {
  const [what, setWhat] = useState<'booking' | 'block'>(canBook ? 'booking' : 'block')
  // On the window, not the dialog: focus can leave the dialog (e.g. a save button disabled while saving).
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={what === 'booking' ? 'New booking' : 'Block room'} className="glass rounded-2xl w-full max-w-md p-5 space-y-3 bg-[#111]">
        {canBook && canBlock ? (
          <div className="flex gap-1 p-1 rounded-xl bg-white/[0.04] w-fit" role="tablist">
            {(['booking', 'block'] as const).map((w) => (
              <button key={w} type="button" role="tab" aria-selected={what === w} onClick={() => setWhat(w)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold ${what === w ? 'bg-primary/80 text-white' : 'text-white/50 hover:text-white/80'}`}>
                {w === 'booking' ? 'Booking' : 'Block room'}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="text-base font-semibold text-white">{what === 'booking' ? 'New booking' : 'Block room'}</h2>
        )}
        {what === 'booking'
          ? <QuickBook rooms={rooms} initial={initial} onClose={onClose} />
          : <BlockForm rooms={rooms} initial={initial} onClose={onClose} />}
      </div>
    </div>
  )
}

function BlockForm({ rooms, initial, onClose }: { rooms: Room[]; initial: Place; onClose: () => void }) {
  const change = useRoomBlockChange()
  const [form, setForm] = useState({ room_id: initial.roomId, start_date: initial.start, end_date: initial.end, kind: 'out_of_order' as RoomBlockKind, reason: '' })
  const [error, setError] = useState<string | null>(null)
  const nights = diffDays(form.start_date, form.end_date)

  const submit = () => {
    if (!form.reason.trim()) { setError('Say why the room is blocked.'); return }
    if (nights < 1) { setError('The room must be back after the block starts.'); return }
    setError(null)
    change.mutate({ kind: 'create', data: { ...form, reason: form.reason.trim() } },
      { onSuccess: onClose, onError: (err) => setError(getErrorMessage(err)) })
  }

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="grid grid-cols-3 gap-2">
        <label className="text-[11px] text-white/40 space-y-1">Room
          <select className={FIELD} value={form.room_id} onChange={(e) => setForm({ ...form, room_id: Number(e.target.value) })}>
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.room_number}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-white/40 space-y-1">From
          <input type="date" className={FIELD} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
        </label>
        <label className="text-[11px] text-white/40 space-y-1">Back on
          <input type="date" className={FIELD} value={form.end_date} min={form.start_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <select className={FIELD} aria-label="Kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as RoomBlockKind })}>
          <option value="out_of_order">{AVAILABILITY_LABEL.out_of_order}</option>
          <option value="out_of_service">{AVAILABILITY_LABEL.out_of_service}</option>
        </select>
        <input autoFocus className={`${FIELD} col-span-2`} placeholder="Reason (e.g. Painting)" aria-label="Reason" maxLength={300}
          value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </div>
      <p className="text-xs text-white/35">{nights > 0 ? `Closed for ${nights} night${nights === 1 ? '' : 's'}` : '—'}</p>
      {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
      <Buttons busy={change.isPending} label="Block room" onClose={onClose} />
    </form>
  )
}

function QuickBook({ rooms, initial, onClose }: { rooms: Room[]; initial: Place; onClose: () => void }) {
  const create = useCreateManualBooking()
  const [form, setForm] = useState({ guest_name: '', guest_phone: '', guest_email: '', room_id: initial.roomId, start_date: initial.start, end_date: initial.end })
  const [error, setError] = useState<string | null>(null)
  const nights = diffDays(form.start_date, form.end_date)
  const field = FIELD

  const submit = () => {
    if (!form.guest_name.trim()) { setError('Enter the guest name.'); return }
    if (nights < 1) { setError('Check-out must be after check-in.'); return }
    setError(null)
    create.mutate(
      { ...form, guest_name: form.guest_name.trim(), guest_phone: form.guest_phone.trim() || undefined, guest_email: form.guest_email.trim() || undefined },
      { onSuccess: onClose, onError: (err) => setError(getErrorMessage(err)) },
    )
  }

  return (
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div className="grid grid-cols-3 gap-2">
          <label className="col-span-1 text-[11px] text-white/40 space-y-1">Room
            <select className={field} value={form.room_id} onChange={(e) => setForm({ ...form, room_id: Number(e.target.value) })}>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.room_number}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-white/40 space-y-1">Check-in
            <input type="date" className={field} value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
          </label>
          <label className="text-[11px] text-white/40 space-y-1">Check-out
            <input type="date" className={field} value={form.end_date} min={form.start_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
          </label>
        </div>
        <input autoFocus className={field} placeholder="Guest name" aria-label="Guest name" value={form.guest_name} onChange={(e) => setForm({ ...form, guest_name: e.target.value })} />
        <div className="grid grid-cols-2 gap-2">
          <input className={field} placeholder="Phone" aria-label="Phone" value={form.guest_phone} onChange={(e) => setForm({ ...form, guest_phone: e.target.value })} />
          <input className={field} placeholder="Email" aria-label="Email" type="email" value={form.guest_email} onChange={(e) => setForm({ ...form, guest_email: e.target.value })} />
        </div>
        <p className="text-xs text-white/35">{nights > 0 ? `${nights} night${nights === 1 ? '' : 's'}` : '—'}</p>
        {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
        <Buttons busy={create.isPending} label="Create booking" onClose={onClose} />
      </form>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function Calendar() {
  const today = localToday()
  const [start, setStart] = useState(() => addDays(today, -2))
  const [spanIdx, setSpanIdx] = useState(0)
  const { days: span, width: W } = SPANS[spanIdx]
  const end = addDays(start, span)

  const canEdit = useCan('bookings.edit')
  const canCreate = useCan('bookings.create')
  const canBlock = useCan('rooms.availability')
  const canSelect = canCreate || canBlock
  const blockChange = useRoomBlockChange()
  const qc = useQueryClient()
  const move = useMoveBooking()

  const { data: roomsRaw = [], isLoading: roomsLoading } = useAdminRooms()
  const { data: bookings = [], isLoading: bookingsLoading, isFetching } = useCalendarBookings(start, end)
  const { data: blocks = [] } = useRoomBlocks(start, end)

  const rooms = useMemo(
    () => [...roomsRaw].filter((r) => r.id > 0).sort((a, b) => a.room_number.localeCompare(b.room_number, undefined, { numeric: true })),
    [roomsRaw],
  )
  const rowOf = useMemo(() => new Map(rooms.map((r, i) => [r.id, i])), [rooms])

  const [drag, setDrag] = useState<Drag | null>(null)
  const [pending, setPending] = useState<Record<number, Place>>({})
  const [sel, setSel] = useState<Selection | null>(null)
  const [quick, setQuick] = useState<Place | null>(null)
  const [popup, setPopup] = useState<{ booking: Booking; x: number; y: number } | null>(null)
  const [blockPopup, setBlockPopup] = useState<{ block: RoomBlock; x: number; y: number; error?: string } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!popup && !blockPopup) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPopup(null); setBlockPopup(null) } }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [popup, blockPopup])

  // Where each booking is drawn: the server's answer, a drop waiting for the server, or the live drag.
  function placeOf(b: Booking): Place {
    const base = pending[b.id] ?? { start: b.start_date, end: b.end_date, roomId: b.room_id }
    if (!drag || drag.id !== b.id) return base
    let { start: s, end: e, roomId } = base
    if (drag.mode === 'move') {
      s = addDays(s, drag.dDays)
      e = addDays(e, drag.dDays)
      const row = Math.min(rooms.length - 1, Math.max(0, (rowOf.get(roomId) ?? 0) + drag.dRows))
      roomId = rooms[row]?.id ?? roomId
    } else if (drag.mode === 'start') {
      s = addDays(s, drag.dDays)
      if (diffDays(s, e) < 1) s = addDays(e, -1)
    } else {
      e = addDays(e, drag.dDays)
      if (diffDays(s, e) < 1) e = addDays(s, 1)
      if (b.status === 'checked_in' && e < today) e = today
    }
    return { start: s, end: e, roomId }
  }

  function overlaps(b: Booking, p: Place): string | null {
    if (bookings.some((o) => o.id !== b.id && isActive(o.status) && o.room_id === p.roomId && o.start_date < p.end && o.end_date > p.start)) {
      return 'overlaps another booking'
    }
    if (blocks.some((k) => k.room_id === p.roomId && k.start_date < p.end && k.end_date > p.start)) return 'the room is blocked'
    return null
  }

  function removeBlock(k: RoomBlock) {
    blockChange.mutate({ kind: 'delete', id: k.id }, {
      onSuccess: () => setBlockPopup(null),
      onError: (err) => setBlockPopup((p) => (p ? { ...p, error: getErrorMessage(err) } : p)),
    })
  }

  // ── Drag a bar ──
  function onBarDown(e: React.PointerEvent, b: Booking, mode: DragMode) {
    if (e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setPopup(null)
    setDrag({ id: b.id, mode, x0: e.clientX, y0: e.clientY, dDays: 0, dRows: 0, moved: false })
  }
  function onBarMove(e: React.PointerEvent, b: Booking) {
    e.stopPropagation()  // a handle sits inside its bar: handle the event once
    if (!drag) return
    const dx = e.clientX - drag.x0
    const dy = e.clientY - drag.y0
    const allowed = dragRights(b, canEdit)[drag.mode]  // a locked bar can be clicked, not dragged
    setDrag({
      ...drag,
      dDays: allowed ? Math.round(dx / W) : 0,
      dRows: allowed && drag.mode === 'move' ? Math.round(dy / ROW_H) : 0,
      moved: drag.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4,
    })
  }
  function onBarUp(e: React.PointerEvent, b: Booking) {
    e.stopPropagation()
    if (!drag) return
    const wasDrag = drag.moved
    const to = placeOf(b)
    setDrag(null)
    if (!wasDrag) { setPopup({ booking: b, x: e.clientX, y: e.clientY }); return }
    if (!dragRights(b, canEdit)[drag.mode]) return
    if (to.start === b.start_date && to.end === b.end_date && to.roomId === b.room_id) return
    setPending((p) => ({ ...p, [b.id]: to }))
    const drop = () => setPending((p) => { const n = { ...p }; delete n[b.id]; return n })
    move.mutate(
      { id: b.id, start_date: to.start, end_date: to.end, room_id: to.roomId },
      {
        onSuccess: (saved) => {
          qc.setQueriesData<Booking[]>({ queryKey: ['admin', 'bookings', 'calendar'] }, (old) => old?.map((x) => (x.id === saved.id ? saved : x)))
          drop()
        },
        onError: drop, // snaps back to where the server has it
      },
    )
  }

  // ── Select empty days to book ──
  function dayAt(e: React.PointerEvent, track: HTMLElement) {
    return Math.min(span - 1, Math.max(0, Math.floor((e.clientX - track.getBoundingClientRect().left) / W)))
  }
  function onTrackDown(e: React.PointerEvent<HTMLDivElement>, room: Room) {
    if (!canSelect || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setPopup(null)
    const d = dayAt(e, e.currentTarget)
    setSel({ roomId: room.id, a: d, b: d })
  }
  function onTrackMove(e: React.PointerEvent<HTMLDivElement>) {
    if (sel) setSel({ ...sel, b: dayAt(e, e.currentTarget) })
  }
  function onTrackUp() {
    if (!sel) return
    const lo = Math.min(sel.a, sel.b), hi = Math.max(sel.a, sel.b)
    setQuick({ roomId: sel.roomId, start: addDays(start, lo), end: addDays(start, hi + 1) })
    setSel(null)
  }

  // ── Window stats ──
  const occupancy = useMemo(() => {
    const live = rooms.filter((r) => r.availability !== 'out_of_order' && r.availability !== 'out_of_service')
    let nights = 0
    for (const b of bookings) {
      if (b.status === 'pending') continue
      const s = b.start_date > start ? b.start_date : start
      const e = b.end_date < end ? b.end_date : end
      nights += Math.max(0, diffDays(s, e))
    }
    const total = live.length * span
    return total ? Math.round((nights / total) * 100) : 0
  }, [rooms, bookings, start, end, span])

  const days = Array.from({ length: span }, (_, i) => addDays(start, i))
  const todayIdx = diffDays(start, today)
  const width = ROOM_W + span * W
  const loading = roomsLoading || bookingsLoading

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">Occupancy</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">Room Calendar</h1>
          <p className="text-xs text-white/40 mt-1" data-testid="tc-range">
            {fmt(start, { day: 'numeric', month: 'short' })} – {fmt(addDays(end, -1), { day: 'numeric', month: 'short', year: 'numeric' })}
            {' · '}{occupancy}% occupied{isFetching && !loading ? ' · refreshing…' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 glass px-1.5 py-1.5 rounded-xl">
            <button aria-label="Earlier" onClick={() => setStart(addDays(start, -7))} className="px-2.5 py-1 rounded-lg text-white/60 hover:bg-white/[0.08]">←</button>
            <button onClick={() => setStart(addDays(today, -2))} className="px-2.5 py-1 rounded-lg text-xs font-medium text-white/70 hover:bg-white/[0.08]">Today</button>
            <button aria-label="Later" onClick={() => setStart(addDays(start, 7))} className="px-2.5 py-1 rounded-lg text-white/60 hover:bg-white/[0.08]">→</button>
            <input type="date" aria-label="Go to date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)}
              className="ml-1 bg-transparent text-xs text-white/60 [color-scheme:dark] focus:outline-none" />
          </div>
          <div className="flex items-center gap-1 glass px-1.5 py-1.5 rounded-xl" role="tablist" aria-label="Days shown">
            {SPANS.map((s, i) => (
              <button key={s.days} role="tab" aria-selected={spanIdx === i} onClick={() => setSpanIdx(i)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${spanIdx === i ? 'bg-primary/80 text-white' : 'text-white/50 hover:text-white/80'}`}>
                {s.days} days
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-white/45">
        {LEGEND.map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-sm border" style={{ background: STATUS_COLOR[s].bg, borderColor: STATUS_COLOR[s].border }} />
            {BOOKING_STATUS_LABEL[s]}
          </span>
        ))}
        <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-red-400" />Needs cleaning</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm tc-ooo" />Out of order / blocked</span>
        {(canEdit || canSelect) && (
          <span className="text-white/30">
            {canEdit ? 'Drag a booking to move it, drag its ends to change dates. ' : ''}
            {canCreate && canBlock ? 'Drag across empty days to book or block a room.'
              : canCreate ? 'Drag across empty days to book.' : canBlock ? 'Drag across empty days to block a room.' : ''}
          </span>
        )}
      </div>

      {/* Chart */}
      {loading ? (
        <div className="glass rounded-2xl h-96 animate-pulse" />
      ) : rooms.length === 0 ? (
        <div className="glass rounded-2xl py-20 text-center text-sm text-white/30">No rooms yet.</div>
      ) : (
        <div ref={scroller} className="glass rounded-2xl overflow-auto max-h-[calc(100vh-15rem)] w-fit max-w-full select-none" data-testid="tape-chart">
          <div className="relative" style={{ width }}>
            {/* Day header */}
            <div className="sticky top-0 z-30 flex bg-[#101010]/95 backdrop-blur border-b border-white/[0.08]" style={{ height: HEAD_H }}>
              <div className="sticky left-0 z-10 shrink-0 bg-[#101010] border-r border-white/[0.08] px-3 flex items-end pb-2 text-[10px] uppercase tracking-widest text-white/30"
                style={{ width: ROOM_W }}>Room</div>
              {days.map((d, i) => {
                const dow = new Date(toUtc(d)).getUTCDay()
                const first = d.endsWith('-01') || i === 0
                return (
                  <div key={d} className={`shrink-0 flex flex-col items-center justify-end pb-1.5 border-r border-white/[0.04] ${i === todayIdx ? 'bg-primary/15' : dow === 5 || dow === 6 ? 'bg-white/[0.025]' : ''}`}
                    style={{ width: W }}>
                    {first && W >= 40 && <span className="text-[9px] text-white/35 uppercase">{fmt(d, { month: 'short' })}</span>}
                    {W >= 40 && <span className="text-[9px] text-white/30">{fmt(d, { weekday: 'short' })}</span>}
                    <span className={`text-xs font-semibold ${i === todayIdx ? 'text-white' : 'text-white/60'}`}>{Number(d.slice(8))}</span>
                  </div>
                )
              })}
            </div>

            {/* Rows */}
            {rooms.map((room) => {
              const out = room.availability && room.availability !== 'in_service'
              const rowBookings = bookings.filter((b) => placeOf(b).roomId === room.id)
              const rowBlocks = blocks.filter((k) => k.room_id === room.id)
              return (
                <div key={room.id} className="flex border-b border-white/[0.05]" style={{ height: ROW_H }} data-testid={`tc-row-${room.room_number}`}>
                  {/* Room label */}
                  <div className="sticky left-0 z-20 shrink-0 bg-[#0d0d0d] border-r border-white/[0.08] px-3 flex items-center gap-2" style={{ width: ROOM_W }}>
                    <span className="w-1.5 h-6 rounded-full shrink-0" style={{ background: roomTypeColor(room.type) }} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white leading-none">{room.room_number}</p>
                      <p className="text-[10px] text-white/35 mt-0.5 truncate">{roomTypeLabel(room.type)}</p>
                    </div>
                    {out ? (
                      <span className="ml-auto text-[9px] font-semibold px-1.5 py-px rounded border bg-red-500/10 text-red-300 border-red-500/25" title={room.availability_reason ?? ''}>OOO</span>
                    ) : room.hk_status && !isReady(room.hk_status) && (
                      <span className={`ml-auto text-[9px] font-semibold px-1.5 py-px rounded border ${HK_STATUS_BADGE[room.hk_status]}`}>{HK_STATUS_LABEL[room.hk_status]}</span>
                    )}
                  </div>

                  {/* Track */}
                  <div className={`relative shrink-0 ${canSelect ? 'cursor-cell' : ''}`} style={{ width: span * W }}
                    onPointerDown={(e) => onTrackDown(e, room)} onPointerMove={onTrackMove} onPointerUp={onTrackUp}
                    data-testid={`tc-track-${room.room_number}`}>
                    {/* Day cells */}
                    <div className="absolute inset-0 flex pointer-events-none">
                      {days.map((d, i) => {
                        const dow = new Date(toUtc(d)).getUTCDay()
                        return <div key={d} className={`shrink-0 h-full border-r border-white/[0.04] ${i === todayIdx ? 'bg-primary/[0.08]' : dow === 5 || dow === 6 ? 'bg-white/[0.02]' : ''}`} style={{ width: W }} />
                      })}
                    </div>

                    {/* Out of order from today on (it's the room's current state) */}
                    {out && todayIdx < span && (
                      <div className="absolute inset-y-0 right-0 tc-ooo flex items-center px-2 pointer-events-none"
                        style={{ left: Math.max(0, todayIdx) * W }} data-testid="tc-ooo">
                        <span className="text-[10px] font-semibold text-red-200/80 truncate">
                          {AVAILABILITY_LABEL[room.availability!]}{room.availability_reason ? ` · ${room.availability_reason}` : ''}
                        </span>
                      </div>
                    )}

                    {/* Needs cleaning today */}
                    {!out && room.hk_status && !isReady(room.hk_status) && todayIdx >= 0 && todayIdx < span && (
                      <span className="absolute top-1 w-2 h-2 rounded-full bg-red-400 pointer-events-none" style={{ left: todayIdx * W + 4 }}
                        title={`Room is ${HK_STATUS_LABEL[room.hk_status].toLowerCase()}`} />
                    )}

                    {/* Planned blocks */}
                    {rowBlocks.map((k) => {
                      const a = diffDays(start, k.start_date), z = diffDays(start, k.end_date)
                      if (z <= 0 || a >= span) return null
                      const left = Math.max(0, (a + 0.5) * W)
                      const right = Math.min(span * W, (z + 0.5) * W)
                      return (
                        <div key={`k${k.id}`} role="button" tabIndex={0} data-testid={`tc-block-${k.id}`}
                          aria-label={`Blocked: ${k.reason}, ${k.start_date} to ${k.end_date}`}
                          title={`${AVAILABILITY_LABEL[k.kind]} · ${k.reason}`}
                          className="absolute top-1.5 bottom-1.5 z-10 rounded-lg border border-red-500/40 tc-ooo flex items-center overflow-hidden cursor-pointer"
                          style={{ left, width: Math.max(6, right - left - 2) }}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => { setPopup(null); setBlockPopup({ block: k, x: e.clientX, y: e.clientY }) }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { const r = e.currentTarget.getBoundingClientRect(); setBlockPopup({ block: k, x: r.left + 20, y: r.bottom }) } }}>
                          <span className="px-2.5 text-[10px] font-semibold text-red-200/90 truncate pointer-events-none">
                            {a < 0 ? '‹ ' : ''}{k.reason}
                          </span>
                        </div>
                      )
                    })}

                    {/* New booking selection */}
                    {sel && sel.roomId === room.id && (
                      <div className="absolute top-1.5 bottom-1.5 rounded-lg border-2 border-dashed border-primary/70 bg-primary/15 pointer-events-none"
                        style={{ left: (Math.min(sel.a, sel.b) + 0.5) * W, width: (Math.abs(sel.a - sel.b) + 1) * W }} />
                    )}

                    {/* Bookings */}
                    {rowBookings.map((b) => {
                      const p = placeOf(b)
                      const a = diffDays(start, p.start), z = diffDays(start, p.end)
                      if (z <= 0 || a >= span) return null
                      const left = Math.max(0, (a + 0.5) * W)
                      const right = Math.min(span * W, (z + 0.5) * W)
                      const rights = dragRights(b, canEdit)
                      const dragging = drag?.id === b.id && drag.moved
                      const saving = !!pending[b.id]
                      const clash = (dragging || saving) && overlaps(b, p)
                      const c = STATUS_COLOR[b.status]
                      const nights = diffDays(p.start, p.end)
                      return (
                        <div key={b.id} role="button" tabIndex={0} data-testid={`tc-bar-${b.id}`}
                          aria-label={`${b.guest_name}, ${BOOKING_STATUS_LABEL[b.status]}, ${p.start} to ${p.end}`}
                          title={`${b.guest_name} · ${nights} night${nights === 1 ? '' : 's'}${clash ? ` · ${clash}` : ''}`}
                          className={`absolute top-1.5 bottom-1.5 rounded-lg border flex items-center overflow-hidden text-[11px] font-medium transition-shadow
                            ${rights.move ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
                            ${dragging ? 'z-20 shadow-2xl ring-2 ring-white/40' : 'z-10'} ${saving ? 'opacity-70 animate-pulse' : ''}
                            ${clash ? '!border-red-500 ring-2 ring-red-500/60' : ''}`}
                          style={{ left, width: Math.max(6, right - left - 2), background: c.bg, borderColor: c.border, color: c.text }}
                          onPointerDown={(e) => onBarDown(e, b, 'move')}
                          onPointerMove={(e) => onBarMove(e, b)}
                          onPointerUp={(e) => onBarUp(e, b)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { const r = e.currentTarget.getBoundingClientRect(); setPopup({ booking: b, x: r.left + 20, y: r.bottom }) } }}>
                          {rights.start && a >= 0 && (
                            <span className="absolute left-0 inset-y-0 w-2 cursor-ew-resize hover:bg-white/20" data-testid="tc-handle-start"
                              onPointerDown={(e) => onBarDown(e, b, 'start')} onPointerMove={(e) => onBarMove(e, b)} onPointerUp={(e) => onBarUp(e, b)} />
                          )}
                          <span className="px-2.5 truncate pointer-events-none">
                            {a < 0 ? '‹ ' : ''}{b.guest_name}{W >= 40 && nights > 1 ? <span className="opacity-60"> · {nights}n</span> : null}
                          </span>
                          {rights.end && z <= span && (
                            <span className="absolute right-0 inset-y-0 w-2 cursor-ew-resize hover:bg-white/20" data-testid="tc-handle-end"
                              onPointerDown={(e) => onBarDown(e, b, 'end')} onPointerMove={(e) => onBarMove(e, b)} onPointerUp={(e) => onBarUp(e, b)} />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}

            {/* Today line */}
            {todayIdx >= 0 && todayIdx < span && (
              <div className="absolute w-px bg-primary/70 pointer-events-none z-20" style={{ left: ROOM_W + (todayIdx + 0.5) * W, top: HEAD_H, bottom: 0 }} />
            )}
          </div>
        </div>
      )}

      {/* Booking details */}
      {popup && (
        <div className="fixed inset-0 z-40" onPointerDown={() => setPopup(null)}>
          <div role="dialog" aria-label="Booking details" className="absolute glass rounded-xl p-4 w-64 bg-[#121212] shadow-2xl space-y-2"
            style={{ left: Math.min(popup.x, window.innerWidth - 272), top: Math.min(popup.y + 8, window.innerHeight - 200) }}
            onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-semibold text-white">{popup.booking.guest_name}</p>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${BOOKING_STATUS_BADGE[popup.booking.status]}`}>
                {BOOKING_STATUS_LABEL[popup.booking.status]}
              </span>
            </div>
            <p className="text-xs text-white/50">
              Room {rooms.find((r) => r.id === popup.booking.room_id)?.room_number ?? popup.booking.room_id} · #{popup.booking.id}
            </p>
            <p className="text-xs text-white/70">
              {fmt(popup.booking.start_date, { weekday: 'short', day: 'numeric', month: 'short' })} → {fmt(popup.booking.end_date, { weekday: 'short', day: 'numeric', month: 'short' })}
              {' · '}{diffDays(popup.booking.start_date, popup.booking.end_date)} nights
            </p>
            {popup.booking.guest_phone && <p className="text-xs text-white/50">{popup.booking.guest_phone}</p>}
            {!dragRights(popup.booking, canEdit).end && canEdit && (
              <p className="text-[10px] text-white/30">This stay is over, so it can't be moved.</p>
            )}
          </div>
        </div>
      )}

      {/* Block details */}
      {blockPopup && (
        <div className="fixed inset-0 z-40" onPointerDown={() => setBlockPopup(null)}>
          <div role="dialog" aria-label="Block details" className="absolute glass rounded-xl p-4 w-64 bg-[#121212] shadow-2xl space-y-2"
            style={{ left: Math.min(blockPopup.x, window.innerWidth - 272), top: Math.min(blockPopup.y + 8, window.innerHeight - 220) }}
            onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm font-semibold text-white">{blockPopup.block.reason}</p>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-red-500/10 text-red-300 border-red-500/25 shrink-0">
                {AVAILABILITY_LABEL[blockPopup.block.kind]}
              </span>
            </div>
            <p className="text-xs text-white/50">Room {blockPopup.block.room_number}</p>
            <p className="text-xs text-white/70">
              {fmt(blockPopup.block.start_date, { weekday: 'short', day: 'numeric', month: 'short' })} → back {fmt(blockPopup.block.end_date, { weekday: 'short', day: 'numeric', month: 'short' })}
            </p>
            {blockPopup.block.created_by_name && <p className="text-[10px] text-white/35">Added by {blockPopup.block.created_by_name}</p>}
            {blockPopup.error && <p className="text-xs text-red-400" role="alert">{blockPopup.error}</p>}
            {canBlock && (
              <button onClick={() => removeBlock(blockPopup.block)} disabled={blockChange.isPending}
                className="w-full mt-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-red-300 border border-red-500/30 hover:bg-red-500/10 disabled:opacity-50">
                {blockChange.isPending ? 'Removing…' : 'Remove block'}
              </button>
            )}
          </div>
        </div>
      )}

      {quick && <NewOnChart rooms={rooms} initial={quick} canBook={canCreate} canBlock={canBlock} onClose={() => setQuick(null)} />}
    </div>
  )
}
