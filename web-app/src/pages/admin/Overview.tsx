import { useEffect, useMemo, useState } from 'react'
import ExportButton from '../../components/ExportButton'
import { useTheme } from '../../contexts/ThemeContext'
import { useAdminRooms, useBookingsPage, useFrontDeskToday, useOverviewStats, useRevenueSeries } from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import { useGlowCard } from '../../hooks/useGlowCard'
import { exportMonthlyChartExcel, exportOverviewExcel, exportRevenueTrendExcel } from '../../lib/exportExcel'
import { BOOKING_STATUSES, BOOKING_STATUS_LABEL, roomTypeColor, roomTypeLabel } from '../../lib/constants'
import { PERIODS, isoDay, lastSixMonths, periodRange, type Period } from '../../lib/dates'
import type { BookingStatus } from '../../types/admin'
import { calcNights, fmtEGP } from '../../lib/format'
import { BarChart, LineChart } from './overview/Charts'
import { PendingApprovals } from './overview/PendingApprovals'
import { RevenueCard, StatCard } from './overview/StatCards'
import { STATUS_STYLE } from './overview/statusStyle'
import { TodayAgenda } from './overview/TodayAgenda'

const MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

export default function Overview() {
  const { mode } = useTheme()
  const isDark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  // Every figure is computed by the server over all bookings (backend/app/services/stats.py).
  const [period, setPeriod] = useState<Period>('month')
  const statsQuery = useOverviewStats(...periodRange(period))
  const seriesQuery = useRevenueSeries(...lastSixMonths())
  const { data: stats } = statsQuery
  const { data: series } = seriesQuery
  const { data: desk } = useFrontDeskToday()
  const { data: pendingPage } = useBookingsPage({ status: 'pending', sort: 'check_in', order: 'asc', page_size: 50 })
  const { data: recentPage } = useBookingsPage({ page_size: 7 })
  const { data: rooms = [], isLoading: rLoad } = useAdminRooms()
  const isLoading = rLoad || !stats || !series

  // Trigger animations only once data is ready
  const [chartsVisible, setChartsVisible] = useState(false)
  useEffect(() => {
    if (!isLoading) setTimeout(() => setChartsVisible(true), 200)
  }, [isLoading])

  const roomMap = useMemo(() => new Map(rooms.map(r => [r.id, r])), [rooms])

  const counts = useMemo(() => {
    const by = Object.fromEntries(BOOKING_STATUSES.map((s) => [s, stats?.counts[s] ?? 0])) as Record<BookingStatus, number>
    return { ...by, total: Object.values(by).reduce((a, n) => a + n, 0) }
  }, [stats])

  const revenue = { confirmed: stats?.confirmed_revenue ?? 0, pending: stats?.pending_revenue ?? 0 }

  const monthly = useMemo(() => (series?.points ?? []).map((p) => ({
    label: MONTHS_SHORT[Number(p.period.slice(5, 7)) - 1], count: p.arrivals, revenue: p.revenue,
  })), [series])

  const revenueByType = useMemo(
    () => (series?.by_type ?? []).map((t): [string, number] => [t.type, t.revenue]), [series])

  const maxTypeRev = Math.max(...revenueByType.map(([, v]) => v), 1)

  const recent = recentPage?.items ?? []

  const glowPipeline    = useGlowCard()
  const glowBarChart    = useGlowCard()
  const glowStatus      = useGlowCard()
  const glowRevTrend    = useGlowCard()
  const glowActivity    = useGlowCard()

  // Every status, so the breakdown always adds up to the total.
  const statusRows: { key: BookingStatus; label: string }[] = (
    ['pending', 'confirmed', 'checked_in', 'checked_out', 'completed', 'no_show', 'rejected', 'cancelled'] as const
  ).map((key) => ({ key, label: BOOKING_STATUS_LABEL[key] }))

  // ── Export helpers ───────────────────────────────────────────────────────────

  const today = isoDay(new Date())

  async function exportOverviewReport() {
    if (!stats) return
    const label = `${PERIODS.find((p) => p.key === period)!.label} (${stats.date_from} to ${isoDay(new Date(new Date(stats.date_to + 'T12:00:00').getTime() - 86_400_000))})`
    await exportOverviewExcel(counts, revenue, monthly, revenueByType, { ...stats, label }, `ejust-overview-report-${today}`)
  }

  async function exportMonthlyChart() {
    await exportMonthlyChartExcel(monthly, `ejust-monthly-bookings-${today}`)
  }

  async function exportRevenueTrend() {
    await exportRevenueTrendExcel(monthly, revenueByType, `ejust-revenue-trend-${today}`)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4" style={{ animation: 'slideUp 0.4s ease both' }}>
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">Dashboard</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">Overview</h1>
        </div>
        {!isLoading && (
          <ExportButton label="Export Report" onClick={exportOverviewReport} />
        )}
      </div>

      {(statsQuery.isError || seriesQuery.isError) && (
        <p role="alert" className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
          {getErrorMessage(statsQuery.error ?? seriesQuery.error, 'Could not load the figures. Please refresh the page.')}
        </p>
      )}

      {/* ── Performance for a period ─────────────────────────────────────── */}
      <section aria-label="Performance" className="space-y-3">
        <div role="group" aria-label="Period" className="inline-flex gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]">
          {PERIODS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                period === key ? 'bg-white/[0.10] text-white' : 'text-white/40 hover:text-white/70'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCard loading={isLoading} delay={40} label="Occupancy" target={Math.round(stats?.occupancy ?? 0)} suffix="%" accent="text-white"
            sub={`${stats?.occupied_nights ?? 0} of ${stats?.available_nights ?? 0} room-nights`} />
          <RevenueCard loading={isLoading} delay={80} label="Revenue" amount={stats?.revenue ?? 0} sub={`${stats?.sold_nights ?? 0} nights sold`}
            accent="text-emerald-400" borderColor="border-emerald-500/[0.15]" bgColor="bg-emerald-500/[0.03]" />
          <RevenueCard loading={isLoading} delay={120} label="Average daily rate" amount={stats?.adr ?? 0} sub="Per night sold"
            accent="text-emerald-400" borderColor="border-emerald-500/[0.15]" bgColor="bg-emerald-500/[0.03]" />
          <RevenueCard loading={isLoading} delay={160} label="Revenue per room-night" amount={stats?.revpar ?? 0} sub="Sold or not (RevPAR)"
            accent="text-emerald-400" borderColor="border-emerald-500/[0.15]" bgColor="bg-emerald-500/[0.03]" />
        </div>
      </section>

      {/* ── Booking stat cards ───────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard loading={isLoading} delay={80}  label="Total Bookings" target={counts.total}     accent="text-white"       sub={`${rooms.length} rooms registered`} />
        <StatCard loading={isLoading} delay={160} label="Confirmed"      target={counts.confirmed}  accent="text-emerald-400" sub={`${counts.checked_in} checked in now`} />
        <StatCard loading={isLoading} delay={240} label="Pending"        target={counts.pending}    accent="text-amber-400"   sub="Awaiting confirmation" />
        <StatCard loading={isLoading} delay={320} label="Cancelled"      target={counts.cancelled}  accent="text-red-400"     sub={`${counts.completed} completed`} />
      </div>

      {/* ── Today + Pending ──────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TodayAgenda checkIns={desk?.arrivals ?? []} checkOuts={desk?.departures ?? []} roomMap={roomMap} loading={!desk || rLoad} />
        <PendingApprovals bookings={pendingPage?.items ?? []} total={pendingPage?.total ?? 0} roomMap={roomMap} loading={!pendingPage || rLoad} />
      </div>

      {/* ── Revenue cards ─────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <RevenueCard
          loading={isLoading} delay={400}
          label="Confirmed Revenue, all time" amount={revenue.confirmed}
          sub="Every confirmed, in-house and finished stay"
          accent="text-emerald-400"
          borderColor="border-emerald-500/[0.15]"
          bgColor="bg-emerald-500/[0.03]"
        />
        <RevenueCard
          loading={isLoading} delay={480}
          label="Pending Revenue" amount={revenue.pending}
          sub="Awaiting confirmation"
          accent="text-amber-400"
          borderColor="border-amber-500/[0.15]"
          bgColor="bg-amber-500/[0.03]"
        />
        {/* Total revenue */}
        <div
          ref={glowPipeline.ref}
          onMouseMove={glowPipeline.onMouseMove}
          onMouseLeave={glowPipeline.onMouseLeave}
          className="card-float glass rounded-2xl p-5 border border-white/[0.06] shadow-glass relative overflow-hidden"
          style={{ animation: `slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 560ms both` }}
        >
          <p className="text-[11px] text-white/35 uppercase tracking-wider font-medium mb-3">Total Pipeline</p>
          {isLoading
            ? <div className="h-9 w-28 bg-white/[0.06] rounded-lg animate-pulse" />
            : <p className="text-4xl font-bold tracking-tight text-white">{fmtEGP(revenue.confirmed + revenue.pending)}</p>
          }
          <p className="text-xs text-white/25 mt-1.5">Confirmed + pending combined</p>
        </div>
      </div>

      {/* ── Charts row ──────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">

        {/* Monthly bookings bar chart */}
        <div
          ref={glowBarChart.ref}
          onMouseMove={glowBarChart.onMouseMove}
          onMouseLeave={glowBarChart.onMouseLeave}
          className="card-float lg:col-span-2 glass rounded-2xl p-5 border border-white/[0.06] shadow-glass"
          style={{ animation: 'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 200ms both' }}
        >
          <div className="flex items-start justify-between mb-5">
            <div>
              <p className="text-sm font-semibold text-white">Monthly Bookings</p>
              <p className="text-xs text-white/30 mt-0.5">Arrivals per month, without cancellations and no-shows</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-white/20 bg-white/[0.03] px-2 py-1 rounded-lg border border-white/[0.05]">
                Last 6 months
              </span>
              {!isLoading && <ExportButton variant="icon" label="Export chart data" onClick={exportMonthlyChart} />}
            </div>
          </div>
          {isLoading
            ? <div className="h-40 bg-white/[0.03] rounded-xl animate-pulse" />
            : <BarChart data={monthly} visible={chartsVisible} isDark={isDark} />
          }
        </div>

        {/* Status breakdown */}
        <div
          ref={glowStatus.ref}
          onMouseMove={glowStatus.onMouseMove}
          onMouseLeave={glowStatus.onMouseLeave}
          className="card-float glass rounded-2xl p-5 border border-white/[0.06] shadow-glass"
          style={{ animation: 'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 300ms both' }}
        >
          <p className="text-sm font-semibold text-white mb-0.5">Status Breakdown</p>
          <p className="text-xs text-white/30 mb-5">Proportion across all bookings</p>

          {!isLoading && counts.total > 0
            ? (
              <div className="flex h-2 rounded-full overflow-hidden gap-0.5 mb-5">
                {statusRows.map(({ key }) => counts[key] > 0 && (
                  <div key={key} className={`${STATUS_STYLE[key].bar} transition-all duration-700`}
                    style={{ width: `${(counts[key] / counts.total) * 100}%` }} />
                ))}
              </div>
            )
            : <div className="h-2 bg-white/[0.06] rounded-full animate-pulse mb-5" />
          }

          <div className="space-y-3.5">
            {statusRows.map(({ key, label }, i) => (
              <div key={key} className="flex items-center gap-3"
                style={{ animation: chartsVisible ? `slideUpFast 0.4s ease ${i * 70}ms both` : 'none' }}>
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${STATUS_STYLE[key].bar}`} />
                <span className="text-xs text-white/45 flex-1">{label}</span>
                <div className="w-20 h-1.5 bg-white/[0.05] rounded-full overflow-hidden">
                  {!isLoading && counts.total > 0 && (
                    <div className={`h-full rounded-full ${STATUS_STYLE[key].bar}`}
                      style={{
                        width: `${(counts[key] / counts.total) * 100}%`,
                        transition: 'width 0.8s cubic-bezier(0.16,1,0.3,1)',
                        transitionDelay: `${i * 100 + 200}ms`,
                      }} />
                  )}
                </div>
                <span className={`text-sm font-bold w-7 text-right ${STATUS_STYLE[key].text}`}>
                  {isLoading ? '—' : counts[key]}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-5 pt-4 border-t border-white/[0.05] flex items-center justify-between">
            <span className="text-xs text-white/25">Total bookings</span>
            <span className="text-sm font-bold text-white">{isLoading ? '—' : counts.total}</span>
          </div>
        </div>
      </div>

      {/* ── Revenue trend + Activity ─────────────────────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {/* Revenue trend + by-type bars */}
        <div
          ref={glowRevTrend.ref}
          onMouseMove={glowRevTrend.onMouseMove}
          onMouseLeave={glowRevTrend.onMouseLeave}
          className="card-float glass rounded-2xl p-5 border border-white/[0.06] shadow-glass space-y-5"
          style={{ animation: 'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 350ms both' }}
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-sm font-semibold text-white">Revenue Trend</p>
              <p className="text-xs text-white/30 mt-0.5">Per month, counting each night in the month it falls in</p>
            </div>
            {!isLoading && <ExportButton variant="icon" label="Export revenue data" onClick={exportRevenueTrend} />}
          </div>
          {isLoading
            ? <div className="h-24 bg-white/[0.03] rounded-xl animate-pulse" />
            : <LineChart data={monthly.map(m => ({ label: m.label, value: m.revenue }))} visible={chartsVisible} isDark={isDark} />
          }

          {!isLoading && revenueByType.length > 0 && (
            <div className="pt-4 border-t border-white/[0.05] space-y-3">
              <p className="text-[11px] text-white/25 uppercase tracking-widest">By room type, last 6 months</p>
              {revenueByType.map(([type, amount], i) => (
                <div key={type} className="space-y-1.5"
                  style={{ animation: chartsVisible ? `slideUpFast 0.4s ease ${i * 80}ms both` : 'none' }}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full flex-shrink-0"
                        style={{ backgroundColor: roomTypeColor(type) }} />
                      <span className="text-xs text-white/50">{roomTypeLabel(type)}</span>
                    </div>
                    <span className="text-xs font-semibold text-white/70">{fmtEGP(amount)}</span>
                  </div>
                  <div className="h-1.5 bg-white/[0.05] rounded-full overflow-hidden">
                    <div className="h-full rounded-full"
                      style={{
                        backgroundColor: roomTypeColor(type),
                        width: chartsVisible ? `${(amount / maxTypeRev) * 100}%` : '0%',
                        transition: `width 0.9s cubic-bezier(0.16,1,0.3,1) ${i * 100 + 200}ms`,
                      }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent activity feed */}
        <div
          ref={glowActivity.ref}
          onMouseMove={glowActivity.onMouseMove}
          onMouseLeave={glowActivity.onMouseLeave}
          className="card-float glass rounded-2xl border border-white/[0.06] shadow-glass overflow-hidden flex flex-col"
          style={{ animation: 'slideUp 0.55s cubic-bezier(0.16,1,0.3,1) 430ms both' }}
        >
          <div className="px-5 py-4 border-b border-white/[0.06]">
            <p className="text-sm font-semibold text-white">Recent Activity</p>
            <p className="text-xs text-white/30 mt-0.5">Latest bookings in the system</p>
          </div>

          <div className="divide-y divide-white/[0.04] flex-1">
            {!recentPage || rLoad
              ? Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="px-5 py-3.5 flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-white/[0.06] animate-pulse flex-shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-28 bg-white/[0.06] rounded animate-pulse" />
                    <div className="h-2.5 w-20 bg-white/[0.04] rounded animate-pulse" />
                  </div>
                  <div className="h-5 w-16 bg-white/[0.06] rounded-full animate-pulse" />
                </div>
              ))
              : recent.length === 0
                ? (
                  <div className="px-5 py-16 text-center text-sm text-white/25 flex flex-col items-center gap-3">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-white/15">
                      <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
                    </svg>
                    No bookings yet
                  </div>
                )
                : recent.map((b, i) => {
                  const st = STATUS_STYLE[b.status]
                  const initials = b.guest_name.split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()
                  const nights = calcNights(b.start_date, b.end_date)
                  const room = roomMap.get(b.room_id)
                  const amt = b.total_price ?? null
                  const statusLabel = BOOKING_STATUS_LABEL[b.status]

                  return (
                    <div key={b.id}
                      className="px-5 py-3 flex items-center gap-3 hover:bg-white/[0.025] transition-colors"
                      style={{ animation: chartsVisible ? `slideUpFast 0.4s ease ${i * 60}ms both` : 'none' }}
                    >
                      <div className="w-8 h-8 rounded-full bg-primary/20 border border-primary/25 flex items-center justify-center text-primary text-[11px] font-bold flex-shrink-0">
                        {initials}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-white truncate">{b.guest_name}</p>
                        <p className="text-xs text-white/30">
                          Room {room?.room_number ?? `#${b.room_id}`} &middot; {nights}n &middot; {b.start_date}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 flex-shrink-0">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${st.badge}`}>
                          <span className="w-1 h-1 rounded-full bg-current" />
                          {statusLabel}
                        </span>
                        {amt !== null && (
                          <span className="text-[11px] text-white/25">{fmtEGP(amt)}</span>
                        )}
                      </div>
                    </div>
                  )
                })
            }
          </div>
        </div>
      </div>
    </div>
  )
}
