import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPanel } from '../../../hooks/useAnchoredPanel'
import { roomTypeColor, roomTypeLabel } from '../../../lib/constants'
import type { Room } from '../../../types/admin'
import { fmtEGP } from '../../../lib/format'
import { tr } from '../../../lib/i18n'

export default function RoomPicker({
  rooms,
  value,
  onChange,
  unavailableIds = new Set(),
}: {
  rooms: Room[]
  value: number
  onChange: (id: number) => void
  unavailableIds?: Set<number>
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { anchor, panel, style } = useAnchoredPanel(open, () => setOpen(false), 240)
  const selected = rooms.find((r) => r.id === value)

  // The keyboard starts on the current choice.
  useEffect(() => {
    if (!open) return
    const options = panel.current
    const first = options?.querySelector<HTMLElement>('[aria-selected="true"]') ?? options?.querySelector<HTMLElement>('button:enabled')
    first?.focus({ preventScroll: true })
  }, [open, panel])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return } // not the dialog behind it
    if (e.key === 'Tab') { setOpen(false); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('button:enabled') ?? [])]
    items[items.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }

  return (
    <div ref={anchor} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((p) => !p)}
        className={`flex items-center gap-3 w-full bg-white/[0.04] border rounded-xl px-4 py-2.5 text-sm transition-all duration-200 text-start ${
          open
            ? 'border-primary/50 bg-white/[0.06]'
            : 'border-white/[0.08] hover:border-white/[0.15] hover:bg-white/[0.06]'
        }`}
      >
        {selected ? (
          <>
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: roomTypeColor(selected.type) }} />
            <span className="flex-1 text-white font-medium">
              {tr('Room {0}', selected.room_number)}
              <span className="ms-2 text-white/35 font-normal capitalize">
                {tr('{0} · {1}/night', roomTypeLabel(selected.type), fmtEGP(selected.price_per_night))}
              </span>
            </span>
          </>
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-white/25 shrink-0">
              <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><polyline points="9 22 9 12 15 12 15 22" />
            </svg>
            <span className="text-white/25">{tr('Select a room…')}</span>
          </>
        )}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          className={`ms-auto shrink-0 text-white/30 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && createPortal(<div ref={panel} role="listbox" aria-label={tr('Room')} style={style} className="z-[200] dropdown-panel rounded-xl overflow-y-auto">
        {rooms.length === 0 ? (
          <div className="px-4 py-4 text-sm text-white/30 text-center">{tr('No rooms available')}</div>
        ) : (
          rooms.map((room) => {
            const booked = unavailableIds.has(room.id)
            const isSel = room.id === value
            return (
              <button
                key={room.id}
                type="button"
                disabled={booked}
                onClick={() => { onChange(room.id); close() }}
                role="option"
                aria-selected={isSel}
                className={`w-full text-start px-4 py-3 text-sm transition-colors duration-150 flex items-center gap-3 ${
                  booked
                    ? 'opacity-30 cursor-not-allowed'
                    : isSel
                      ? 'bg-primary/15 text-primary'
                      : 'text-white/70 hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: roomTypeColor(room.type) }}
                />
                <div className="flex-1 min-w-0">
                  <p className="font-medium leading-tight">{tr('Room {0}', room.room_number)}</p>
                  <p className="text-[11px] text-white/35 capitalize leading-tight mt-0.5">
                    {tr('{0} · {1}/night{2}', roomTypeLabel(room.type), fmtEGP(room.price_per_night), booked ? tr(' · Not available') : '')}
                  </p>
                </div>
                {isSel && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-primary shrink-0">
                    <path d="M20 6L9 17l-5-5" />
                  </svg>
                )}
              </button>
            )
          })
        )}
      </div>, document.body)}
    </div>
  )
}

