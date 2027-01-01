import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import CustomSelect from '../../components/CustomSelect'
import { useAuth } from '../../contexts/AuthContext'
import { useHousekeepingBoard, useHousekeepingChange } from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import {
  AVAILABILITY_LABEL, HK_STATUSES, HK_STATUS_ACTION, HK_STATUS_BADGE, HK_STATUS_LABEL, TASK_KIND_LABEL,
  TASK_STATUS_LABEL, isReady, roomTypeLabel, roomTypeText,
} from '../../lib/constants'
import type { HKStatus, RoomAvailability } from '../../types/admin'
import type { BoardRoom, HKTask, HousekeepingBoard } from '../../types/housekeeping'
import { ARROW, locale, tr } from '../../lib/i18n'

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Filter = '' | HKStatus | 'out' | 'mine'

const OPEN = (t: HKTask) => t.status === 'open' || t.status === 'in_progress'

/** Lower is more urgent: a guest arriving to a room that isn't ready comes first. */
/** Not sellable today: switched out of service by hand, or inside a planned block. */
const isOut = (r: BoardRoom) => r.availability !== 'in_service' || !!r.block_today
const fmtDay = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString(locale('en-GB'), { timeZone: 'UTC', day: 'numeric', month: 'short' })

function urgency(r: BoardRoom): number {
  if (isOut(r)) return 9
  const order: Record<HKStatus, number> = { dirty: 2, pickup: 3, clean: 5, inspected: 6 }
  return (r.arrival_today && !isReady(r.hk_status) ? 0 : order[r.hk_status]) + (r.tasks.some(OPEN) ? 0 : 0.5)
}

function fmtTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleTimeString(locale('en-GB'), { hour: '2-digit', minute: '2-digit' }) : ''
}

const BTN = 'min-h-[2.5rem] px-3 rounded-xl text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed'
const GHOST = `${BTN} text-white/70 bg-white/[0.05] border-white/[0.10] hover:bg-white/[0.10]`
const FIELD = 'w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 transition-all'
const assignees = (staff: HousekeepingBoard['staff']) => [{ value: '', label: tr('Unassigned') }, ...staff.map((s) => ({ value: String(s.id), label: s.name }))]

// ─── Task row ─────────────────────────────────────────────────────────────────

