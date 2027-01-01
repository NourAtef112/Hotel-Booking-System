import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import CustomSelect from '../../components/CustomSelect'
import DatePicker from '../../components/DatePicker'
import { Button, EmptyState, ErrorState, Field, Modal, Skeleton, inputClass } from '../../components/ui'
import { useAuth } from '../../contexts/AuthContext'
import { useAdminRooms, useTicketChange, useTickets } from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import { fmtWhen } from '../../lib/audit'
import { TASK_STATUS_LABEL, TICKET_PRIORITY_LABEL, roomTypeLabel } from '../../lib/constants'
import { addDays, fmtDay, isoDay } from '../../lib/dates'
import type { BlockDates, Ticket, TicketList, TicketPriority } from '../../types/maintenance'

const PRIORITIES = (['urgent', 'high', 'normal', 'low'] as const).map((value) => ({ value, label: TICKET_PRIORITY_LABEL[value] }))
const PRIORITY_CLASS: Record<TicketPriority, string> = {
  urgent: 'text-red-300 bg-red-500/15 border-red-500/30',
  high: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
  normal: 'text-sky-300 bg-sky-500/10 border-sky-500/25',
  low: 'text-white/50 bg-white/[0.04] border-white/[0.10]',
}
const isOpen = (t: Ticket) => t.status === 'open' || t.status === 'in_progress'

function BlockFields({ value, onChange }: { value: BlockDates; onChange: (v: BlockDates) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Closed from">
        <DatePicker ariaLabel="Closed from" clearable={false} min={isoDay(new Date())} value={value.start_date}
          onChange={(start_date) => onChange({ start_date, end_date: value.end_date > start_date ? value.end_date : addDays(start_date, 1) })} />
      </Field>
      <Field label="Open again on">
        <DatePicker ariaLabel="Open again on" clearable={false} min={addDays(value.start_date, 1)} value={value.end_date}
          onChange={(end_date) => onChange({ ...value, end_date })} />
      </Field>
    </div>
  )
}

const oneNight = (): BlockDates => ({ start_date: isoDay(new Date()), end_date: addDays(isoDay(new Date()), 1) })

function ReportDialog({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { can } = useAuth()
  const { data: rooms = [] } = useAdminRooms()
  const change = useTicketChange()
  const [room, setRoom] = useState(roomId)
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [priority, setPriority] = useState<TicketPriority>('normal')
  const [block, setBlock] = useState<BlockDates | null>(null)
  const ready = !!room && !!title.trim()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!ready || change.isPending) return
    change.mutate({
      do: 'create',
      data: { room_id: Number(room), title: title.trim(), details: details.trim() || undefined, priority, block: block ?? undefined },
    }, { onSuccess: onClose })
  }

  return (
    <Modal title="Report a problem" sub="Maintenance is told straight away" onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>Cancel</Button>
      <Button className="flex-1" look="primary" type="submit" form="ticket-form" disabled={!ready || change.isPending}>
        {change.isPending ? 'Saving…' : 'Report'}
      </Button>
    </>}>
      <form id="ticket-form" className="space-y-4" onSubmit={submit}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Room">
            <CustomSelect ariaLabel="Room" value={room} onChange={setRoom} placeholder="Choose…"
              options={rooms.map((r) => ({ value: String(r.id), label: `${r.room_number} · ${roomTypeLabel(r.type)}` }))} />
          </Field>
          <Field label="Priority">
            <CustomSelect ariaLabel="Priority" value={priority} onChange={(v) => setPriority(v as TicketPriority)} options={PRIORITIES} />
          </Field>
        </div>
        <Field label="What is broken">
          <input className={inputClass} value={title} maxLength={120} aria-label="What is broken" placeholder="AC not cooling"
            onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Details">
          <textarea className={inputClass} rows={3} value={details} maxLength={2000} aria-label="Details" placeholder="Optional"
            onChange={(e) => setDetails(e.target.value)} />
        </Field>
        {can('rooms.availability') && (
          <label className="flex items-center gap-2.5 text-sm text-white/70">
            <input type="checkbox" className="w-4 h-4 accent-primary" checked={!!block} onChange={(e) => setBlock(e.target.checked ? oneNight() : null)} />
            Close the room for this repair
          </label>
        )}
        {block && <BlockFields value={block} onChange={setBlock} />}
        {change.isError && <ErrorState>{getErrorMessage(change.error)}</ErrorState>}
      </form>
    </Modal>
  )
}

