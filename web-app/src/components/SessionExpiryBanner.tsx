import { useEffect, useState } from 'react'
import { endSession, getTokenExpiry } from '../lib/auth'
import { tr } from '../lib/i18n'

/** Show the warning this long before the token expires. */
const WARN_BEFORE_MS = 10 * 60 * 1000
const TICK_MS = 15 * 1000

function minutesLeft(ms: number) {
  return Math.max(1, Math.ceil(ms / 60_000))
}

/**
 * Warns staff before their session (JWT) expires, and ends it cleanly at expiry
 * instead of letting the next request fail. Re-checks the token on every tick,
 * so signing in again in another tab is picked up automatically.
 */
export default function SessionExpiryBanner() {
  const [remaining, setRemaining] = useState<number | null>(null)

  useEffect(() => {
    function check() {
      const expiry = getTokenExpiry()
      if (expiry === null) return setRemaining(null)
      const left = expiry - Date.now()
      if (left <= 0) return endSession('expired')
      setRemaining(left)
    }
    check()
    const id = setInterval(check, TICK_MS)
    const onFocus = () => check()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  if (remaining === null || remaining > WARN_BEFORE_MS) return null

  const mins = minutesLeft(remaining)
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center gap-3 px-4 md:px-6 py-2.5 bg-amber-500/10 border-b border-amber-500/25 text-amber-300 text-sm"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6v6l4 2" />
      </svg>
      <span className="flex-1 min-w-0">
        {tr('Your session expires in {0} minute{1}. Sign in again to keep working without losing unsaved changes.', mins, mins === 1 ? '' : 's')}
      </span>
      <button
        onClick={() => endSession()}
        className="px-3 py-1 rounded-lg text-xs font-semibold border border-amber-500/40 hover:bg-amber-500/20 transition-colors"
      >
        {tr('Sign in again')}
      </button>
    </div>
  )
}
