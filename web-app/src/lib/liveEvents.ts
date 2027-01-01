import { getToken } from './auth'

/**
 * The dashboard's live connection: GET /api/admin/events (Server-Sent Events).
 *
 * Read with fetch rather than EventSource so the token goes in the Authorization
 * header (never in a URL, where it would end up in logs). Reconnects with
 * backoff; after any gap it asks the caller to resync, since events may have
 * been missed while away.
 */

export type LiveStatus = 'connecting' | 'live' | 'offline'

export interface LiveChange {
  id: number
  action: string
  entity: string
  entity_id: number | null
  user_id: number | null
}

interface Handlers {
  onChange: (c: LiveChange) => void
  onResync: () => void
  onStatus: (s: LiveStatus) => void
}

const BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'
const MAX_DELAY = 30_000

function parse(block: string): { event: string; data: string } | null {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue                 // heartbeat comment
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
  }
  return data.length ? { event, data: data.join('\n') } : null
}

/** Start the connection; returns a function that closes it for good. */
export function connectLive(h: Handlers): () => void {
  let stopped = false
  let ctrl: AbortController | null = null
  let wake: (() => void) | null = null
  let everLive = false

  const sleep = (ms: number) => new Promise<void>((resolve) => {
    const t = window.setTimeout(resolve, ms)
    wake = () => { window.clearTimeout(t); resolve() }
  })

  async function run() {
    let delay = 1000
    while (!stopped) {
      const token = getToken()
      if (!token) { h.onStatus('offline'); return }
      ctrl = new AbortController()
      let opened = false
      try {
        const res = await fetch(`${BASE}/api/admin/events`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal: ctrl.signal,
          cache: 'no-store',
        })
        // Session problems are handled by the API client on the next request.
        if (res.status === 401 || res.status === 403) { h.onStatus('offline'); return }
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
        let buf = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buf += value.replace(/\r\n/g, '\n')
          let cut: number
          while ((cut = buf.indexOf('\n\n')) >= 0) {
            const ev = parse(buf.slice(0, cut))
            buf = buf.slice(cut + 2)
            if (!ev) continue
            if (ev.event === 'hello') {
              opened = true
              delay = 1000
              h.onStatus('live')
              if (everLive) h.onResync()   // back after a gap: catch up
              everLive = true
            } else if (ev.event === 'change') {
              try { h.onChange(JSON.parse(ev.data) as LiveChange) } catch { /* malformed: ignore */ }
            } else if (ev.event === 'resync') {
              h.onResync()
            }
          }
        }
      } catch {
        if (stopped) return
      }
      if (stopped) return
      // A stream that was open ended normally (token deadline): reconnect at once.
      h.onStatus(opened ? 'connecting' : 'offline')
      await sleep(opened ? 300 : delay)
      if (!opened) delay = Math.min(delay * 2, MAX_DELAY)
    }
  }

  h.onStatus('connecting')
  void run()
  return () => {
    stopped = true
    ctrl?.abort()
    wake?.()
  }
}