function TaskRow({ task, staff, canUpdate }: { task: HKTask; staff: HousekeepingBoard['staff']; canUpdate: boolean }) {
  const change = useHousekeepingChange()
  const busy = change.isPending
  const open = OPEN(task)
  const set = (data: Parameters<typeof change.mutate>[0]) => change.mutate(data)

  return (
    <li className={`rounded-xl border px-3 py-2.5 ${open ? 'border-white/[0.10] bg-white/[0.03]' : 'border-transparent'}`}
      data-testid={`task-${task.id}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className={`font-semibold ${open ? 'text-white/85' : 'text-white/35 line-through'}`}>{TASK_KIND_LABEL[task.kind]}</span>
        <span className={`text-[10px] px-1.5 py-0.5 rounded-md ${task.status === 'in_progress' ? 'bg-amber-500/15 text-amber-300' : 'text-white/35'}`}>
          {TASK_STATUS_LABEL[task.status]}
        </span>
        {task.status === 'done' && task.completed_by_name && (
          <span className="text-white/30">{tr('by {0} · {1}', task.completed_by_name, fmtTime(task.completed_at))}</span>
        )}
        {open && task.assigned_to_name && <span className="text-white/45">{ARROW} {task.assigned_to_name}</span>}
      </div>
      {task.notes && <p className="text-[11px] text-white/45 mt-1">{task.notes}</p>}
      {open && canUpdate && (
        <div className="flex flex-wrap gap-2 mt-2">
          {task.status === 'open' && (
            <button disabled={busy} className={GHOST} onClick={() => set({ kind: 'task', id: task.id, data: { status: 'in_progress' } })}>
              {tr('Start')}
            </button>
          )}
          <button disabled={busy}
            className={`${BTN} text-emerald-300 bg-emerald-500/10 border-emerald-500/25 hover:bg-emerald-500/20`}
            onClick={() => set({ kind: 'task', id: task.id, data: { status: 'done' } })}>
            {task.kind === 'inspection' ? tr('Passed') : tr('Done')}
          </button>
          <CustomSelect ariaLabel={tr('Assign to')} size="sm" className="w-36 h-10" disabled={busy}
            value={String(task.assigned_to ?? '')} options={assignees(staff)}
            onChange={(v) => set({ kind: 'task', id: task.id, data: { assigned_to: v ? Number(v) : null } })} />
          {(task.kind === 'pickup' || task.kind === 'inspection') && (
            <button disabled={busy} className={`${BTN} text-white/40 border-transparent hover:text-red-300`}
              onClick={() => set({ kind: 'task', id: task.id, data: { status: 'cancelled' } })}>
              {tr('Cancel')}
            </button>
          )}
        </div>
      )}
    </li>
  )
}

// ─── Room card ────────────────────────────────────────────────────────────────

function RoomCard({ room, staff }: { room: BoardRoom; staff: HousekeepingBoard['staff'] }) {
  const { can } = useAuth()
  const canUpdate = can('housekeeping.update')
  const canBlock = can('rooms.availability')
  const canReport = can('maintenance.report')
  const change = useHousekeepingChange()
  const busy = change.isPending
  const [panel, setPanel] = useState<'none' | 'task' | 'block'>('none')
  const [taskKind, setTaskKind] = useState<'pickup' | 'inspection'>('pickup')
  const [taskNotes, setTaskNotes] = useState('')
  const [taskAssignee, setTaskAssignee] = useState('')
  const [blockKind, setBlockKind] = useState<RoomAvailability>('out_of_order')
  const [reason, setReason] = useState('')

  const out = room.availability !== 'in_service'
  const blocked = room.block_today
  const tasks = [...room.tasks].sort((a, b) => Number(OPEN(b)) - Number(OPEN(a)))

  const done = () => { setPanel('none'); setTaskNotes(''); setTaskAssignee(''); setReason('') }
  const submitTask = () => change.mutate(
    { kind: 'newTask', data: { room_id: room.id, kind: taskKind, notes: taskNotes.trim() || undefined, assigned_to: taskAssignee ? Number(taskAssignee) : null } },
    { onSuccess: done },
  )
  const submitBlock = () => change.mutate(
    { kind: 'availability', roomId: room.id, availability: blockKind, reason: reason.trim() },
    { onSuccess: done },
  )

  return (
    <article className={`glass rounded-2xl p-4 space-y-3 ${out || blocked ? 'opacity-80' : ''}`} data-testid={`hk-room-${room.room_number}`}>
      {/* Head */}
      <header className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <h2 className="text-xl font-semibold text-white leading-none">{room.room_number}</h2>
            <span className="text-[11px] font-medium" style={{ color: roomTypeText(room.type) }}>{roomTypeLabel(room.type)}</span>
          </div>
          <p className="text-xs text-white/45 mt-1 truncate">
            {room.occupied ? <>{tr('Occupied · {0}', room.guest_name)}</> : tr('Vacant')}
          </p>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${HK_STATUS_BADGE[room.hk_status]}`}
          data-testid="hk-status">
          {HK_STATUS_LABEL[room.hk_status]}
        </span>
      </header>

      {/* Flags */}
      {(room.arrival_today || room.departure_today || out || blocked) && (
        <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
          {room.arrival_today && (
            <span className={`px-2 py-0.5 rounded-md ${isReady(room.hk_status) ? 'bg-sky-500/10 text-sky-300' : 'bg-red-500/15 text-red-300'}`}>
              {isReady(room.hk_status) ? tr('Arrival today') : tr('Arrival today · clean first')}
            </span>
          )}
          {room.departure_today && <span className="px-2 py-0.5 rounded-md bg-white/[0.06] text-white/60">{tr('Due out today')}</span>}
          {out && (
            <span className="px-2 py-0.5 rounded-md bg-red-500/15 text-red-300" data-testid="hk-out">
              {AVAILABILITY_LABEL[room.availability]}{room.availability_reason ? ` · ${room.availability_reason}` : ''}
            </span>
          )}
          {blocked && (
            <span className="px-2 py-0.5 rounded-md bg-red-500/15 text-red-300" data-testid="hk-blocked">
              {tr('Blocked until {0} · {1}', fmtDay(blocked.end_date), blocked.reason)}
            </span>
          )}
        </div>
      )}

      {/* Tasks */}
      {tasks.length > 0 && (
        <ul className="space-y-1.5">
          {tasks.map((t) => <TaskRow key={t.id} task={t} staff={staff} canUpdate={canUpdate} />)}
        </ul>
      )}

      {/* Status buttons */}
      {canUpdate && (
        <div className="grid grid-cols-3 gap-2">
          {HK_STATUSES.filter((s) => s !== room.hk_status).map((s) => (
            <button key={s} disabled={busy} className={GHOST} onClick={() => change.mutate({ kind: 'status', roomId: room.id, hk_status: s })}>
              {HK_STATUS_ACTION[s]}
            </button>
          ))}
        </div>
      )}

      {/* Secondary actions */}
      {(canUpdate || canBlock || canReport) && panel === 'none' && (
        <div className="flex flex-wrap gap-2">
          {canUpdate && <button className={`${BTN} text-white/50 border-transparent hover:text-white`} onClick={() => setPanel('task')}>{tr('+ Task')}</button>}
          {canReport && (
            <Link to={`/admin/maintenance?report=${room.id}`} className={`${BTN} inline-flex items-center text-white/50 border-transparent hover:text-white`}>{tr('Report a problem')}</Link>
          )}
          {canBlock && !out && (
            <button className={`${BTN} text-red-300/80 border-transparent hover:text-red-300`} onClick={() => setPanel('block')}>{tr('Out of order…')}</button>
          )}
          {canBlock && out && (
            <button disabled={busy} className={`${BTN} text-emerald-300 bg-emerald-500/10 border-emerald-500/25`}
              onClick={() => change.mutate({ kind: 'availability', roomId: room.id, availability: 'in_service' })}>
              {tr('Back in service')}
            </button>
          )}
        </div>
      )}

      {panel === 'task' && (
        <form className="space-y-2 rounded-xl border border-white/[0.08] p-3" aria-label={tr('New task for room {0}', room.room_number)}
          onSubmit={(e) => { e.preventDefault(); submitTask() }}>
          <div className="grid grid-cols-2 gap-2">
            <CustomSelect value={taskKind} onChange={(v) => setTaskKind(v as 'pickup' | 'inspection')} ariaLabel={tr('Task')}
              options={[{ value: 'pickup', label: tr('Pickup') }, { value: 'inspection', label: tr('Inspection') }]} />
            <CustomSelect value={taskAssignee} onChange={setTaskAssignee} options={assignees(staff)} ariaLabel={tr('Assign to')} />
          </div>
          <input className={FIELD} placeholder={tr('Note (e.g. extra towels)')} value={taskNotes} maxLength={1000}
            onChange={(e) => setTaskNotes(e.target.value)} aria-label={tr('Note')} />
          <div className="flex gap-2 justify-end">
            <button type="button" className={GHOST} onClick={done}>{tr('Cancel')}</button>
            <button type="submit" disabled={busy} className={`${BTN} text-white bg-primary/80 border-primary hover:bg-primary`}>{tr('Add task')}</button>
          </div>
        </form>
      )}

      {panel === 'block' && (
        <form className="space-y-2 rounded-xl border border-red-500/20 p-3" aria-label={tr('Take room {0} out', room.room_number)}
          onSubmit={(e) => { e.preventDefault(); submitBlock() }}>
          <CustomSelect value={blockKind} onChange={(v) => setBlockKind(v as RoomAvailability)} ariaLabel={tr('Availability')}
            options={[
              { value: 'out_of_order', label: tr('Out of order (needs repair)') },
              { value: 'out_of_service', label: tr('Out of service (not sold, still usable)') },
            ]} />
          <input className={FIELD} placeholder={tr('Reason (required)')} value={reason} maxLength={300} required
            onChange={(e) => setReason(e.target.value)} aria-label={tr('Reason')} />
          <div className="flex gap-2 justify-end">
            <button type="button" className={GHOST} onClick={done}>{tr('Cancel')}</button>
            <button type="submit" disabled={busy || !reason.trim()} className={`${BTN} text-red-200 bg-red-500/20 border-red-500/40 hover:bg-red-500/30`}>{tr('Take out')}</button>
          </div>
        </form>
      )}

      {room.hk_updated_at && (
        <p className="text-[10px] text-white/25">
          {tr('{0} since {1}{2}', HK_STATUS_LABEL[room.hk_status], fmtTime(room.hk_updated_at), room.hk_updated_by_name ? ` · ${room.hk_updated_by_name}` : '')}
        </p>
      )}
    </article>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function Housekeeping() {
  const { data, isLoading, isError, error, dataUpdatedAt, isFetching } = useHousekeepingBoard()
  const { me, can } = useAuth()
  const [filter, setFilter] = useState<Filter>('')
  const [q, setQ] = useState('')

  const rooms = useMemo(() => [...(data?.rooms ?? [])].sort((a, b) =>
    urgency(a) - urgency(b) || a.room_number.localeCompare(b.room_number, undefined, { numeric: true })), [data])

  if (isLoading) return <div className="space-y-4"><div className="glass rounded-2xl h-24 animate-pulse" /><div className="glass rounded-2xl h-72 animate-pulse" /></div>
  if (isError || !data) return <p className="text-sm text-red-400" role="alert">{getErrorMessage(error, tr('Could not load the housekeeping board.'))}</p>

  const count = (f: Filter) => rooms.filter((r) => matches(r, f)).length
  function matches(r: BoardRoom, f: Filter): boolean {
    if (f === '') return true
    if (f === 'out') return isOut(r)
    if (f === 'mine') return r.tasks.some((t) => OPEN(t) && t.assigned_to === me.id)
    return r.hk_status === f && !isOut(r)
  }
  const query = q.trim().toLowerCase()
  const shown = rooms.filter((r) => matches(r, filter) && (!query || r.room_number.toLowerCase().includes(query)))

  const chips: { value: Filter; label: string }[] = [
    { value: '', label: tr('All') },
    ...(can('housekeeping.update') ? [{ value: 'mine' as Filter, label: tr('My tasks') }] : []),
    ...HK_STATUSES.map((s) => ({ value: s as Filter, label: HK_STATUS_LABEL[s] })),
    { value: 'out', label: tr('Out of order') },
  ]
  const toClean = rooms.filter((r) => !isOut(r) && !isReady(r.hk_status)).length
  const urgent = rooms.filter((r) => r.arrival_today && !isReady(r.hk_status) && !isOut(r)).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Operations')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Housekeeping')}</h1>
          <p className="text-xs text-white/40 mt-1" data-testid="hk-summary">
            {tr('{0} to clean{1}', toClean, urgent ? tr(' · {0} before an arrival today', urgent) : '')}
          </p>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <span className="text-[11px] text-white/25 hidden sm:inline">
            {isFetching ? tr('Refreshing…') : tr('Updated {0}', fmtTime(new Date(dataUpdatedAt).toISOString()))}
          </span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr('Room…')} aria-label={tr('Search rooms')} inputMode="search"
            className="flex-1 sm:w-40 bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50" />
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="tablist" aria-label={tr('Filter rooms')}>
        {chips.map((c) => (
          <button key={c.value || 'all'} role="tab" aria-selected={filter === c.value} onClick={() => setFilter(c.value)}
            className={`shrink-0 min-h-[2.25rem] px-3.5 rounded-full text-xs font-medium border transition-all ${
              filter === c.value ? 'bg-primary/20 text-white border-primary/40' : 'text-white/50 border-white/[0.08] hover:text-white/80'
            }`}>
            {c.label} <span className="text-white/35">{count(c.value)}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="glass rounded-2xl py-16 text-center text-sm text-white/30">{tr('No rooms here.')}</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
          {shown.map((r) => <RoomCard key={r.id} room={r} staff={data.staff} />)}
        </div>
      )}
    </div>
  )
}
