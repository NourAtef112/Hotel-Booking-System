import { useEffect, useMemo, useRef, useState } from 'react'
import { useDebounced } from '../hooks/useDebounced'
import { useNavigate } from 'react-router-dom'
import { useDialog } from '../hooks/useDialog'
import { useSearch } from '../hooks/useAdminApi'
import { AVAILABILITY_LABEL, BOOKING_STATUS_LABEL, guestLink, HK_STATUS_LABEL, roomTypeLabel } from '../lib/constants'
import { ROLE_LABEL } from '../lib/permissions'
import { locale, tr } from '../lib/i18n'

/**
 * Ctrl/Cmd+K: jump to a page, booking, guest, room or staff account.
 * Pages are matched here; everything else comes from GET /api/admin/search,
 * which only returns what the user's role may see.
 */

export interface PaletteLink { label: string; to: string }

interface Option {
  key: string
  group: string
  label: string
  sub?: string
  to: string
}

const fmtDay = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString(locale('en-GB'), { timeZone: 'UTC', day: 'numeric', month: 'short' })

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export default function CommandPalette({ open, onClose, pages }: { open: boolean; onClose: () => void; pages: PaletteLink[] }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const term = useDebounced(q, 200)
  const { data, isFetching } = useSearch(open ? term : '')

  useEffect(() => {
    if (open) { setQ(''); setActive(0); window.setTimeout(() => input.current?.focus(), 0) }
  }, [open])

  const options = useMemo<Option[]>(() => {
    const t = q.trim().toLowerCase()
    const out: Option[] = pages
      .filter((p) => !t || p.label.toLowerCase().includes(t))
      .map((p) => ({ key: `page:${p.to}`, group: tr('Pages'), label: p.label, to: p.to }))
    // Results for an older query stay until the new ones arrive; don't show them for an empty box.
    if (!data || !t) return out
    for (const b of data.bookings) {
      out.push({
        key: `booking:${b.id}`, group: tr('Bookings'), label: `#${b.id} · ${b.guest_name}`,
        sub: `${b.room_number ? tr('Room {0} · ', b.room_number) : ''}${fmtDay(b.check_in)}–${fmtDay(b.check_out)} · ${BOOKING_STATUS_LABEL[b.status] ?? b.status}`,
        to: `/admin/bookings?open=${b.id}`,
      })
    }
    for (const g of data.guests) {
      out.push({
        key: `guest:${g.id}`, group: tr('Guests'), label: g.full_name, sub: [g.email, g.phone].filter(Boolean).join(' · ') || undefined,
        to: guestLink(g.id, g.email, g.phone, g.full_name),
      })
    }
    for (const r of data.rooms) {
      out.push({
        key: `room:${r.id}`, group: tr('Rooms'), label: tr('Room {0}', r.room_number),
        sub: `${roomTypeLabel(r.type)} · ${r.availability !== 'in_service' ? AVAILABILITY_LABEL[r.availability] : HK_STATUS_LABEL[r.hk_status]}`,
        to: `/admin/rooms?open=${r.id}`,
      })
    }
    for (const s of data.staff) {
      out.push({
        key: `staff:${s.id}`, group: tr('Staff'), label: s.full_name || s.email,
        sub: `${ROLE_LABEL[s.role] ?? s.role} · ${s.email}${s.is_active ? '' : tr(' · deactivated')}`,
        to: '/admin/staff',
      })
    }
    return out
  }, [q, pages, data])

  useEffect(() => { setActive(0) }, [options.length, term])
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const panel = useDialog<HTMLDivElement>(open, onClose)
  if (!open) return null

  const go = (o: Option | undefined) => {
    if (!o) return
    onClose()
    navigate(o.to)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (options.length ? (i + 1) % options.length : 0)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (options.length ? (i - 1 + options.length) % options.length : 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(options[active]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  const searched = q.trim().length > 0
  const nothing = searched && !isFetching && options.length === 0
  let lastGroup = ''

  return (
    <div className="fixed inset-0 z-[150] flex items-start justify-center pt-[12vh] px-4 bg-black/60 backdrop-blur-sm"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={tr('Search')} className="w-full max-w-xl glass-strong rounded-2xl border border-white/[0.10] bg-panel shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 border-b border-white/[0.08]">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-white/35 shrink-0">
            <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
          </svg>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list"
            aria-activedescendant={options[active] ? `palette-${active}` : undefined}
            placeholder={tr('Search bookings, guests, rooms… or #id')}
            className="flex-1 bg-transparent py-3.5 text-sm text-white placeholder-white/30 focus:outline-none" />
          {isFetching && <span className="w-3 h-3 rounded-full border-2 border-white/20 border-t-white/70 animate-spin" aria-label={tr('Searching')} />}
          <kbd className="text-[10px] text-white/30 border border-white/[0.12] rounded px-1.5 py-0.5">{tr('Esc')}</kbd>
        </div>

        <ul id="palette-list" ref={list} role="listbox" aria-label={tr('Results')} className="max-h-[55vh] overflow-y-auto py-1.5">
          {options.map((o, i) => {
            const header = o.group !== lastGroup ? o.group : null
            lastGroup = o.group
            return (
              <li key={o.key} role="presentation">
                {header && <p className="px-4 pt-2.5 pb-1 text-[10px] uppercase tracking-widest text-white/30" role="presentation">{header}</p>}
                <div id={`palette-${i}`} data-index={i} role="option" aria-selected={i === active}
                  onPointerMove={() => setActive(i)} onClick={() => go(o)}
                  className={`mx-1.5 px-3 py-2 rounded-lg cursor-pointer ${i === active ? 'bg-primary/20 text-white' : 'text-white/75'}`}>
                  <p className="text-sm font-medium truncate">{o.label}</p>
                  {o.sub && <p className="text-[11px] text-white/40 truncate">{o.sub}</p>}
                </div>
              </li>
            )
          })}
          {nothing && <li className="px-4 py-6 text-center text-sm text-white/35" role="presentation">{tr('No matches for “{0}”.', q.trim())}</li>}
        </ul>

        <div className="flex items-center gap-4 px-4 py-2 border-t border-white/[0.06] text-[10px] text-white/30">
          <span><kbd className="font-sans">↑↓</kbd>{' '}{tr('to move')}</span>
          <span><kbd className="font-sans">{tr('Enter')}</kbd>{' '}{tr('to open')}</span>
          <span className="ms-auto">{tr('{0}+K anywhere', isMac ? '⌘' : tr('Ctrl'))}</span>
        </div>
      </div>
    </div>
  )
}
