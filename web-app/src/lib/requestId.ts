/** An id for one form. crypto.randomUUID only exists on https or localhost. */
export const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`

const KEEP_MS = 10 * 60_000
const waiting = new Map<string, { id: string; at: number }>()

/**
 * Save something new without saving it twice. The server makes one thing for each request_id.
 * The same values get the same id until the server has answered: a double click, or trying again
 * after the connection was lost, returns what the first try made. After an answer, the same
 * values are a new wish (a second towel task, sending a failed e-mail again).
 */
export async function once<T>(form: unknown, send: (request_id: string) => Promise<T>): Promise<T> {
  const key = JSON.stringify(form)
  for (const [k, { at }] of waiting) if (Date.now() - at > KEEP_MS) waiting.delete(k)
  const id = waiting.get(key)?.id ?? newId()
  waiting.set(key, { id, at: Date.now() })
  const answered = () => { if (waiting.get(key)?.id === id) waiting.delete(key) }
  try {
    const result = await send(id)
    answered()
    return result
  } catch (err) {
    // 5xx can come from a proxy that gave up waiting while the server went on to save it.
    const status = (err as { response?: { status?: number } }).response?.status
    if (status && status < 500) answered()
    throw err
  }
}
