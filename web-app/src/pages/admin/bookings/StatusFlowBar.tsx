import type { BookingStatus } from '../../../types/admin'
import { tr } from '../../../lib/i18n'

export default function StatusFlowBar({ status }: { status: BookingStatus }) {
  const isCancelled = status === 'cancelled' || status === 'rejected' || status === 'no_show'
  const order = ['pending', 'confirmed', 'checked_in', 'checked_out'] as const
  // Older bookings were closed as 'completed' without a check-in: show them at the last step.
  const shownAs = status === 'completed' ? 'checked_out' : status
  const currentIdx = isCancelled ? -1 : order.indexOf(shownAs as typeof order[number])

  const STEP = {
    pending:     { label: tr('Pending'),   activeColor: 'var(--amber-400)' },
    confirmed:   { label: tr('Confirmed'), activeColor: 'var(--emerald-400)' },
    checked_in:  { label: tr('Checked in'), activeColor: 'var(--sky-400)' },
    checked_out: { label: status === 'completed' ? tr('Completed') : tr('Checked out'), activeColor: 'var(--ink)' },
  }
  const endedAs = status === 'no_show' ? tr('Guest did not arrive (no-show)') : status === 'rejected' ? tr('Booking rejected') : tr('Booking cancelled')

  return (
    <div className="space-y-3">
      {isCancelled && (
        <div className="flex items-center justify-center gap-2 py-2 px-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-semibold">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
          </svg>
          {endedAs}
        </div>
      )}

      <div className="flex items-center">
        {order.map((step, i) => {
          const s = STEP[step]
          const isDone = !isCancelled && order.indexOf(step) < currentIdx
          const isCurrent = !isCancelled && i === currentIdx
          const isLast = i === order.length - 1
          const active = isDone || isCurrent

          return (
            <div key={step} className={`flex items-center ${isLast ? '' : 'flex-1'}`}>
              {/* Step node */}
              <div className="flex flex-col items-center shrink-0">
                <div
                  className={`w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all duration-500 ${
                    isCancelled
                      ? 'border-white/[0.10] bg-white/[0.04]'
                      : active
                        ? 'border-current shadow-lg'
                        : 'border-white/[0.12] bg-white/[0.04]'
                  }`}
                  style={active && !isCancelled ? { borderColor: `rgb(${s.activeColor})`, backgroundColor: `rgb(${s.activeColor} / 0.13)`, color: `rgb(${s.activeColor})` } : {}}
                >
                  {isDone ? (
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : isCurrent ? (
                    <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: `rgb(${s.activeColor})` }} />
                  ) : (
                    <div className="w-2 h-2 rounded-full bg-white/[0.15]" />
                  )}
                </div>
                <p
                  className="text-[10px] font-semibold mt-1.5 whitespace-nowrap tracking-wide text-white/30"
                  style={active && !isCancelled ? { color: `rgb(${s.activeColor})` } : undefined}
                >
                  {s.label}
                </p>
              </div>

              {/* Connector line */}
              {!isLast && (
                <div className="flex-1 mx-3 mb-5">
                  <div
                    className="h-px transition-all duration-700"
                    style={{
                      background: isDone && !isCancelled
                        ? 'linear-gradient(90deg, rgb(var(--emerald-400)), rgb(var(--emerald-400) / 0.4))'
                        : 'rgb(var(--ink) / 0.10)',
                    }}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

