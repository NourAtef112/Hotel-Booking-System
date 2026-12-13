const TOKEN_KEY = 'ejust_admin_token'

/** Why the user was sent to the login page; shown as a notice there. */
export type LogoutReason = 'expired' | 'not_staff' | 'disabled'

export interface TokenPayload {
  sub?: string
  /** Expiry, seconds since epoch (standard JWT claim). */
  exp?: number
  [claim: string]: unknown
}

export function saveToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

/**
 * Decode a JWT's payload without verifying it. The server is the only judge of
 * validity; the client reads `exp` just to avoid using a token it knows is dead.
 */
export function getTokenPayload(token: string | null = getToken()): TokenPayload | null {
  if (!token) return null
  const part = token.split('.')[1]
  if (!part) return null
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')
    const json = decodeURIComponent(
      Array.from(atob(b64), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    )
    const payload = JSON.parse(json)
    return payload && typeof payload === 'object' ? (payload as TokenPayload) : null
  } catch {
    return null
  }
}

/** Expiry as epoch milliseconds, or null if the token has no readable `exp`. */
export function getTokenExpiry(token: string | null = getToken()): number | null {
  const exp = getTokenPayload(token)?.exp
  return typeof exp === 'number' ? exp * 1000 : null
}

/**
 * True when there is no usable token: missing, malformed, or past `exp`.
 * A token without `exp` is treated as usable and left to the server to judge.
 */
export function isTokenExpired(token: string | null = getToken(), now = Date.now()): boolean {
  if (!token || !getTokenPayload(token)) return true
  const expiry = getTokenExpiry(token)
  return expiry !== null && expiry <= now
}

/** Only allow in-app dashboard paths as a post-login destination (no open redirects). */
export function safeNextPath(next: string | null | undefined): string | null {
  return next && next.startsWith('/admin') && !next.startsWith('//') ? next : null
}

/** Login URL that brings the user back to where they were. */
export function loginUrl(reason?: LogoutReason, next = window.location.pathname + window.location.search): string {
  const params = new URLSearchParams()
  if (reason) params.set('reason', reason)
  const safe = safeNextPath(next)
  if (safe) params.set('next', safe)
  const qs = params.toString()
  return '/login' + (qs ? `?${qs}` : '')
}

let redirecting = false

/**
 * End the session and do a full navigation to the login page. Safe to call from
 * several failing requests at once: only the first one redirects.
 */
export function endSession(reason?: LogoutReason) {
  clearToken()
  if (redirecting || window.location.pathname === '/login') return
  redirecting = true
  window.location.assign(loginUrl(reason))
}

/**
 * Called once on app boot. Reads ?t=<jwt> from the URL (used by the Framer
 * staff-login hand-off), saves it if it is still valid, then removes the param
 * so the token isn't left in the address bar, history, or referrers.
 */
export function initFromUrl() {
  const params = new URLSearchParams(window.location.search)
  const t = params.get('t')
  if (t === null) return
  if (!isTokenExpired(t)) saveToken(t)
  params.delete('t')
  const clean = params.toString()
  const newUrl = window.location.pathname + (clean ? `?${clean}` : '') + window.location.hash
  window.history.replaceState({}, '', newUrl)
}
