import { isArabic, tr } from '../lib/i18n'
import { useState, type KeyboardEvent } from 'react'

export interface ChartPoint { label: string; tick: string; value: number }

/** Round step so the axis reads 0 / 25 / 50… */
function niceMax(v: number): number {
  if (v <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 2.5, 4, 5, 8, 10].map((m) => m * p).find((m) => m >= v)!
}

/**
 * One measure over time, as bars on one axis. The value under the pointer (or the
 * arrow keys) shows above the chart; the table below holds every number.
 */
export default function ReportChart({ title, points, color, format, max }: {
  title: string; points: ChartPoint[]; color: string; format: (v: number) => string; max?: number
}) {
  const [at, setAt] = useState<number | null>(null)
  const top = max ?? niceMax(Math.max(...points.map((p) => p.value), 0))
  const every = Math.ceil(points.length / (isArabic ? 7 : 12))  // Arabic month names are longer
  const shown = at === null ? null : points[at]
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    setAt((i) => Math.min(points.length - 1, Math.max(0, i === null ? 0 : i + step)))
  }

  return (
    <figure className="glass rounded-2xl p-5 break-inside-avoid" data-testid="report-chart">
      <figcaption className="flex items-baseline justify-between gap-3 mb-4 h-5">
        <span className="text-sm font-semibold text-white">{title}</span>
        <span className="text-xs text-white/50" aria-live="polite">
          {shown && <><strong className="text-white font-semibold">{format(shown.value)}</strong> · {shown.label}</>}
        </span>
      </figcaption>
      <div className="flex gap-2" dir="ltr">
        <div className="relative w-12 h-40 text-[10px] text-white/40 tabular-nums" aria-hidden>
          {[1, 0.5, 0].map((t) => (
            <span key={t} className="absolute end-0 translate-y-1/2" style={{ bottom: `${t * 100}%` }}>{format(top * t).replace(tr('{0} EGP', ''), '')}</span>
          ))}
        </div>
        <div className="flex-1 min-w-0">
          <div role="img" tabIndex={0} aria-label={`${title}. ${points.map((p) => `${p.label}: ${format(p.value)}`).join('; ')}`}
            className="relative h-40 flex items-end focus:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded"
            onKeyDown={onKey} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}>
            {[1, 0.5, 0].map((t) => (
              <span key={t} className="absolute inset-x-0 border-t border-white/[0.08] pointer-events-none" style={{ bottom: `${t * 100}%` }} />
            ))}
            {points.map((p, i) => (
              // The whole column is the target, not just the painted bar.
              <div key={p.label} className="relative flex-1 h-full flex items-end justify-center px-px" onPointerEnter={() => setAt(i)}>
                <span className={`w-full max-w-[24px] rounded-t transition-opacity ${at !== null && at !== i ? 'opacity-50' : ''}`}
                  style={{ height: `${Math.min(100, (p.value / top) * 100)}%`, background: color }} />
              </div>
            ))}
          </div>
          <div className="flex mt-1.5 h-4" aria-hidden>
            {points.map((p, i) => (
              <span key={p.label} className="relative flex-1">
                {i % every === 0 && <span className="absolute left-1/2 -translate-x-1/2 text-[10px] text-white/40 whitespace-nowrap">{p.tick}</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  )
}
