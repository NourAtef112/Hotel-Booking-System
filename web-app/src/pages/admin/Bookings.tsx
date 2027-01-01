import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import CustomSelect from '../../components/CustomSelect'
import DatePicker from '../../components/DatePicker'
import ExportButton from '../../components/ExportButton'
import { exportBookingsExcel } from '../../lib/exportExcel'
import { useAdminRooms, useBookingsPage, useUpdateBookingStatus } from '../../hooks/useAdminApi'
import { useDebounced } from '../../hooks/useDebounced'
import { cairoNow, isoDay } from '../../lib/dates'
import { adminApi, getErrorMessage } from '../../lib/apiClient'
import { useNotifications } from '../../contexts/NotificationContext'
import { useCan } from '../../contexts/AuthContext'
import GuestFlags from '../../components/GuestFlags'
import {
  BOOKING_STATUS_CONFIG as STATUS_CONFIG, BOOKING_STATUS_OPTIONS as STATUS_OPTIONS, canTransition,
  roomTypeLabel,
} from '../../lib/constants'
import type { Booking, BookingQuery, BookingSort, BookingStatus } from '../../types/admin'
import { ErrorState } from '../../components/ui'
import BookingDialog from './bookings/BookingDialog'
import NewBookingDialog from './bookings/NewBookingDialog'
import { tr } from '../../lib/i18n'

// ─── Skeleton ─────────────────────────────────────────────────

function SkeletonRow() {
  return (
    <tr>
      <td className="ps-5 pe-2 py-4 w-10">
        <div className="w-3.5 h-3.5 bg-white/[0.06] rounded animate-pulse" />
      </td>
      {Array.from({ length: 7 }).map((_, i) => (
        <td key={i} className="px-5 py-4">
          <div className="h-3.5 bg-white/[0.06] rounded-full animate-pulse" style={{ width: `${55 + (i * 17) % 40}%` }} />
        </td>
      ))}
    </tr>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 15
const EXPORT_PAGE = 200

const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: 'created:desc', label: tr('Newest first') },
  { value: 'check_in:asc', label: tr('Check-in, earliest') },
  { value: 'check_in:desc', label: tr('Check-in, latest') },
  { value: 'guest:asc', label: tr('Guest name, A–Z') },
]

/** Every booking matching the filters, not just the page on screen. */
async function fetchAllBookings(filters: BookingQuery): Promise<Booking[]> {
  const found = new Map<number, Booking>()
  for (let page = 1; ; page++) {
    const { data } = await adminApi.getBookings({ ...filters, page, page_size: EXPORT_PAGE })
    data.items.forEach((b) => found.set(b.id, b))
    if (page * EXPORT_PAGE >= data.total) return [...found.values()]
  }
}

