import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPanel } from '../hooks/useAnchoredPanel'
import { locale, tr } from '../lib/i18n'
import { cairoNow } from '../lib/dates'

const DAYS_SHORT = [tr('Su'), tr('Mo'), tr('Tu'), tr('We'), tr('Th'), tr('Fr'), tr('Sa')]
const MONTHS = [
  tr('January'), tr('February'), tr('March'), tr('April'), tr('May'), tr('June'),
  tr('July'), tr('August'), tr('September'), tr('October'), tr('November'), tr('December'),
]

interface DatePickerProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  min?: string
  max?: string
  className?: string
  /** What the date is, for screen readers (when there is no visible label). */
  ariaLabel?: string
  /** false when the date is required: no Clear button. */
  clearable?: boolean
  size?: 'md' | 'sm'
}

function parseLocal(str: string): Date | null {
  if (!str) return null
  const [y, m, d] = str.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

function toYMD(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function formatDisplay(str: string): string {
  const d = parseLocal(str)
  if (!d) return ''
  return d.toLocaleDateString(locale('en-US'), { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function DatePicker({
  value,
  onChange,
  placeholder = tr('Select date'),
  min,
  max,
  className = '',
  ariaLabel,
  clearable = true,
  size = 'md',
}: DatePickerProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { anchor, panel, style } = useAnchoredPanel(open, () => setOpen(false), 420)
  const sm = size === 'sm'

  const today = cairoNow()
  const selected = parseLocal(value)
  const minDate = parseLocal(min ?? '')
  const maxDate = parseLocal(max ?? '')

  const [viewYear, setViewYear] = useState(selected?.getFullYear() ?? today.getFullYear())
  const [viewMonth, setViewMonth] = useState(selected?.getMonth() ?? today.getMonth())

  useEffect(() => {
    if (selected) {
      setViewYear(selected.getFullYear())
      setViewMonth(selected.getMonth())
    }
  }, [value])

  function pick(date: string) {
    onChange(date)
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  function prevMonth() {
    if (viewMonth === 0) { setViewMonth(11); setViewYear(y => y - 1) }
    else setViewMonth(m => m - 1)
  }
  function nextMonth() {
    if (viewMonth === 11) { setViewMonth(0); setViewYear(y => y + 1) }
    else setViewMonth(m => m + 1)
  }

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay()
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()

  // Build cell array: nulls for leading blanks, then day numbers
  const cells: (number | null)[] = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ]
  while (cells.length % 7 !== 0) cells.push(null)

  function isDisabled(day: number) {
    const date = new Date(viewYear, viewMonth, day)
    return (!!minDate && date < minDate) || (!!maxDate && date > maxDate)
  }
  function isSelected(day: number) {
    return !!selected &&
      selected.getFullYear() === viewYear &&
      selected.getMonth() === viewMonth &&
      selected.getDate() === day
  }
  function isToday(day: number) {
    return today.getFullYear() === viewYear &&
      today.getMonth() === viewMonth &&
      today.getDate() === day
  }

  return (
    <div ref={anchor} className={`relative ${className}`}
      onKeyDown={(e) => {
        if (!open || e.key !== 'Escape') return
        e.stopPropagation() // closes the calendar, not the dialog behind it
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
      }}>
      {/* Trigger button */}
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${value ? formatDisplay(value) : tr('not set')}` : undefined}
        onClick={() => setOpen(p => !p)}
        className={`
          flex items-center w-full h-full
          border transition-all duration-200 text-start whitespace-nowrap
          focus:outline-none focus-visible:border-primary/50
          disabled:opacity-50 disabled:cursor-not-allowed
          ${sm ? 'gap-2 rounded-lg px-3 py-1.5 text-xs' : 'gap-2.5 rounded-xl px-4 py-2.5 text-sm'}
          ${open
            ? 'border-primary/50 bg-white/[0.06]'
            : 'border-white/[0.08] bg-white/[0.04] enabled:hover:border-white/[0.15] enabled:hover:bg-white/[0.06]'
          }
        `}
      >
        <svg
          width="14" height="14" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" strokeWidth="2"
          className="flex-shrink-0 text-white/30"
        >
          <rect x="3" y="4" width="18" height="18" rx="2"/>
          <path d="M16 2v4M8 2v4M3 10h18"/>
        </svg>
        <span className={value ? 'text-white' : 'text-white/40'}>
          {value ? formatDisplay(value) : placeholder}
        </span>
      </button>

      {/* Calendar panel */}
      {open && createPortal(
      <div ref={panel} role="dialog" aria-label={ariaLabel ?? placeholder} style={style}
        className="z-[200] dropdown-panel rounded-2xl p-4 w-[17rem] overflow-y-auto">
        {/* Month / year navigation */}
        <div className="flex items-center justify-between mb-4">
          <button
            type="button"
            onClick={prevMonth}
            aria-label={tr('Previous month')}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-white/30 hover:text-white hover:bg-white/[0.07] transition-all"
          >
            <svg className="rtl:-scale-x-100" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M15 18l-6-6 6-6"/>
            </svg>
          </button>

          <span className="text-sm font-semibold text-white tracking-tight">
            {MONTHS[viewMonth]} {viewYear}
          </span>

          <button
            type="button"
            onClick={nextMonth}
            aria-label={tr('Next month')}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-white/30 hover:text-white hover:bg-white/[0.07] transition-all"
          >
            <svg className="rtl:-scale-x-100" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M9 18l6-6-6-6"/>
            </svg>
          </button>
        </div>

        {/* Weekday headers */}
        <div className="grid grid-cols-7 mb-1.5">
          {DAYS_SHORT.map(d => (
            <div
              key={d}
              className="text-center text-[10px] font-medium text-white/20 py-1 uppercase tracking-widest"
            >
              {d}
            </div>
          ))}
        </div>

        {/* Day grid */}
        <div className="grid grid-cols-7 gap-y-0.5">
          {cells.map((day, i) => {
            if (day === null) return <div key={i} />

            const disabled = isDisabled(day)
            const sel = isSelected(day)
            const tod = isToday(day)

            return (
              <button
                key={i}
                type="button"
                disabled={disabled}
                onClick={() => pick(toYMD(viewYear, viewMonth, day))}
                className={`
                  h-8 w-full rounded-lg text-xs font-medium transition-all duration-100
                  ${disabled
                    ? 'text-white/15 cursor-not-allowed'
                    : sel
                      ? 'bg-primary text-white shadow-glow-sm scale-105'
                      : tod
                        ? 'text-primary border border-primary/25 hover:bg-primary/10'
                        : 'text-white/55 hover:text-white hover:bg-white/[0.07]'
                  }
                `}
              >
                {day}
              </button>
            )
          })}
        </div>

        {/* Footer: selected label + clear */}
        <div className={`
          flex items-center justify-between
          transition-all duration-200
          ${value && clearable ? 'mt-3 pt-3 border-t border-white/[0.08] opacity-100' : 'h-0 overflow-hidden opacity-0'}
        `}>
          <span className="text-xs text-white/30">{formatDisplay(value)}</span>
          <button
            type="button"
            onClick={() => pick('')}
            className="text-xs text-white/25 hover:text-red-400 transition-colors"
          >
            {tr('Clear')}
          </button>
        </div>
      </div>,
      document.body,
      )}
    </div>
  )
}
