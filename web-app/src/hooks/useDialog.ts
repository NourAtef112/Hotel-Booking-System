import { useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
/** Open dialogs, last one on top. Escape only closes the top one. */
const stack: symbol[] = []

/**
 * Keyboard behaviour of a modal dialog: focus moves in, Tab stays in, Escape closes it,
 * and focus goes back to where it was. Put the ref on the element with role="dialog".
 */
export function useDialog<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const panel = useRef<T>(null)
  const close = useRef(onClose)
  close.current = onClose
  // Read while rendering: an autofocused field has taken the focus by the time effects run.
  const opener = useRef<Element | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current) opener.current = document.activeElement
  wasOpen.current = open

  useEffect(() => {
    if (!open) return
    const me = Symbol('dialog')
    stack.push(me)
    const before = opener.current as HTMLElement | null
    const el = panel.current
    if (el && !el.contains(document.activeElement)) {
      el.tabIndex = -1
      el.focus({ preventScroll: true })
    }

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return
      if (e.defaultPrevented) return
      if (e.key === 'Escape') { close.current(); return }
      // Focus in a dropdown (drawn outside the dialog) is that dropdown's business.
      if (e.key !== 'Tab' || !panel.current?.contains(document.activeElement)) return
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.checkVisibility() && !x.closest('fieldset:disabled'))
      if (items.length === 0) { e.preventDefault(); return }
      const first = items[0], last = items[items.length - 1], at = document.activeElement
      if (e.shiftKey ? at === first || at === panel.current : at === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(me), 1)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [open])

  return panel
}

export const dialogOpen = () => stack.length > 0
