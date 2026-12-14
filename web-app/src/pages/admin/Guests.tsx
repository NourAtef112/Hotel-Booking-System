import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useCan } from '../../contexts/AuthContext'
import { useAdminRooms, useGuestDetail, useGuestsPage } from '../../hooks/useAdminApi'
import { adminApi, getErrorMessage } from '../../lib/apiClient'
import { BOOKING_STATUS_CONFIG as STATUS_CONFIG, roomTypeLabel } from '../../lib/constants'
import type { GuestPII, GuestSort, GuestSummary, Room } from '../../types/admin'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initials(name: string) {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
}

function fmtEGP(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M EGP`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K EGP`
  return `${Math.round(n).toLocaleString('en-EG')} EGP`
}

function nights(start: string, end: string) {
  return Math.max(0, Math.round(
    (new Date(end + 'T00:00').getTime() - new Date(start + 'T00:00').getTime()) / 86_400_000,
  ))
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

const PAGE_SIZE = 25

// ─── Identity block (masked IDs + reveal) ─────────────────────────────────────

function GuestIdentity({ guest }: { guest: GuestSummary }) {
  const [pii, setPii] = useState<GuestPII | null>(null)
  const [revealing, setRevealing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canReveal = useCan('guests.view_pii')

  async function reveal() {
    setRevealing(true)
    setError(null)
    try {
      setPii((await adminApi.revealGuestPII(guest.id)).data)
    } catch (err) {
      setError(getErrorMessage(err, 'Could not reveal the ID.'))
    } finally {
      setRevealing(false)
    }
  }

  const nationalId = pii ? (pii.national_id || '—') : (guest.national_id_masked || '—')

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
        <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-1">University ID</p>
        <p className="text-xs text-white/70 font-mono">{guest.university_id || '—'}</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
        <div className="flex items-center justify-between gap-2 mb-1">
          <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium">National ID</p>
          {canReveal && guest.national_id_masked && (
            pii ? (
              <button type="button" onClick={() => setPii(null)}
                className="text-[10px] text-white/40 hover:text-white/70 transition-colors">
                Hide
              </button>
            ) : (
              <button type="button" onClick={reveal} disabled={revealing}
                className="text-[10px] text-primary/80 hover:text-primary disabled:opacity-50 transition-colors">
                {revealing ? 'Revealing…' : 'Reveal'}
              </button>
            )
          )}
        </div>
        <p className="text-xs text-white/70 font-mono" data-testid="national-id">{nationalId}</p>
        {pii && <p className="text-[10px] text-amber-400/70 mt-1">Viewing is recorded.</p>}
        {error && <p className="text-[10px] text-red-400 mt-1" role="alert">{error}</p>}
      </div>
      <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
        <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-1">Nationality</p>
        <p className="text-xs text-white/70">{guest.nationality || '—'}</p>
      </div>
    </div>
  )
}

// ─── Expanded profile ─────────────────────────────────────────────────────────

function GuestProfile({ guest, roomMap }: { guest: GuestSummary; roomMap: Map<number, Room> }) {
  const { data, isLoading, isError, error } = useGuestDetail(guest.id)

  return (
    <div className="border-t border-white/[0.06] px-5 py-4 space-y-4">
      <GuestIdentity guest={guest} />

      {data?.notes && (
        <div>
          <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-1.5">Notes</p>
          <p className="text-xs text-white/60 whitespace-pre-wrap">{data.notes}</p>
        </div>
      )}

      <div>
        <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-3">Booking History</p>
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="h-14 rounded-xl bg-white/[0.03] animate-pulse" />
            ))}
          </div>
        ) : isError ? (
          <p className="text-xs text-red-400" role="alert">{getErrorMessage(error, 'Could not load this guest.')}</p>
        ) : !data || data.bookings.length === 0 ? (
          <p className="text-xs text-white/25">No bookings yet.</p>
        ) : (
          <div className="space-y-2">
            {data.bookings.map((b) => {
              const room = roomMap.get(b.room_id)
              const n = nights(b.start_date, b.end_date)
              const cost = room ? n * room.price_per_night : null
              const st = STATUS_CONFIG[b.status]

              return (
                <div key={b.id}
                  className="flex items-center gap-4 p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono text-white/25">#{b.id}</span>
                      {room ? (
                        <span className="text-xs text-white/70 font-medium">Room {room.room_number}
                          <span className="text-white/30 ml-1">· {roomTypeLabel(room.type)}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-white/40">Room #{b.room_id}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-[11px] text-white/35">
                      <span className="font-mono">{b.start_date}</span>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-white/20">
                        <path d="M5 12h14M12 5l7 7-7 7"/>
                      </svg>
                      <span className="font-mono">{b.end_date}</span>
                      <span className="text-white/20">· {n} night{n !== 1 ? 's' : ''}</span>
                    </div>
                  </div>

                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.className} shrink-0`}>
                    <span className="w-1 h-1 rounded-full bg-current" />
                    {st.label}
                  </span>

                  {cost !== null && (
                    <span className="text-xs font-semibold text-white/60 shrink-0">{fmtEGP(cost)}</span>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Guest Card ───────────────────────────────────────────────────────────────

function GuestCard({
  guest,
  expanded,
  onToggle,
  roomMap,
}: {
  guest: GuestSummary
  expanded: boolean
  onToggle: () => void
  roomMap: Map<number, Room>
}) {
  // Hue from name for avatar color
  const hue = guest.full_name.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360
  const avatarStyle = {
    background: `hsl(${hue},45%,22%)`,
    border: `1px solid hsl(${hue},50%,32%)`,
    color: `hsl(${hue},70%,72%)`,
  }

  return (
    <div className="glass rounded-2xl overflow-hidden transition-all duration-200 hover:border-white/[0.10]"
      style={{ border: '1px solid rgba(255,255,255,0.06)' }}>
      {/* Summary row */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-white/[0.02] transition-colors"
      >
        {/* Avatar */}
        <div className="w-11 h-11 rounded-2xl flex items-center justify-center text-sm font-bold shrink-0" style={avatarStyle}>
          {initials(guest.full_name)}
        </div>

        {/* Name + contact */}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white truncate">{guest.full_name}</p>
          <div className="flex items-center gap-3 mt-0.5">
            {guest.email && (
              <span className="text-[11px] text-white/35 truncate">{guest.email}</span>
            )}
            {guest.phone && (
              <span className="text-[11px] text-white/25 shrink-0">{guest.phone}</span>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="hidden sm:flex items-center gap-6 shrink-0">
          <div className="text-center">
            <p className="text-sm font-semibold text-white">{guest.stays}</p>
            <p className="text-[10px] text-white/30 uppercase tracking-wider">Stays</p>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div className="text-center">
            <p className="text-sm font-semibold text-white">{guest.nights}</p>
            <p className="text-[10px] text-white/30 uppercase tracking-wider">Nights</p>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div className="text-center">
            <p className="text-sm font-semibold text-emerald-400">{fmtEGP(guest.spent)}</p>
            <p className="text-[10px] text-white/30 uppercase tracking-wider">Spent</p>
          </div>
          <div className="w-px h-8 bg-white/[0.06]" />
          <div className="text-center">
            <p className="text-sm font-semibold text-white">{guest.last_visit ?? '—'}</p>
            <p className="text-[10px] text-white/30 uppercase tracking-wider">Last Visit</p>
          </div>
        </div>

        {/* Status chips */}
        <div className="flex items-center gap-1.5 shrink-0">
          {guest.confirmed > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              {guest.confirmed} confirmed
            </span>
          )}
          {guest.pending > 0 && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-400 border border-amber-500/20">
              {guest.pending} pending
            </span>
          )}
        </div>

        {/* Chevron */}
        <div className={`ml-1 shrink-0 text-white/25 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </div>
      </button>

      {expanded && <GuestProfile guest={guest} roomMap={roomMap} />}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const SORT_BUTTONS: { key: GuestSort; label: string }[] = [
  { key: 'last_visit', label: 'Last Visit' },
  { key: 'stays',      label: 'Stays' },
  { key: 'nights',     label: 'Nights' },
  { key: 'spent',      label: 'Spent' },
  { key: 'name',       label: 'Name' },
]

export default function Guests() {
  const { data: rooms = [] } = useAdminRooms()

  // /admin/guests?q=mona@example.org&open=7 (from search): filter to the guest and open their row.
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(() => params.get('q') ?? '')
  const [sortKey, setSortKey] = useState<GuestSort>('last_visit')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)
  const [expandedId, setExpandedId] = useState<number | null>(() => Number(params.get('open')) || null)
  useEffect(() => {
    const q = params.get('q'), open = Number(params.get('open'))
    if (q === null && !open) return
    if (q !== null) setSearch(q)
    if (open) setExpandedId(open)
    setParams((p) => { p.delete('q'); p.delete('open'); return p }, { replace: true })
  }, [params, setParams])

  const q = useDebounced(search.trim(), 300)
  useEffect(() => { setPage(1) }, [q, sortKey, sortDir])

  const { data, isLoading, isError, error, isPlaceholderData } = useGuestsPage({
    q: q || undefined, sort: sortKey, order: sortDir, page, page_size: PAGE_SIZE,
  })

  const roomMap = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms])

  function toggleSort(key: GuestSort) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir(key === 'name' ? 'asc' : 'desc') }
  }

  const items = data?.items ?? []
  const total = data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const firstShown = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const lastShown = Math.min(page * PAGE_SIZE, total)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">Directory</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">Guests</h1>
        </div>

        {data && (
          <div className="flex items-center gap-3 glass px-4 py-2 rounded-xl">
            <div className="text-center">
              <p className="text-lg font-semibold text-white">{data.totals.guests}</p>
              <p className="text-[10px] text-white/30 uppercase tracking-wider">Unique Guests</p>
            </div>
            <div className="w-px h-8 bg-white/[0.07]" />
            <div className="text-center">
              <p className="text-lg font-semibold text-white">{data.totals.stays}</p>
              <p className="text-[10px] text-white/30 uppercase tracking-wider">Total Stays</p>
            </div>
            <div className="w-px h-8 bg-white/[0.07]" />
            <div className="text-center">
              <p className="text-lg font-semibold text-emerald-400">{fmtEGP(data.totals.revenue)}</p>
              <p className="text-[10px] text-white/30 uppercase tracking-wider">Total Revenue</p>
            </div>
          </div>
        )}
      </div>

      {/* Search + sort */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Search */}
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/25 pointer-events-none">
            <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
          </svg>
          <input
            type="text"
            placeholder="Search name, email, phone or ID…"
            aria-label="Search guests"
            value={search}
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl pl-9 pr-4 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-primary/50 focus:bg-white/[0.06] transition-all"
          />
        </div>

        {/* Sort buttons */}
        <div className="flex items-center gap-1 glass px-2 py-1.5 rounded-xl">
          <span className="text-[10px] text-white/25 px-1 mr-1 uppercase tracking-wider">Sort</span>
          {SORT_BUTTONS.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => toggleSort(key)}
              aria-pressed={sortKey === key}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                sortKey === key
                  ? 'bg-primary/20 text-primary'
                  : 'text-white/30 hover:text-white/60'
              }`}
            >
              {label}
              {sortKey === key && (
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
                  className={`transition-transform ${sortDir === 'asc' ? 'rotate-180' : ''}`}>
                  <polyline points="6 9 12 15 18 9"/>
                </svg>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Guest list */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="glass rounded-2xl p-5 flex items-center gap-4 animate-pulse">
              <div className="w-11 h-11 rounded-2xl bg-white/[0.06]" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 bg-white/[0.06] rounded-full w-40" />
                <div className="h-2.5 bg-white/[0.04] rounded-full w-64" />
              </div>
            </div>
          ))}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center justify-center py-24 glass rounded-2xl gap-3">
          <p className="text-sm text-red-400" role="alert">{getErrorMessage(error, 'Could not load guests.')}</p>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 glass rounded-2xl gap-3">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-white/15">
            <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/>
            <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>
          </svg>
          <p className="text-sm text-white/25">
            {q ? 'No guests match your search' : 'No guest data yet — bookings will appear here'}
          </p>
          {search && (
            <button onClick={() => setSearch('')} className="text-xs text-primary/70 hover:text-primary transition-colors">
              Clear search
            </button>
          )}
        </div>
      ) : (
        <div className={`space-y-3 transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
          {items.map((guest) => (
            <GuestCard
              key={guest.id}
              guest={guest}
              expanded={expandedId === guest.id}
              onToggle={() => setExpandedId(expandedId === guest.id ? null : guest.id)}
              roomMap={roomMap}
            />
          ))}
          <div className="flex items-center justify-center gap-3 pt-2">
            {pageCount > 1 && (
              <button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                className="px-3 py-1 rounded-lg text-[11px] text-white/50 hover:text-white bg-white/[0.04] disabled:opacity-30 transition-all">
                Previous
              </button>
            )}
            <p className="text-center text-xs text-white/20">
              Showing {firstShown}–{lastShown} of {total} guests
            </p>
            {pageCount > 1 && (
              <button type="button" onClick={() => setPage(p => Math.min(pageCount, p + 1))} disabled={page >= pageCount}
                className="px-3 py-1 rounded-lg text-[11px] text-white/50 hover:text-white bg-white/[0.04] disabled:opacity-30 transition-all">
                Next
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