function FinishDialog({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const change = useTicketChange()
  const closed = !!ticket.block && !ticket.block.ended
  const [resolution, setResolution] = useState('')
  const [openRoom, setOpenRoom] = useState(closed)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    change.mutate({ do: 'update', id: ticket.id, data: { status: 'done', resolution: resolution.trim(), open_room: openRoom } }, { onSuccess: onClose })
  }
  return (
    <Modal title="Finish repair" sub={`Room ${ticket.room_number} · ${ticket.title}`} onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>Cancel</Button>
      <Button className="flex-1" look="primary" type="submit" form="finish-form" disabled={change.isPending}>Finish</Button>
    </>}>
      <form id="finish-form" className="space-y-4" onSubmit={submit}>
        <Field label="What was done">
          <textarea className={inputClass} rows={3} value={resolution} maxLength={500} aria-label="What was done" placeholder="Optional"
            onChange={(e) => setResolution(e.target.value)} />
        </Field>
        {closed && (
          <label className="flex items-center gap-2.5 text-sm text-white/70">
            <input type="checkbox" className="w-4 h-4 accent-primary" checked={openRoom} onChange={(e) => setOpenRoom(e.target.checked)} />
            Open the room again now
          </label>
        )}
        {change.isError && <ErrorState>{getErrorMessage(change.error)}</ErrorState>}
      </form>
    </Modal>
  )
}

function CloseDialog({ ticket, onClose }: { ticket: Ticket; onClose: () => void }) {
  const change = useTicketChange()
  const [dates, setDates] = useState(oneNight)
  return (
    <Modal title={`Close room ${ticket.room_number}`} sub="It can't be booked on these days" onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>Cancel</Button>
      <Button className="flex-1" look="danger" disabled={change.isPending}
        onClick={() => change.mutate({ do: 'close', id: ticket.id, data: dates }, { onSuccess: onClose })}>Close room</Button>
    </>}>
      <div className="space-y-4">
        <BlockFields value={dates} onChange={setDates} />
        {change.isError && <ErrorState>{getErrorMessage(change.error)}</ErrorState>}
      </div>
    </Modal>
  )
}

