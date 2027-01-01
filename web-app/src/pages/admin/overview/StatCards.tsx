import { useEffect, useRef, useState } from 'react'
import { useGlowCard } from '../../../hooks/useGlowCard'
import { fmtEGP } from '../../../lib/format'

// ─── Count-up hook ───────────────────────────────────────────────────────────

function useCountUp(target: number, enabled: boolean, duration = 1100) {
  const [val, setVal] = useState(0)
  const raf = useRef<number>(0)
  useEffect(() => {
    if (!enabled) return
    const start = performance.now()
    const from = 0
    const tick = (now: number) => {
      const p = Math.min((now - start) / duration, 1)
      const eased = 1 - Math.pow(1 - p, 4)       // ease-out quart
      setVal(Math.round(from + eased * (target - from)))
      if (p < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [target, enabled, duration])
  return val
}

// ─── Animated Stat Card ──────────────────────────────────────────────────────

export function StatCard({
  label, target, suffix = '', sub, accent, accentBg, loading, delay,
}: {
  label: string
  target: number
  suffix?: string
  sub?: string
  accent: string
  accentBg?: string
  loading: boolean
  delay: number
}) {
  const count = useCountUp(target, !loading)
  const glow = useGlowCard()
  return (
    <div
      ref={glow.ref}
      onMouseMove={glow.onMouseMove}
      onMouseLeave={glow.onMouseLeave}
      className={`card-float glass rounded-2xl p-5 border border-white/[0.06] shadow-glass relative overflow-hidden ${accentBg ?? ''}`}
      style={{ animation: `slideUp 0.55s cubic-bezier(0.16,1,0.3,1) ${delay}ms both` }}
    >
      {/* Subtle corner glow */}
      <div className="absolute -top-6 -end-6 w-20 h-20 rounded-full blur-2xl opacity-20"
        style={{ background: accentBg ? undefined : 'rgba(255,255,255,0.04)' }} />

      <p className="text-[11px] text-white/35 uppercase tracking-wider font-medium mb-3 relative z-10">{label}</p>
      {loading
        ? <div className="h-9 w-20 bg-white/[0.06] rounded-lg animate-pulse" />
        : (
          <p className={`text-4xl rtl:text-3xl font-bold tracking-tight relative z-10 ${accent}`}>
            {count.toLocaleString('en-EG')}{suffix}
          </p>
        )
      }
      {sub && !loading && (
        <p className="text-xs text-white/25 mt-1.5 relative z-10">{sub}</p>
      )}
    </div>
  )
}

// ─── Revenue Card ────────────────────────────────────────────────────────────

export function RevenueCard({
  label, amount, sub, accent, borderColor, bgColor, loading, delay,
}: {
  label: string
  amount: number
  sub: string
  accent: string
  borderColor: string
  bgColor: string
  loading: boolean
  delay: number
}) {
  const count = useCountUp(amount, !loading, 1300)
  const glow = useGlowCard()

  return (
    <div
      ref={glow.ref}
      onMouseMove={glow.onMouseMove}
      onMouseLeave={glow.onMouseLeave}
      className={`card-float glass rounded-2xl p-5 shadow-glass relative overflow-hidden border ${borderColor} ${bgColor}`}
      style={{ animation: `slideUp 0.55s cubic-bezier(0.16,1,0.3,1) ${delay}ms both` }}
    >
      {/* Shimmer overlay */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.04]"
        style={{
          background: 'linear-gradient(105deg, transparent 40%, rgba(255,255,255,0.8) 50%, transparent 60%)',
          backgroundSize: '400% 100%',
          animation: 'shimmerSlide 4s linear infinite',
        }}
      />

      <div className="flex items-center justify-between mb-3 relative z-10">
        <p className="text-[11px] text-white/35 uppercase tracking-wider font-medium">{label}</p>
        <span className="w-1.5 h-1.5 rounded-full animate-glow-pulse" style={{ backgroundColor: accent.replace('text-','').includes('emerald') ? '#10b981' : '#f59e0b' }} />
      </div>

      {loading
        ? <div className="h-9 w-36 bg-white/[0.06] rounded-lg animate-pulse" />
        : (
          <p className={`text-4xl rtl:text-3xl font-bold tracking-tight relative z-10 ${accent}`}>
            {fmtEGP(count)}
          </p>
        )
      }
      <p className="text-xs text-white/25 mt-1.5 relative z-10">{sub}</p>
    </div>
  )
}

