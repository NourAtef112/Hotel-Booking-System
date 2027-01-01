
// ─── Bar Chart ───────────────────────────────────────────────────────────────

export function BarChart({ data, visible, isDark }: { data: { label: string; count: number }[]; visible: boolean; isDark: boolean }) {
  const max = Math.max(...data.map(d => d.count), 1)
  const W = 520, H = 170
  const pad = { t: 28, r: 12, b: 32, l: 28 }
  const cw = W - pad.l - pad.r
  const ch = H - pad.t - pad.b
  const slot = cw / data.length
  const gap = slot * 0.38

  const gridColor   = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)'
  const labelMuted  = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(13,13,18,0.35)'
  const labelBright = isDark ? 'rgba(255,255,255,0.65)' : 'rgba(13,13,18,0.80)'
  const trackFill   = isDark ? 'white'                  : 'black'
  const emptyFill   = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)'

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <defs>
        <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#B30000" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#B30000" stopOpacity="0.3" />
        </linearGradient>
      </defs>

      {[0, 0.25, 0.5, 0.75, 1].map(t => {
        const y = pad.t + ch * (1 - t)
        return (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y} y2={y}
              stroke={gridColor} strokeWidth="1" strokeDasharray="4 4" />
            <text x={pad.l - 6} y={y + 3.5} textAnchor="end"
              fill={labelMuted} fontSize="9" fontFamily="system-ui">
              {Math.round(max * t)}
            </text>
          </g>
        )
      })}

      {data.map((d, i) => {
        const barH = Math.max((d.count / max) * ch, d.count > 0 ? 3 : 0)
        const x = pad.l + i * slot + gap / 2
        const y = pad.t + ch - barH
        const w = slot - gap
        const delay = visible ? i * 70 : 0

        return (
          <g key={i}>
            <rect x={x} y={pad.t} width={w} height={ch}
              fill={trackFill} fillOpacity="0.015" rx="4" />
            <rect x={x} y={y} width={w} height={barH} rx="4"
              fill={d.count > 0 ? 'url(#barGrad)' : emptyFill}
              style={{
                transformBox: 'fill-box',
                transformOrigin: 'center bottom',
                animation: visible ? `barGrow 0.65s cubic-bezier(0.34,1.56,0.64,1) ${delay}ms both` : 'none',
              }}
            />
            {d.count > 0 && (
              <text x={x + w / 2} y={y - 7} textAnchor="middle"
                fill={labelBright} fontSize="10" fontFamily="system-ui" fontWeight="600"
                style={{ animation: visible ? `fadeIn 0.4s ease ${delay + 300}ms both` : 'none' }}>
                {d.count}
              </text>
            )}
            <text x={x + w / 2} y={H - 7} textAnchor="middle"
              fill={labelMuted} fontSize="10" fontFamily="system-ui">
              {d.label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

// ─── Line/area chart ─────────────────────────────────────────────────────────

export function LineChart({ data, visible, isDark }: { data: { label: string; value: number }[]; visible: boolean; isDark: boolean }) {
  const max = Math.max(...data.map(d => d.value), 1)
  const W = 520, H = 110
  const pad = { t: 16, r: 12, b: 26, l: 10 }
  const cw = W - pad.l - pad.r
  const ch = H - pad.t - pad.b

  const pts = data.map((d, i) => ({
    x: pad.l + (data.length > 1 ? i / (data.length - 1) : 0.5) * cw,
    y: pad.t + ch - (d.value / max) * ch,
    ...d,
  }))

  const lineStr = pts.map(p => `${p.x},${p.y}`).join(' ')
  const areaStr = [
    `${pts[0]?.x},${pad.t + ch}`,
    ...pts.map(p => `${p.x},${p.y}`),
    `${pts[pts.length - 1]?.x},${pad.t + ch}`,
  ].join(' ')

  // Approximate polyline length for dasharray animation
  const lineLen = pts.reduce((len, p, i) => {
    if (i === 0) return 0
    const prev = pts[i - 1]
    return len + Math.hypot(p.x - prev.x, p.y - prev.y)
  }, 0)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <defs>
        <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
        </linearGradient>
      </defs>

      {pts.length > 1 && (
        <>
          <polygon points={areaStr} fill="url(#areaGrad)"
            style={{ animation: visible ? 'fadeIn 1s ease 200ms both' : 'none' }} />
          <polyline points={lineStr} fill="none" stroke="#10b981" strokeWidth="2.5"
            strokeLinejoin="round" strokeLinecap="round"
            strokeDasharray={lineLen}
            strokeDashoffset={lineLen}
            style={{ animation: visible ? `lineDrawIn 1.2s cubic-bezier(0.16,1,0.3,1) 100ms both` : 'none' }}
          />
        </>
      )}

      {pts.map((p, i) => (
        <g key={i}>
          <circle cx={p.x} cy={p.y} r="4" fill="#10b981"
            fillOpacity={p.value > 0 ? 1 : 0.2}
            style={{ animation: visible ? `dotPop 0.4s cubic-bezier(0.34,1.56,0.64,1) ${300 + i * 120}ms both` : 'none' }}
          />
          <text x={p.x} y={H - 5} textAnchor="middle"
            fill={isDark ? 'rgba(255,255,255,0.25)' : 'rgba(13,13,18,0.38)'} fontSize="10" fontFamily="system-ui">
            {p.label}
          </text>
        </g>
      ))}
    </svg>
  )
}

