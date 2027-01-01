import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDialog } from '../hooks/useDialog'
import { tr } from '../lib/i18n'

/** The building blocks every page shares. */

export const inputClass =
  'w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 focus:bg-white/[0.06] transition-all'

const LOOK = {
  primary: 'text-white bg-primary border-primary hover:bg-primary-dark shadow-glow-sm',
  quiet: 'text-white/60 bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.08]',
  danger: 'text-white bg-red-600 border-red-600 hover:bg-red-700',
}

export function Button({ look = 'quiet', small, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof LOOK; small?: boolean
}) {
  return (
    <button type="button" {...rest}
      className={`${small ? 'px-3 py-1.5 rounded-lg text-xs font-semibold' : 'px-5 py-2.5 rounded-xl text-sm font-medium'} border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${LOOK[look]} ${className}`} />
  )
}

/** A labelled form field with its error. */
export function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <p className="block text-xs font-medium text-white/50 uppercase tracking-wider mb-2">{label}</p>
      {children}
      {error && <p role="alert" className="mt-1.5 text-xs text-red-400">{error}</p>}
    </div>
  )
}

/** A centred dialog. Escape, a click outside and the ✕ close it. */
export function Modal({ title, sub, onClose, footer, wide, children }: {
  title: string; sub?: string; onClose: () => void; footer?: ReactNode; wide?: boolean; children: ReactNode
}) {
  const panel = useDialog<HTMLDivElement>(true, onClose)
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm animate-[fadeIn_0.2s_ease-out_both]" onClick={onClose} />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title}
        className={`relative w-full ${wide ? 'max-w-lg' : 'max-w-md'} max-h-[90vh] flex flex-col glass-strong rounded-2xl shadow-glass focus:outline-none animate-[slideUp_0.25s_ease_both]`}>
        <div className="flex items-center justify-between gap-3 px-6 py-5 border-b border-white/[0.06] shrink-0">
          <div>
            <h2 className="text-base font-semibold text-white">{title}</h2>
            {sub && <p className="text-xs text-white/40 mt-0.5">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label={tr('Close')}
            className="w-8 h-8 shrink-0 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] flex items-center justify-center text-white/40 hover:text-white transition-all">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-6 py-5">{children}</div>
        {footer && <div className="px-6 py-4 border-t border-white/[0.06] flex gap-3 shrink-0">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

/** Something failed to load, or to save. */
export function ErrorState({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
        <circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" />
      </svg>
      <span className="flex-1">{children}</span>
      {onRetry && <Button small onClick={onRetry}>{tr('Try again')}</Button>}
    </div>
  )
}

export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-white/20" aria-hidden="true">
        <path d="M4 13l2.5-8h11L20 13v6H4zM4 13h5a3 3 0 006 0h5" />
      </svg>
      <p className="text-sm text-white/40">{children}</p>
      {action}
    </div>
  )
}

export function Skeleton({ className = 'h-16' }: { className?: string }) {
  return <div className={`rounded-xl bg-white/[0.03] animate-pulse ${className}`} />
}
