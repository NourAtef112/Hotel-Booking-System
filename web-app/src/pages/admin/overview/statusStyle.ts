import type { BookingStatus } from '../../../types/admin'

export const STATUS_STYLE: Record<BookingStatus, { bar: string; text: string; badge: string }> = {
  confirmed: { bar: 'bg-emerald-500', text: 'text-emerald-400', badge: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
  pending:   { bar: 'bg-amber-500',   text: 'text-amber-400',   badge: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
  checked_in:  { bar: 'bg-sky-500',    text: 'text-sky-300',     badge: 'bg-sky-500/10 text-sky-300 border-sky-500/25' },
  checked_out: { bar: 'bg-white/40',   text: 'text-white/50',    badge: 'bg-white/5 text-white/50 border-white/10' },
  no_show:     { bar: 'bg-orange-400', text: 'text-orange-300',  badge: 'bg-orange-500/10 text-orange-300 border-orange-500/20' },
  cancelled: { bar: 'bg-red-500',     text: 'text-red-400',     badge: 'bg-red-500/10 text-red-400 border-red-500/20' },
  rejected:  { bar: 'bg-rose-400',    text: 'text-rose-300',    badge: 'bg-rose-500/10 text-rose-300 border-rose-500/20' },
  completed: { bar: 'bg-white/25',    text: 'text-white/40',    badge: 'bg-white/5 text-white/40 border-white/10' },
}
