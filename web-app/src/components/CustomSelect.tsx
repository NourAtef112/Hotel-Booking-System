import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPanel } from '../hooks/useAnchoredPanel'
import { tr } from '../lib/i18n'

interface Option {
  value: string
  label: string
}

interface CustomSelectProps {
  value: string
  onChange: (value: string) => void
  options: Option[]
  placeholder?: string
  className?: string
  /** What the field is, for screen readers (when there is no visible label). */
  ariaLabel?: string
  title?: string
  disabled?: boolean
  /** 'sm' for table rows and cards. */
  size?: 'md' | 'sm'
}

export default function CustomSelect({
  value,
  onChange,
  options,
  placeholder = tr('Select…'),
  className = '',
  ariaLabel,
  title,
  disabled = false,
  size = 'md',
}: CustomSelectProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { anchor, panel, style } = useAnchoredPanel(open, () => setOpen(false))

  const selected = options.find(o => o.value === value)
  const sm = size === 'sm'

  // The keyboard starts on the current choice.
  useEffect(() => {
    if (!open) return
    const items = panel.current
    const first = items?.querySelector<HTMLElement>('[aria-selected="true"]') ?? items?.querySelector<HTMLElement>('[role="option"]')
    first?.focus({ preventScroll: true })
    first?.scrollIntoView({ block: 'nearest' })
  }, [open, panel])

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!disabled) setOpen(true) }
      return
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return } // not the dialog behind it
    if (e.key === 'Tab') { setOpen(false); return }
    const items = [...(panel.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? Math.min(at + 1, items.length - 1)
      : e.key === 'ArrowUp' ? Math.max(at - 1, 0)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : e.key.length === 1 && e.key !== ' ' ? options.findIndex(o => o.label.toLowerCase().startsWith(e.key.toLowerCase()))
      : -1
    if (to >= 0) { e.preventDefault(); items[to]?.focus() }
  }

  return (
    <div ref={anchor} className={`relative ${className}`} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${selected?.label ?? placeholder}` : undefined}
        onClick={() => setOpen(prev => !prev)}
        className={`
          flex items-center justify-between w-full h-full
          border text-white transition-all duration-200 text-start
          focus:outline-none focus-visible:border-primary/50
          disabled:opacity-50 disabled:cursor-not-allowed
          ${sm ? 'gap-2 rounded-lg px-3 py-1.5 text-xs' : 'gap-3 rounded-xl px-4 py-2.5 text-sm'}
          ${open
            ? 'border-primary/50 bg-white/[0.06]'
            : 'border-white/[0.08] bg-white/[0.04] enabled:hover:border-white/[0.15] enabled:hover:bg-white/[0.06]'
          }
        `}
      >
        <span className={`truncate ${selected?.value ? 'text-white' : 'text-white/40'}`}>
          {selected?.label ?? placeholder}
        </span>
        <svg
          width={sm ? 12 : 14} height={sm ? 12 : 14}
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          className={`flex-shrink-0 text-white/30 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && createPortal(
        <div ref={panel} role="listbox" aria-label={ariaLabel} style={style}
          className="z-[200] w-max max-w-xs dropdown-panel rounded-xl overflow-y-auto">
          {options.map(option => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={value === option.value}
              onClick={() => { if (option.value !== value) onChange(option.value); close() }}
              className={`
                w-full text-start transition-colors duration-150
                flex items-center justify-between gap-3
                focus:outline-none
                ${sm ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'}
                ${value === option.value
                  ? 'text-primary bg-primary/15 focus:bg-primary/20'
                  : 'text-white/70 hover:text-white hover:bg-white/[0.08] focus:text-white focus:bg-white/[0.08]'
                }
              `}
            >
              {option.label}
              {value === option.value && (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-primary flex-shrink-0">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
