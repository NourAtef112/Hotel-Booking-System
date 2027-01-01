import { Link } from 'react-router-dom'
import { useCan } from '../../../contexts/AuthContext'
import { useUpdateBookingStatus } from '../../../hooks/useAdminApi'
import type { Booking, Room } from '../../../types/admin'
import { fmtEGP } from '../../../lib/format'
import { tr } from '../../../lib/i18n'

// ─── Pending Approvals ────────────────────────────────────────────────────────

export function PendingApprovals({
  bookings,
  total,
  roomMap,
  loading,
}: {
  bookings: Booking[]
  /** All pending bookings; `bookings` may hold only the first ones. */
  total: number
  roomMap: Map<number, Room>
  loading: boolean
}) {
  const updateStatus = useUpdateBookingStatus()
  const canStatus = useCan('bookings.status')
  // A booking just confirmed leaves the list before the refetch.
  const pending = bookings.filter(b => b.status === 'pending')

  return (
    <div className="glass rounded-2xl border border-white/[0.06] overflow-hidden"
      style={{ animation: 'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 170ms both' }}>
      {/* Header */}
      <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>
            </svg>
          </div>
          <div>
            <p className="text-sm font-semibold text-white">{tr('Pending Approvals')}</p>
            <p className="text-[11px] text-white/30">{tr('Awaiting confirmation')}</p>
          </div>
        </div>
        {!loading && pending.length > 0 && (
          <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs font-semibold rounded-full">
            {total}
          </span>
        )}
      </div>

      {/* List */}
      <div className="divide-y divide-white/[0.04] max-h-64 overflow-y-auto scroll-area-viewport">
        {loading ? (
          Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="px-5 py-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-white/[0.06] animate-pulse shrink-0" />
              <div className="flex-1 space-y-1.5">
                <div className="h-3 w-36 bg-white/[0.05] rounded animate-pulse" />
                <div className="h-2.5 w-24 bg-white/[0.04] rounded animate-pulse" />
              </div>
              <div className="flex gap-2">
                <div className="h-7 w-16 bg-white/[0.05] rounded-lg animate-pulse" />
                <div className="h-7 w-14 bg-white/[0.05] rounded-lg animate-pulse" />
              </div>
            </div>
          ))
        ) : pending.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <div className="w-10 h-10 rounded-full bg-emerald-500/10 border border-emerald-500/15 flex items-center justify-center text-emerald-400 mb-3">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <p className="text-sm font-medium text-white/40">{tr('Nothing pending')}</p>
            <p className="text-xs text-white/25 mt-0.5">{tr('All bookings have been reviewed')}</p>
          </div>
        ) : (
          pending.map(b => {
            const initials = b.guest_name.split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()
            const room = roomMap.get(b.room_id)
            const cost = b.total_price ?? null
            const isUpdating = updateStatus.isPending &&
              (updateStatus.variables as { id: number } | undefined)?.id === b.id

            return (
              <div key={b.id} className="px-5 py-3.5 flex items-center gap-3 hover:bg-white/[0.02] transition-colors">
                <div className="w-9 h-9 rounded-full bg-primary/20 border border-primary/25 flex items-center justify-center text-primary text-[11px] font-bold shrink-0">
                  {initials}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{b.guest_name}</p>
                  <p className="text-xs text-white/35">
                    {tr('Room {0} · {1} → {2}{3}', room?.room_number ?? `#${b.room_id}`, b.start_date, b.end_date, cost !== null ? ` · ${fmtEGP(cost)}` : '')}
                  </p>
                </div>
                <div className={canStatus ? 'flex gap-1.5 shrink-0' : 'hidden'}>
                  <button
                    disabled={isUpdating}
                    onClick={() => updateStatus.mutate({ id: b.id, status: 'confirmed' })}
                    className="px-3 py-1.5 text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg hover:bg-emerald-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isUpdating ? '…' : tr('Confirm')}
                  </button>
                  <button
                    disabled={isUpdating}
                    onClick={() => updateStatus.mutate({ id: b.id, status: 'cancelled' })}
                    className="px-3 py-1.5 text-[11px] font-semibold text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg hover:bg-red-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isUpdating ? '…' : tr('Reject')}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>
      {!loading && total > bookings.length && (
        <Link to="/admin/bookings" className="block px-5 py-3 border-t border-white/[0.06] text-xs text-white/40 hover:text-white/70 transition-colors">
          {tr('Showing the {0} arriving soonest of {1}. See all in Bookings', bookings.length, total)}
        </Link>
      )}
    </div>
  )
}

