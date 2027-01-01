import ar from './ar.json'
import arServer from './ar.server.json'

/**
 * English and Arabic.
 *
 * `tr('Room {0} is free', number)` gives the text in the language of this visit. The English text is
 * the key; the Arabic is in ar.json, and a text missing there shows in English.
 * The language is read once, when the page loads: setLanguage() saves it and reloads. That way labels
 * kept in constants are translated too.
 *
 * Arabic has more plural forms than English. In ar.json `{0|one|two|few|many}` picks the form for
 * number 0 and writes the number where the form has a #:  "{0|ليلة|ليلتان|# ليالٍ|# ليلة}".
 */
export type Language = 'en' | 'ar'
type Arg = string | number | boolean | null | undefined

const KEY = 'language'
const saved = (): Language => {
  try { return localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en' } catch { return 'en' }
}
export const language: Language = saved()
export const isArabic = language === 'ar'

const ARABIC: Record<string, string> = ar
/** Sentences the server writes (backend/app): errors and notifications. */
const SERVER: Record<string, string> = arServer
/** Room numbers, prices and IDs stay in 0–9, as on the doors and the papers. */
export const locale = (english: 'en-GB' | 'en-US') => (isArabic ? 'ar-EG-u-nu-latn' : english)

export function setLanguage(next: Language) {
  localStorage.setItem(KEY, next)
  window.location.reload()
}

/** Between a first and a second value, pointing the way the text is read. */
export const ARROW = isArabic ? '←' : '→'

/** A value read left to right, such as a phone number: inside Arabic text its parts would change places. */
export const ltr = (text: string | null | undefined) => (isArabic && text ? `\u2066${text}\u2069` : text ?? '')

/** The same for the #12, 2026-01-31, +5 and 40% in a sentence. */
const keepOrder = (text: string) => (isArabic
  ? text.replace(/#\d+|\b\d{4}-\d\d-\d\d\b|[+−-]?\d[\d.,]*%|(?<![\d\w])[+−-]\d[\d.,]*/g, (value) => ltr(value))
  : text)

const show = (a: Arg) => (a === null || a === undefined || typeof a === 'boolean' ? '' : String(a))

function plural(a: Arg, forms: string[]): string {
  const n = Number(show(a).replace(/,/g, ''))
  const rest = n % 100
  const form = n === 1 ? 0 : n === 2 ? 1 : rest >= 3 && rest <= 10 ? 2 : 3
  return forms[form].replace('#', show(a))
}

function fill(text: string, args: Arg[]): string {
  return text.replace(/\{(\d+)((?:\|[^{}|]*){4})?\}/g, (_, i: string, forms?: string) =>
    forms ? plural(args[Number(i)], forms.slice(1).split('|')) : show(args[Number(i)]))
}

export function tr(text: string, ...args: Arg[]): string {
  return keepOrder(fill((isArabic && ARABIC[text]) || text, args))
}

// ── Texts written by the server (errors, notifications) ──────────────────────

const escape = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
/** Keys with places, turned round: they find the English sentence and take the values out of it. */
const patterns = isArabic
  ? Object.keys(SERVER).filter((k) => /\{\d\}/.test(k))
    .sort((a, b) => b.length - a.length)
    .map((k) => ({ key: k, places: [...k.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1])), find: new RegExp(`^${escape(k).replace(/\{\d\}/g, '(.+?)')}$`, 's') }))
  : []
const MONTH = /\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g

function serverPart(text: string): string {
  const whole = SERVER[text] ?? ARABIC[text]
  if (whole) return whole
  for (const { key, places, find } of patterns) {
    const m = find.exec(text)
    if (!m) continue
    const args: string[] = []
    places.forEach((place, i) => { args[place] = serverPart(m[i + 1]) })
    return fill(SERVER[key], args)
  }
  return text.replace(MONTH, (_, d: string, month: string) => `${d} ${ARABIC[month] ?? month}`)
}

/** A sentence that came from the server in English. Its parts may be joined with " · ". */
export function trServer(text: string): string {
  if (!isArabic) return text
  return SERVER[text] ?? ARABIC[text] ?? keepOrder(text.split(' · ').map(serverPart).join(' · '))
}

document.documentElement.lang = language
document.documentElement.dir = isArabic ? 'rtl' : 'ltr'