export default function Bookings() {
  const { data: rooms = [] } = useAdminRooms()
  const updateStatus = useUpdateBookingStatus()
  const { showError } = useNotifications()
  const canCreate = useCan('bookings.create')
  const canStatus = useCan('bookings.status')

  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms])

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sort, setSort] = useState(SORT_OPTIONS[0].value)
  const [page, setPage] = useState(1)

  const q = useDebounced(search.trim(), 300)
  useEffect(() => { setPage(1) }, [q])
  const [sortKey, order] = sort.split(':') as [BookingSort, 'asc' | 'desc']
  const filters: BookingQuery = {
    q: q || undefined,
    status: (statusFilter || undefined) as BookingStatus | undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    sort: sortKey,
    order,
  }
  const { data, isLoading, isError, error, refetch, isPlaceholderData } = useBookingsPage({ ...filters, page, page_size: PAGE_SIZE })
  const paginated = data?.items ?? []
  const total = data?.total ?? 0
  const allBookings = Object.values(data?.counts ?? {}).reduce((a, n) => a + n, 0)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // The last page can disappear (a booking changed status under a filter).
  useEffect(() => { if (data && !isPlaceholderData && page > totalPages) setPage(totalPages) }, [data, isPlaceholderData, page, totalPages])

  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null)

  // /admin/bookings?open=12 (from a notification or search) opens that booking.
  const [params, setParams] = useSearchParams()
  const openId = Number(params.get('open'))
  useEffect(() => {
    if (!openId || isLoading) return
    let cancelled = false
    const done = (b: Booking | null) => {
      if (cancelled) return
      if (b) setSelectedBooking(b)
      else showError(tr('Booking not found'), tr('Booking #{0} could not be opened.', openId))
      setParams((p) => { p.delete('open'); return p }, { replace: true })
    }
    const listed = data?.items.find((b) => b.id === openId)
    if (listed) done(listed)
    else adminApi.getBooking(openId).then((r) => done(r.data), () => done(null))
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, isLoading])
  const [modalOpen, setModalOpen] = useState(false)
  // Whole bookings, because a selection can span pages.
  const [selected, setSelected] = useState<Map<number, Booking>>(new Map())

  async function exportBookings() {
    try {
      await exportBookingsExcel(await fetchAllBookings(filters), roomMap, `ejust-reservations-${isoDay(cairoNow())}`)
    } catch (err) {
      showError(tr('Not exported'), getErrorMessage(err))
      throw err
    }
  }

  function handleStatusChange(id: number, status: BookingStatus) {
    updateStatus.mutate({ id, status })
    if (selectedBooking?.id === id) setSelectedBooking((p) => p ? { ...p, status } : null)
  }

  const allPageSelected = paginated.length > 0 && paginated.every((b) => selected.has(b.id))
  const somePageSelected = paginated.some((b) => selected.has(b.id))

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Map(prev)
      paginated.forEach((b) => (allPageSelected ? next.delete(b.id) : next.set(b.id, b)))
      return next
    })
  }

  function toggleSelectOne(b: Booking) {
    setSelected((prev) => {
      const next = new Map(prev)
      if (!next.delete(b.id)) next.set(b.id, b)
      return next
    })
  }

  /** The selected bookings, using the fresher copy for those on screen. */
  function currentSelection(): Booking[] {
    const shown = new Map(paginated.map((b) => [b.id, b]))
    return [...selected.values()].map((b) => shown.get(b.id) ?? b)
  }

  /**
   * Apply one status to every selected booking that can legally move to it.
   * Bookings that can't (e.g. confirming a cancelled one) are skipped and counted;
   * server-side failures are reported per booking by useUpdateBookingStatus.
   */
  async function bulkSetStatus(target: BookingStatus) {
    const chosen = currentSelection()
    const eligible = chosen.filter((b) => canTransition(b.status, target))
    const skipped = chosen.length - eligible.length
    await Promise.allSettled(eligible.map((b) => updateStatus.mutateAsync({ id: b.id, status: target })))
    if (skipped > 0) {
      showError(
        tr('{0} of {1} skipped', skipped, chosen.length),
        tr('{0} can\'t be changed to {1} from {2} current status.', skipped === 1 ? tr('That booking') : tr('Those bookings'), STATUS_CONFIG[target].label.toLowerCase(), skipped === 1 ? tr('its') : tr('their')),
      )
    }
    setSelected(new Map())
  }

  const bulkConfirm = () => bulkSetStatus('confirmed')
  const bulkCancel = () => bulkSetStatus('cancelled')

  async function exportSelected() {
    await exportBookingsExcel(currentSelection(), roomMap, `ejust-selected-${isoDay(cairoNow())}`)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Management')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Bookings')}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <div className="flex items-center gap-4 glass px-4 py-2 rounded-xl">
              <div className="text-center">
                <p className="text-lg font-semibold text-white">{allBookings}</p>
                <p className="text-[10px] text-white/30 uppercase tracking-wider">{tr('Total')}</p>
              </div>
              <div className="w-px h-8 bg-white/[0.07]" />
              <div className="text-center">
                <p className="text-lg font-semibold text-emerald-400">
                  {data.counts.confirmed ?? 0}
                </p>
                <p className="text-[10px] text-white/30 uppercase tracking-wider">{tr('Confirmed')}</p>
              </div>
              <div className="w-px h-8 bg-white/[0.07]" />
              <div className="text-center">
                <p className="text-lg font-semibold text-amber-400">
                  {data.counts.pending ?? 0}
                </p>
                <p className="text-[10px] text-white/30 uppercase tracking-wider">{tr('Pending')}</p>
              </div>
            </div>
          )}

          {total > 0 && (
            <ExportButton label={tr('Export Excel')} onClick={exportBookings} />
          )}
          <button
            onClick={() => setModalOpen(true)}
            className={`${canCreate ? 'flex' : 'hidden'} items-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary-dark text-white text-sm font-medium rounded-xl transition-all shadow-glow-sm hover:shadow-glow-red`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M12 5v14M5 12h14" />
            </svg>
            {tr('New Booking')}
          </button>
        </div>
      </div>

      {isError && <ErrorState onRetry={() => refetch()}>{getErrorMessage(error, tr('Could not load bookings.'))}</ErrorState>}

      {/* Search & filter */}
      <div className="flex flex-wrap gap-3">
        {/* Guest name search */}
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className="absolute start-3.5 top-1/2 -translate-y-1/2 text-white/25 pointer-events-none">
            <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
          </svg>
          <input type="text" placeholder={tr('Guest, phone, room or #id…')} aria-label={tr('Search bookings')} value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl ps-9 pe-4 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-primary/50 focus:bg-white/[0.06] transition-all"
          />
        </div>

        {/* Status filter */}
        <CustomSelect value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1) }} options={STATUS_OPTIONS} className="w-40" />
        <CustomSelect value={sort} onChange={(v) => { setSort(v); setPage(1) }} options={SORT_OPTIONS} className="w-44" />

        {/* Date-range filter */}
        <div className="flex items-center gap-2">
          <DatePicker
            value={dateFrom}
            onChange={(val) => { setDateFrom(val); setPage(1) }}
            placeholder={tr('From date')}
            className="w-40"
          />
          <span className="text-white/20 text-xs">{tr('to')}</span>
          <DatePicker
            value={dateTo}
            onChange={(val) => { setDateTo(val); setPage(1) }}
            placeholder={tr('To date')}
            min={dateFrom || undefined}
            className="w-40"
          />
          {(dateFrom || dateTo) && (
            <button onClick={() => { setDateFrom(''); setDateTo(''); setPage(1) }}
              className="w-7 h-7 flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-white/30 hover:text-white/60 transition-all border border-white/[0.06]"
              title={tr('Clear dates')}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M18 6L6 18M6 6l12 12"/>
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-primary/[0.07] border border-primary/20">
          <span className="text-sm font-medium text-primary">{tr('{0} selected', selected.size)}</span>
          <div className="w-px h-5 bg-white/[0.10]" />
          <button
            onClick={bulkConfirm}
            className={`${canStatus ? 'flex' : 'hidden'} items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 hover:bg-emerald-500/20 transition-all`}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
            {tr('Confirm All')}
          </button>
          <button
            onClick={bulkCancel}
            className={`${canStatus ? 'flex' : 'hidden'} items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 transition-all`}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
            {tr('Cancel All')}
          </button>
          <button
            onClick={exportSelected}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white/50 bg-white/[0.05] border border-white/[0.09] hover:bg-white/[0.10] transition-all"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>
            {tr('Export Selected')}
          </button>
          <button
            onClick={() => setSelected(new Map())}
            className="ms-auto text-xs text-white/30 hover:text-white/60 transition-colors"
          >
            {tr('Clear selection')}
          </button>
        </div>
      )}

      {/* Table */}
      <div className="glass rounded-2xl overflow-hidden shadow-glass">
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-sm font-medium text-white/60">{tr('All Reservations')}</span>
          <span className="text-xs text-white/25">
            {data ? (total < allBookings ? tr('{0} filtered · {1} total', total, allBookings) : tr('{0} records', total)) : '—'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full">
            <thead>
              <tr className="border-b border-white/[0.05]">
                {/* Select-all checkbox */}
                <th className="ps-5 pe-2 py-3 w-10">
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    ref={el => { if (el) el.indeterminate = somePageSelected && !allPageSelected }}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded accent-primary cursor-pointer"
                  />
                </th>
                {[tr('ID'), tr('Guest Name'), tr('Room'), tr('Check-in'), tr('Check-out'), tr('Status'), tr('Actions')].map((h) => (
                  <th key={h} className="px-5 py-3 text-start text-[11px] font-medium text-white/30 uppercase tracking-wider whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={`divide-y divide-white/[0.04] transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
              {isLoading ? (
                <><SkeletonRow /><SkeletonRow /><SkeletonRow /></>
              ) : paginated.length > 0 ? (
                paginated.map((booking) => {
                  const st = STATUS_CONFIG[booking.status] ?? STATUS_CONFIG.pending
                  const isPendingUpdate =
                    updateStatus.isPending &&
                    (updateStatus.variables as { id: number } | undefined)?.id === booking.id
                  const isSelected = selectedBooking?.id === booking.id
                  const room = roomMap.get(booking.room_id)

                  return (
                    <tr
                      key={booking.id}
                      onClick={() => setSelectedBooking(booking)}
                      className={`hover:bg-white/[0.025] transition-colors cursor-pointer ${isSelected ? 'bg-primary/[0.04] border-s-2 border-primary/30' : selected.has(booking.id) ? 'bg-white/[0.02]' : ''}`}
                    >
                      <td className="ps-5 pe-2 py-3.5 w-10" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selected.has(booking.id)}
                          onChange={() => toggleSelectOne(booking)}
                          className="w-3.5 h-3.5 rounded accent-primary cursor-pointer"
                        />
                      </td>
                      <td className="px-5 py-3.5 text-xs font-mono text-white/30">#{booking.id}</td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-primary/15 border border-primary/20 flex items-center justify-center text-primary text-[10px] font-bold shrink-0">
                            {booking.guest_name.split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()}
                          </div>
                          <div>
                            <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-white leading-tight">{booking.guest_name}<GuestFlags flags={booking.guest_flags} /></p>
                            {booking.guest_email && (
                              <p className="text-[11px] text-white/30 leading-tight">{booking.guest_email}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="text-sm text-white/70 font-medium">
                          {room ? tr('Room {0}', room.room_number) : tr('Room {0}', booking.room_id)}
                        </div>
                        {room && <div className="text-[11px] text-white/30 ">{roomTypeLabel(room.type)}</div>}
                      </td>
                      <td className="px-5 py-3.5 text-sm text-white/50 whitespace-nowrap">{booking.start_date}</td>
                      <td className="px-5 py-3.5 text-sm text-white/50 whitespace-nowrap">{booking.end_date}</td>
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${st.className}`}>
                          <span className="w-1.5 h-1.5 rounded-full bg-current" />
                          {st.label}
                        </span>
                      </td>
                      <td className="px-5 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1.5">
                          {/* View details */}
                          <button
                            onClick={() => setSelectedBooking(booking)}
                            title={tr('View details')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-white/40 bg-white/[0.04] border border-white/[0.07] hover:bg-white/[0.08] hover:text-white/70 transition-all"
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
                            </svg>
                            {tr('View')}
                          </button>

                          {/* Quick actions: only transitions the backend allows */}
                          {canStatus && canTransition(booking.status, 'confirmed') && (
                            <button
                              disabled={isPendingUpdate}
                              onClick={() => handleStatusChange(booking.id, 'confirmed')}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 hover:bg-emerald-500/20 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              {isPendingUpdate ? (
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="animate-spin"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4"/></svg>
                              ) : (
                                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                              )}
                              {tr('Confirm')}
                            </button>
                          )}

                          {/* Mark completed */}
                          {canStatus && canTransition(booking.status, 'completed') && (
                            <button
                              disabled={isPendingUpdate}
                              onClick={() => handleStatusChange(booking.id, 'completed')}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white/50 bg-white/[0.05] border border-white/[0.09] hover:bg-white/[0.10] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
                              {tr('Complete')}
                            </button>
                          )}

                          {/* Cancel */}
                          {canStatus && canTransition(booking.status, 'cancelled') && (
                            <button
                              disabled={isPendingUpdate}
                              onClick={() => handleStatusChange(booking.id, 'cancelled')}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-red-400 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
                              {tr('Cancel')}
                            </button>
                          )}

                          {/* Completed badge */}
                          {booking.status === 'completed' && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-white/25 bg-white/[0.03] border border-white/[0.05]">
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                              {tr('Done')}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              ) : (
                <tr>
                  <td colSpan={8} className="px-5 py-16 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-white/15">
                        <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
                      </svg>
                      <p className="text-sm text-white/25">
                        {search || statusFilter || dateFrom || dateTo ? tr('No bookings match your filters') : tr('No bookings found')}
                      </p>
                      {(search || statusFilter || dateFrom || dateTo) && (
                        <button onClick={() => { setSearch(''); setStatusFilter(''); setDateFrom(''); setDateTo(''); setPage(1) }}
                          className="text-xs text-primary/70 hover:text-primary transition-colors">
                          {tr('Clear all filters')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {!isLoading && total > PAGE_SIZE && (
        <div className="flex items-center justify-between px-1">
          <p className="text-xs text-white/30">
            {tr('Showing {0}–{1} of {2}', (page - 1) * PAGE_SIZE + 1, Math.min(page * PAGE_SIZE, total), total)}
          </p>
          <nav aria-label={tr('Pages')} className="flex items-center gap-1">
            <button
              aria-label={tr('Previous page')}
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
              className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] border border-white/[0.07] text-white/40 hover:bg-white/[0.08] hover:text-white/70 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <svg className="rtl:-scale-x-100" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter(p => p === 1 || p === totalPages || Math.abs(p - page) <= 1)
              .reduce<(number | '…')[]>((acc, p, idx, arr) => {
                if (idx > 0 && (p as number) - (arr[idx - 1] as number) > 1) acc.push('…')
                acc.push(p)
                return acc
              }, [])
              .map((p, i) =>
                p === '…' ? (
                  <span key={`ellipsis-${i}`} className="w-8 h-8 flex items-center justify-center text-xs text-white/20">…</span>
                ) : (
                  <button
                    key={p}
                    onClick={() => setPage(p as number)}
                    className={`w-8 h-8 flex items-center justify-center rounded-lg text-xs font-medium transition-all border ${
                      p === page
                        ? 'bg-primary text-white border-primary/50 shadow-glow-sm'
                        : 'bg-white/[0.04] border-white/[0.07] text-white/40 hover:bg-white/[0.08] hover:text-white/70'
                    }`}
                  >
                    {p}
                  </button>
                )
              )}
            <button
              aria-label={tr('Next page')}
              disabled={page === totalPages}
              onClick={() => setPage(page + 1)}
              className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] border border-white/[0.07] text-white/40 hover:bg-white/[0.08] hover:text-white/70 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <svg className="rtl:-scale-x-100" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </nav>
        </div>
      )}

      {/* Booking detail modal */}
      <BookingDialog
        booking={selectedBooking}
        rooms={rooms}
        isOpen={selectedBooking !== null}
        onClose={() => setSelectedBooking(null)}
        onStatusChange={handleStatusChange}
        onSaved={(updated) => setSelectedBooking(updated)}
        isStatusUpdating={updateStatus.isPending}
      />

      {modalOpen && <NewBookingDialog rooms={rooms} onClose={() => setModalOpen(false)} />}
    </div>
  )
}
