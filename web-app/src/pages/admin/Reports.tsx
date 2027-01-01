import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import DatePicker from '../../components/DatePicker'
import ExportButton from '../../components/ExportButton'
import ReportChart from '../../components/ReportChart'
import { useDailyReport, useSummaryReport } from '../../hooks/useAdminApi'
import { getErrorMessage } from '../../lib/apiClient'
import { AVAILABILITY_LABEL, BOOKING_STATUS_BADGE, BOOKING_STATUS_LABEL, roomTypeLabel } from '../../lib/constants'
import { cairoNow, addDays, fmtDay, isoDay, periodRange } from '../../lib/dates'
import { SOURCE_LABEL, exportDailyExcel, exportSummaryExcel } from '../../lib/exportReports'
import type { DailyReport, PeriodFigures, ReportBooking, SummaryReport } from '../../types/reports'
import { locale, tr } from '../../lib/i18n'

// ─── Formatting ───────────────────────────────────────────────────────────────

const num = (n: number, digits = 0) => n.toLocaleString(locale('en-US'), { maximumFractionDigits: digits })
const egp = (n: number) => tr('{0} EGP', num(n))
const pct = (n: number) => `${num(n, 1)}%`
const LONG = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const
const SHORT = { day: 'numeric', month: 'short', year: 'numeric' } as const

// ─── Pieces ───────────────────────────────────────────────────────────────────

const CARD = 'glass rounded-2xl p-5 break-inside-avoid'

type Good = 'up' | 'down' | 'neither'

/** How a figure moved since the period before. Percentages move in points, the rest in percent. */
function Change({ now, before, points, good, show }: {
  now: number; before: number; points?: boolean; good: Good; show: (n: number) => string
}) {
  const diff = points ? now - before : before ? (100 * (now - before)) / before : null
  const text = diff === null ? null : `${num(Math.abs(diff), 1)}${points ? tr(' pts') : '%'}`
  const flat = diff !== null && Math.abs(diff) < 0.05
  const better = diff !== null && !flat && good !== 'neither' ? (diff > 0) === (good === 'up') : null
  return (
    <p className="text-xs text-white/40 mt-1.5">
      {text !== null && (
        <span className={`font-semibold ${better === null ? 'text-white/60' : better ? 'text-emerald-400' : 'text-red-400'}`}>
          {flat ? tr('No change') : `${diff! > 0 ? '▲' : '▼'} ${text}`}
        </span>
      )}
      {tr('{0}from {1}', text !== null && ' ', show(before))}
    </p>
  )
}

function Tile({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className={CARD} data-testid={`tile-${label}`}>
      <p className="text-[11px] text-white/40 uppercase tracking-wider font-medium">{label}</p>
      <p className="text-2xl print:text-lg font-semibold text-white tracking-tight mt-2">{value}</p>
      {children}
    </div>
  )
}

