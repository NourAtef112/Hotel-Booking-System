import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { isArabic } from '../lib/i18n'

const GAP = 6
const EDGE = 8

/**
 * Places a dropdown panel next to its trigger, on top of the page.
 *
 * Render the panel in a portal on document.body with the returned style: inside a dialog,
 * a table card or a scrolling list it would otherwise be cut off or covered.
 * It opens upwards when there is no room below, and follows its trigger while the page scrolls.
 */
export function useAnchoredPanel(open: boolean, onClose: () => void, maxHeight = 320) {
  const anchor = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' })
  const close = useRef(onClose)
  close.current = onClose

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      if (!anchor.current || !panel.current) return
      const r = anchor.current.getBoundingClientRect()
      const height = Math.min(maxHeight, panel.current.scrollHeight + 2)
      const below = window.innerHeight - r.bottom - GAP - EDGE
      const above = r.top - GAP - EDGE
      const up = height > below && above > below
      const width = Math.max(r.width, panel.current.offsetWidth)
      setStyle({
        position: 'fixed',
        left: Math.max(EDGE, Math.min(isArabic ? r.right - width : r.left, window.innerWidth - width - EDGE)),
        ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
        minWidth: r.width,
        maxHeight: Math.min(maxHeight, up ? above : below),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, maxHeight])

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      const t = e.target as Node
      if (!anchor.current?.contains(t) && !panel.current?.contains(t)) close.current()
    }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])

  return { anchor, panel, style }
}
