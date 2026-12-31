const pad = (n: number) => String(n).padStart(2, '0')

/** YYYY-MM-DD in this computer's time zone (toISOString would give the UTC day). */
export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export type Period = 'month' | 'last30' | 'year'

export const PERIODS: { key: Period; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'year', label: 'This year' },
]

/** [from, to): `to` is the day after the last day counted. */
export function periodRange(p: Period, now = new Date()): [string, string] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
  if (p === 'month') return [isoDay(new Date(y, m, 1)), isoDay(new Date(y, m + 1, 1))]
  if (p === 'year') return [isoDay(new Date(y, 0, 1)), isoDay(new Date(y + 1, 0, 1))]
  return [isoDay(new Date(y, m, d - 29)), isoDay(new Date(y, m, d + 1))]
}

/** The current month and the five before it. */
export function lastSixMonths(now = new Date()): [string, string] {
  const [y, m] = [now.getFullYear(), now.getMonth()]
  return [isoDay(new Date(y, m - 5, 1)), isoDay(new Date(y, m + 1, 1))]
}