function Table({ title, note, head, rows, empty = tr('None') }: {
  title: string; note?: string; head: string[]; rows: ReactNode[][]; empty?: string
}) {
  return (
    <section className={`glass rounded-2xl overflow-hidden ${rows.length <= 12 ? 'break-inside-avoid' : ''}`} aria-label={title}>
      <header className="px-5 py-3.5 border-b border-white/[0.06] flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-white">{title}</h2>
        {note && <span className="text-xs text-white/40">{note}</span>}
      </header>
      {rows.length === 0 ? <p className="px-5 py-4 text-xs text-white/40">{empty}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-start text-[10px] uppercase tracking-widest text-white/40 border-b border-white/[0.06]">
                {head.map((h, i) => <th key={h} className={`px-5 py-2.5 font-medium ${i ? 'text-end' : ''}`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-white/[0.04] last:border-0 break-inside-avoid">
                  {r.map((c, j) => <td key={j} className={`px-5 py-2.5 ${j ? 'text-end text-white/70 tabular-nums' : 'text-white font-medium'}`}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** Only on paper: the screen has its own header. */
function PrintHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="hidden print:flex items-center gap-4 pb-4 border-b border-white/[0.15]">
      <img src="/ejust_logo.png" alt="" className="w-14 h-14 object-contain brightness-[0.25]" />
      <div>
        <p className="text-lg font-semibold text-white">{tr('E-JUST Guest House · {0}', title)}</p>
        <p className="text-xs text-white/60">{tr('{0} · Printed {1}', subtitle, fmtDay(isoDay(cairoNow()), SHORT))}</p>
      </div>
    </div>
  )
}

function Actions({ onExport }: { onExport: () => Promise<void> }) {
  return (
    <div className="flex gap-2 ms-auto print:hidden">
      <ExportButton label={tr('Export Excel')} onClick={onExport} />
      <button type="button" onClick={() => window.print()}
        className="px-3.5 py-2 text-xs font-medium rounded-xl border border-white/[0.10] bg-white/[0.04] text-white/60 hover:bg-white/[0.08] transition-all">
        {tr('Print or save as PDF')}
      </button>
    </div>
  )
}

const CHIP = 'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors'
const chip = (on: boolean) => `${CHIP} ${on ? 'bg-white/[0.10] text-white' : 'text-white/50 hover:text-white/80'}`
const CHIPS = 'inline-flex flex-wrap gap-1 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06]'

function Loading() {
  return (
    <div className="space-y-4" aria-label={tr('Loading')}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{[0, 1, 2, 3].map((i) => <div key={i} className="glass rounded-2xl h-28 animate-pulse" />)}</div>
      <div className="glass rounded-2xl h-64 animate-pulse" />
    </div>
  )
}

const Failed = ({ error }: { error: unknown }) => (
  <p role="alert" className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-sm text-red-400">
    {getErrorMessage(error, tr('Could not load the report.'))}
  </p>
)

// ─── Period report ────────────────────────────────────────────────────────────

const PRESETS = [
  { label: tr('This month'), range: () => periodRange('month') },
  { label: tr('Last month'), range: () => periodRange('lastMonth') },
  { label: tr('Last 30 days'), range: () => periodRange('last30') },
  { label: tr('This year'), range: () => periodRange('year') },
]
const spanText = (p: { date_from: string; date_to: string }) => `${fmtDay(p.date_from, SHORT)} – ${fmtDay(addDays(p.date_to, -1), SHORT)}`

function PeriodReport() {
  const [[from, to], setRange] = useState<[string, string]>(() => periodRange('month'))
  const { data, error, isError, isPlaceholderData } = useSummaryReport(from, to)
  const last = addDays(to, -1)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <div role="group" aria-label={tr('Period')} className={CHIPS}>
          {PRESETS.map(({ label, range }) => {
            const [a, z] = range()
            const on = a === from && z === to
            return <button key={label} type="button" aria-pressed={on} onClick={() => setRange([a, z])} className={chip(on)}>{label}</button>
          })}
        </div>
        <div className="flex items-center gap-2">
          <DatePicker ariaLabel={tr('First day')} size="sm" clearable={false} value={from} max={last} onChange={(d) => setRange([d, to])} />
          <span className="text-white/40 text-xs">{tr('to')}</span>
          <DatePicker ariaLabel={tr('Last day')} size="sm" clearable={false} value={last} min={from} onChange={(d) => setRange([from, addDays(d, 1)])} />
        </div>
        {data && <Actions onExport={() => exportSummaryExcel(data)} />}
      </div>
      {isError ? <Failed error={error} /> : !data ? <Loading /> : (
        <div className={`space-y-4 transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}><PeriodBody r={data} /></div>
      )}
    </div>
  )
}

function PeriodBody({ r }: { r: SummaryReport }) {
  const { current: c, previous: p } = r
  const tile = (label: string, key: keyof PeriodFigures, show: (n: number) => string, good: Good, points = false) => (
    <Tile label={label} value={show(c[key] as number)}><Change now={c[key] as number} before={p[key] as number} show={show} good={good} points={points} /></Tile>
  )
  const daily = r.granularity === 'day'
  const label = (d: string) => fmtDay(d, daily ? { weekday: 'short', day: 'numeric', month: 'short' } : { month: 'long', year: 'numeric' })
  const tick = (d: string) => fmtDay(d, daily ? { day: 'numeric', month: 'short' } : { month: 'short' })
  const revenue = r.by_source.reduce((sum, s) => sum + s.revenue, 0)

  return (
    <>
      <PrintHeader title={tr('Performance report')} subtitle={spanText(c)} />
      <p className="text-xs text-white/50" data-testid="report-span">
        {tr('{0}, compared with {1}.{2}', spanText(c), spanText(p), c.date_to > addDays(r.today, 1) && tr(' This period isn’t over yet: nights already booked ahead are included.'))}
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 print:grid-cols-4 gap-4">
        {tile(tr('Occupancy'), 'occupancy', pct, 'up', true)}
        {tile(tr('Revenue'), 'revenue', egp, 'up')}
        {tile(tr('Average daily rate'), 'adr', egp, 'up')}
        {tile(tr('Revenue per room-night'), 'revpar', egp, 'up')}
        {tile(tr('Arrivals'), 'arrivals', num, 'up')}
        {tile(tr('Average stay'), 'average_stay', (n) => tr('{0} nights', num(n, 1)), 'neither')}
        {tile(tr('Booked ahead'), 'lead_time', (n) => tr('{0} days', num(n, 1)), 'neither')}
        {tile(tr('Cancellation rate'), 'cancellation_rate', pct, 'down', true)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 print:grid-cols-2 gap-4">
        <ReportChart title={tr('Occupancy by {0}', tr(r.granularity))} color="rgb(var(--chart-occupancy))" format={pct} max={100}
          points={r.points.map((d) => ({ label: label(d.period), tick: tick(d.period), value: d.occupancy }))} />
        <ReportChart title={tr('Revenue by {0}', tr(r.granularity))} color="rgb(var(--chart-revenue))" format={egp}
          points={r.points.map((d) => ({ label: label(d.period), tick: tick(d.period), value: d.revenue }))} />
      </div>
      <Table title={tr('By room type')} note={tr('Open rooms only count as available')} empty={tr('No rooms yet.')}
        head={[tr('Room type'), tr('Rooms'), tr('Nights taken'), tr('Occupancy'), tr('Revenue'), tr('Average rate'), tr('Per room-night')]}
        rows={r.by_type.map((t) => [roomTypeLabel(t.type), t.rooms, tr('{0} of {1}', num(t.occupied_nights), num(t.available_nights)), pct(t.occupancy), egp(t.revenue), egp(t.adr), egp(t.revpar)])} />
      <div className="grid grid-cols-1 lg:grid-cols-2 print:block print:space-y-4 gap-4 items-start">
        <Table title={tr('By source')} head={[tr('Booked through'), tr('Stays'), tr('Nights'), tr('Revenue'), tr('Share')]}
          rows={r.by_source.map((s) => [SOURCE_LABEL[s.source], num(s.stays), num(s.nights), egp(s.revenue), revenue ? pct((100 * s.revenue) / revenue) : '–'])} />
        <Table title={tr('Bookings that didn\'t happen')} note={tr('Planned to arrive in this period')} head={['', tr('This period'), tr('Rate'), tr('Before')]}
          rows={[[tr('Cancelled'), num(c.cancelled), pct(c.cancellation_rate), num(p.cancelled)], [tr('No-shows'), num(c.no_shows), pct(c.no_show_rate), num(p.no_shows)]]} />
      </div>
      <details className="print:hidden">
        <summary className="cursor-pointer text-xs text-white/50 hover:text-white/80">{tr('Show the charts as a table')}</summary>
        <div className="mt-3">
          <Table title={tr('Figures by {0}', tr(r.granularity))} head={[daily ? tr('Day') : tr('Month'), tr('Occupancy'), tr('Revenue')]}
            rows={r.points.map((d) => [label(d.period), pct(d.occupancy), egp(d.revenue)])} />
        </div>
      </details>
    </>
  )
}

// ─── Daily report ─────────────────────────────────────────────────────────────

function DayReport() {
  const [day, setDay] = useState<string | null>(null) // null: today, as the server sees it
  const { data, error, isError, isPlaceholderData } = useDailyReport(day)
  const shown = day ?? data?.date ?? isoDay(cairoNow())
  const today = data?.today ?? isoDay(cairoNow())
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <div className={CHIPS}>
          <button type="button" aria-label={tr('Day before')} onClick={() => setDay(addDays(shown, -1))} className={chip(false)}><span className="inline-block rtl:-scale-x-100">←</span></button>
          <button type="button" aria-pressed={shown === today} onClick={() => setDay(null)} className={chip(shown === today)}>{tr('Today')}</button>
          <button type="button" aria-label={tr('Day after')} onClick={() => setDay(addDays(shown, 1))} className={chip(false)}><span className="inline-block rtl:-scale-x-100">→</span></button>
        </div>
        <DatePicker ariaLabel={tr('Report day')} size="sm" clearable={false} value={shown} onChange={setDay} />
        {data && <Actions onExport={() => exportDailyExcel(data)} />}
      </div>
      {isError ? <Failed error={error} /> : !data ? <Loading /> : (
        <div className={`space-y-4 transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}><DayBody r={data} /></div>
      )}
    </div>
  )
}

function DayBody({ r }: { r: DailyReport }) {
  const { night: n, month_to_date: m } = r
  const month = (text: string) => <p className="text-xs text-white/40 mt-1.5">{tr('Month to date:')}{' '}<span className="text-white/60 font-semibold">{text}</span></p>
  const people = (title: string, list: ReportBooking[]) => (
    <Table title={title} note={String(list.length)} head={[tr('Guest'), tr('Room'), tr('Check-in'), tr('Check-out'), tr('Status')]}
      rows={list.map((b) => [
        <Link to={`/admin/bookings?open=${b.id}`} className="hover:text-primary transition-colors">{b.guest_name}</Link>,
        b.room_number, fmtDay(b.start_date), fmtDay(b.end_date),
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${BOOKING_STATUS_BADGE[b.status]}`}>{BOOKING_STATUS_LABEL[b.status]}</span>,
      ])} />
  )
  return (
    <>
      <PrintHeader title={tr('Daily report')} subtitle={fmtDay(r.date, LONG)} />
      <p className="text-xs text-white/50" data-testid="report-span">
        {fmtDay(r.date, LONG)}. {r.date > r.today ? tr('This day is still ahead: figures are what is booked so far.') : tr('Money is for the night starting on this day.')}
      </p>
      <div className="grid grid-cols-2 lg:grid-cols-4 print:grid-cols-4 gap-4">
        <Tile label={tr('Occupancy')} value={pct(n.occupancy)}>{month(pct(m.occupancy))}</Tile>
        <Tile label={tr('Revenue')} value={egp(n.revenue)}>{month(egp(m.revenue))}</Tile>
        <Tile label={tr('Average daily rate')} value={egp(n.adr)}>{month(egp(m.adr))}</Tile>
        <Tile label={tr('Revenue per room-night')} value={egp(n.revpar)}>{month(egp(m.revpar))}</Tile>
        <Tile label={tr('Rooms taken')} value={tr('{0} of {1}', n.occupied_nights, n.rooms)} />
        <Tile label={tr('Vacant rooms')} value={num(r.vacant_rooms)}><p className="text-xs text-white/40 mt-1.5">{tr('{0} out of order', r.out_of_order.length)}</p></Tile>
        <Tile label={tr('New bookings')} value={num(r.new_bookings)}><p className="text-xs text-white/40 mt-1.5">{tr('Made on this day, for any date')}</p></Tile>
        <Tile label={tr('Cancellations')} value={num(r.cancellations)}><p className="text-xs text-white/40 mt-1.5">{tr('Cancelled on this day')}</p></Tile>
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-2 print:block print:space-y-4 gap-4 items-start">
        {people(tr('Arrivals'), r.arrivals)}
        {people(tr('Departures'), r.departures)}
      </div>
      {people(tr('Staying the night'), r.staying)}
      {r.no_shows.length > 0 && people(tr('No-shows'), r.no_shows)}
      <Table title={tr('Out of order')} note={String(r.out_of_order.length)} head={[tr('Room'), tr('Kind'), tr('Reason'), tr('Back on')]}
        rows={r.out_of_order.map((k) => [k.room_number, AVAILABILITY_LABEL[k.kind], k.reason ?? '–', k.until ? fmtDay(k.until) : tr('Not set')])} />
    </>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

const TABS = [{ key: 'period', label: tr('Performance') }, { key: 'day', label: tr('Daily report') }] as const

export default function Reports() {
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('period')
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Management')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Reports')}</h1>
        </div>
        <div role="tablist" aria-label={tr('Report')} className="flex items-center gap-1 glass px-1.5 py-1.5 rounded-xl">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === t.key ? 'bg-primary/80 text-white' : 'text-white/50 hover:text-white/80'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'period' ? <PeriodReport /> : <DayReport />}
    </div>
  )
}
