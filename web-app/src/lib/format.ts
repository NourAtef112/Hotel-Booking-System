import { tr } from './i18n'
/** Short amount for cards and tables: 1.2K EGP. */
export function fmtEGP(n: number): string {
  if (n >= 1_000_000) return tr('{0}M EGP', (n / 1_000_000).toFixed(1))
  if (n >= 1_000) return tr('{0}K EGP', (n / 1_000).toFixed(1))
  return tr('{0} EGP', Math.round(n).toLocaleString('en-EG'))
}

export function calcNights(start: string, end: string): number {
  return Math.max(0, Math.round((new Date(end + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime()) / 86_400_000))
}

export function initials(name: string): string {
  return name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()
}
