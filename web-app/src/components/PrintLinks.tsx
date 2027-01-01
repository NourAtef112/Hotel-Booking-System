import { useAuth } from '../contexts/AuthContext'
import { PRINT_LABEL, printables } from '../lib/constants'
import type { Booking } from '../types/admin'
import { tr } from '../lib/i18n'

/** Links to a booking's papers, each in its own tab. */
export default function PrintLinks({ booking }: { booking: Booking }) {
  const { can } = useAuth()
  const kinds = printables(booking.status, can)
  if (kinds.length === 0) return null
  return (
    <div>
      <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Print')}</p>
      <div className="flex flex-wrap gap-2">
        {kinds.map((k) => (
          <a key={k} href={`/admin/print/${k}/${booking.id}`} target="_blank" rel="noopener"
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border text-white/70 bg-white/[0.04] border-white/[0.10] hover:bg-white/[0.08] transition-all">
            {PRINT_LABEL[k]}
          </a>
        ))}
      </div>
    </div>
  )
}
