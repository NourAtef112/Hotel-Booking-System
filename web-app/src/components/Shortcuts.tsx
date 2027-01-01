import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { dialogOpen } from '../hooks/useDialog'
import { Modal } from './ui'
import { tr } from '../lib/i18n'

/** "G then a letter" opens a page. */
const GO: Record<string, string> = {
  o: 'overview', f: 'front-desk', b: 'bookings', c: 'calendar', r: 'rooms', g: 'guests', h: 'housekeeping', t: 'maintenance', m: 'messages',
  n: 'night-audit',
}

const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable], [role=listbox], [role=dialog]')

export default function Shortcuts({ pages }: { pages: { to: string; label: string }[] }) {
  const navigate = useNavigate()
  const [help, setHelp] = useState(false)

  useEffect(() => {
    let waiting = 0 // when G was pressed
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || dialogOpen()) return
      // The physical key, so it also works on an Arabic keyboard.
      const key = e.code.replace('Key', '').toLowerCase()
      if (e.key === '?' || e.key === '؟') { e.preventDefault(); setHelp(true); return }
      if (Date.now() - waiting < 1500 && GO[key]) {
        waiting = 0
        const to = `/admin/${GO[key]}`
        if (pages.some((p) => p.to === to)) { e.preventDefault(); navigate(to) }
        return
      }
      waiting = key === 'g' ? Date.now() : 0
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, pages])

  if (!help) return null
  const kbd = 'inline-block min-w-[1.5rem] text-center text-xs text-white/80 border border-white/[0.15] rounded px-1.5 py-0.5'
  const rows: [string[], string][] = [
    [[tr('Ctrl'), 'K'], tr('Search')],
    [['?'], tr('This list')],
    [[tr('Esc')], tr('Close a window')],
    ...Object.entries(GO).flatMap(([k, path]): [string[], string][] => {
      const page = pages.find((p) => p.to === `/admin/${path}`)
      return page ? [[['G', k.toUpperCase()], page.label]] : []
    }),
  ]
  return (
    <Modal title={tr('Keyboard shortcuts')} sub={tr('For a page, press G, then the letter')} onClose={() => setHelp(false)}>
      <dl className="space-y-2">
        {rows.map(([keys, what]) => (
          <div key={what} className="flex items-center justify-between text-sm text-white/70">
            <dt>{what}</dt>
            <dd className="flex gap-1" dir="ltr">{keys.map((k) => <kbd key={k} className={kbd}>{k}</kbd>)}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  )
}
