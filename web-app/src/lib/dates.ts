import { locale, tr } from './i18n'
const pad = (n: number) => String(n).padStart(2, '0')

/** The clock at the guest house, whatever this computer's time zone: read it with getDate(), getHours()… */
export const cairoNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }))

/** YYYY-MM-DD in this computer's time zone (toISOString would give the UTC day). */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const DAY_MS = 86_400_000
/** Midnight UTC of an ISO day. Day arithmetic is done in UTC so clock changes never shift a day. */
export const toUtc = (iso: string) => Date.parse(iso + 'T00:00:00Z')
export const addDays = (iso: string, n: number) => new Date(toUtc(iso) + n * DAY_MS).toISOString().slice(0, 10)
export const fmtDay = (iso: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Date(toUtc(iso)).toLocaleDateString(locale('en-GB'), { timeZone: 'UTC', ...opts })

export type Period = 'month' | 'last30' | 'year'

export const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: tr('This month') },
  { key: 'last30', label: tr('Last 30 days') },
  { key: 'year', label: tr('This year') },
]

/** [from, to): `to` is the day after the last day counted. */
export function periodRange(p: Period | 'lastMonth', now = cairoNow()): [string, string] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
  if (p === 'month') return [isoDay(new Date(y, m, 1)), isoDay(new Date(y, m + 1, 1))]
  if (p === 'lastMonth') return [isoDay(new Date(y, m - 1, 1)), isoDay(new Date(y, m, 1))]
  if (p === 'year') return [isoDay(new Date(y, 0, 1)), isoDay(new Date(y + 1, 0, 1))]
  return [isoDay(new Date(y, m, d - 29)), isoDay(new Date(y, m, d + 1))]
}

/** The current month and the five before it. */
export function lastSixMonths(now = cairoNow()): [string, string] {
  const [y, m] = [now.getFullYear(), now.getMonth()]
  return [isoDay(new Date(y, m - 5, 1)), isoDay(new Date(y, m + 1, 1))]
}