function TicketCard({ ticket: t, staff, marked }: { ticket: Ticket; staff: TicketList['staff']; marked: boolean }) {
  const { can } = useAuth()
  const manage = can('maintenance.manage')
  const change = useTicketChange()
  const [dialog, setDialog] = useState<'finish' | 'close' | null>(null)
  const busy = change.isPending
  const set = (data: Parameters<typeof change.mutate>[0] & { do: 'update' }) => change.mutate(data)
  // Someone who left the team can still be the one it is given to.
  const people = [{ value: '', label: 'Nobody yet' }, ...staff.map((s) => ({ value: String(s.id), label: s.name }))]
  if (t.assigned_to && !staff.some((s) => s.id === t.assigned_to)) people.push({ value: String(t.assigned_to), label: t.assigned_to_name ?? '—' })

  return (
    <article data-testid={`ticket-${t.id}`} className={`glass rounded-2xl p-5 space-y-3 ${marked ? 'ring-2 ring-primary/60' : ''}`}
      ref={(el) => { if (marked) el?.scrollIntoView({ block: 'nearest' }) }}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-white/40">Room {t.room_number} · #{t.id}</p>
          <h2 className="text-base font-semibold text-white break-words">{t.title}</h2>
        </div>
        <span className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${PRIORITY_CLASS[t.priority]}`}>
          {TICKET_PRIORITY_LABEL[t.priority]}
        </span>
      </header>
      {t.details && <p className="text-sm text-white/60 whitespace-pre-wrap break-words">{t.details}</p>}
      <div className="flex flex-wrap gap-1.5 text-[11px] font-medium">
        <span className={`px-2 py-0.5 rounded-md ${t.status === 'in_progress' ? 'bg-amber-500/15 text-amber-300' : t.status === 'done' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-white/[0.06] text-white/60'}`}>
          {TASK_STATUS_LABEL[t.status]}
        </span>
        {t.block && !t.block.ended && (
          <span className="px-2 py-0.5 rounded-md bg-red-500/15 text-red-300">
            Room closed {fmtDay(t.block.start_date)} – {fmtDay(t.block.end_date)}
          </span>
        )}
        {(!manage || !isOpen(t)) && t.assigned_to_name && <span className="px-2 py-0.5 text-white/50">Given to {t.assigned_to_name}</span>}
      </div>
      {t.resolution && <p className="text-sm text-white/70"><span className="text-white/40">Done:</span> {t.resolution}</p>}

      {manage && (
        <div className="flex flex-wrap items-center gap-2">
          {isOpen(t) ? <>
            {t.status === 'open' && <Button small disabled={busy} onClick={() => set({ do: 'update', id: t.id, data: { status: 'in_progress' } })}>Start</Button>}
            <Button small look="primary" disabled={busy} onClick={() => setDialog('finish')}>Finish…</Button>
            {can('rooms.availability') && (!t.block || t.block.ended) && <Button small onClick={() => setDialog('close')}>Close room…</Button>}
            <CustomSelect ariaLabel="Given to" size="sm" className="w-40" disabled={busy} value={String(t.assigned_to ?? '')} options={people}
              onChange={(v) => set({ do: 'update', id: t.id, data: { assigned_to: v ? Number(v) : null } })} />
            <CustomSelect ariaLabel="Priority" size="sm" className="w-28" disabled={busy} value={t.priority} options={PRIORITIES}
              onChange={(v) => set({ do: 'update', id: t.id, data: { priority: v as TicketPriority } })} />
            <Button small disabled={busy} onClick={() => set({ do: 'update', id: t.id, data: { status: 'cancelled' } })}>Not needed</Button>
          </> : <Button small disabled={busy} onClick={() => set({ do: 'update', id: t.id, data: { status: 'open' } })}>Reopen</Button>}
        </div>
      )}
      {change.isError && <ErrorState>{getErrorMessage(change.error)}</ErrorState>}
      <p className="text-[11px] text-white/35">
        Reported {fmtWhen(t.created_at)}{t.created_by_name ? ` by ${t.created_by_name}` : ''}
        {t.completed_at && ` · ${TASK_STATUS_LABEL[t.status]} ${fmtWhen(t.completed_at)}${t.completed_by_name ? ` by ${t.completed_by_name}` : ''}`}
      </p>
      {dialog === 'finish' && <FinishDialog ticket={t} onClose={() => setDialog(null)} />}
      {dialog === 'close' && <CloseDialog ticket={t} onClose={() => setDialog(null)} />}
    </article>
  )
}

/** Links: ?report=<room id> opens the form, ?open=<ticket id> marks a ticket. */
export default function Maintenance() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const marked = Number(params.get('open')) || null
  const [view, setView] = useState<'open' | 'done'>('open')
  const [report, setReport] = useState<string | null>(null)
  const { data, isLoading, isError, error, refetch } = useTickets(view)
  // A linked ticket that is already finished is on the other list.
  const other = useTickets('done', marked != null)
  const elsewhere = marked != null && !!data && !data.items.some((t) => t.id === marked) && !!other.data?.items.some((t) => t.id === marked)

  useEffect(() => { if (elsewhere) setView('done') }, [elsewhere])
  useEffect(() => {
    const room = params.get('report')
    if (room === null) return
    setReport(room)
    setParams((p) => { p.delete('report'); return p }, { replace: true })
  }, [params, setParams])

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">Operations</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">Maintenance</h1>
        </div>
        {can('maintenance.report') && <Button look="primary" onClick={() => setReport('')}>Report a problem</Button>}
      </div>

      <div className="flex gap-2" role="group" aria-label="Which tickets">
        {(['open', 'done'] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v}
            onClick={() => { setView(v); setParams((p) => { p.delete('open'); return p }, { replace: true }) }}
            className={`min-h-[2.25rem] px-3.5 rounded-full text-xs font-medium border transition-all ${
              view === v ? 'bg-primary/20 text-white border-primary/40' : 'text-white/50 border-white/[0.08] hover:text-white/80'}`}>
            {v === 'open' ? 'To fix' : 'Finished'} {data && <span className="text-white/50">{data[v]}</span>}
          </button>
        ))}
      </div>

      {isError && <ErrorState onRetry={() => refetch()}>{getErrorMessage(error, 'Could not load the tickets.')}</ErrorState>}
      {isLoading && <div className="grid md:grid-cols-2 gap-4"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>}
      {data && data.items.length === 0 && <EmptyState>{view === 'open' ? 'Nothing to repair.' : 'No finished repairs yet.'}</EmptyState>}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {data.items.map((t) => <TicketCard key={t.id} ticket={t} staff={data.staff} marked={t.id === marked} />)}
        </div>
      )}
      {report !== null && <ReportDialog roomId={report} onClose={() => setReport(null)} />}
    </div>
  )
}
