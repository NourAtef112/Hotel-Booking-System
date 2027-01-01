import type ExcelJS from 'exceljs'
import type { DailyReport, ReportBooking, SummaryReport } from '../types/reports'
import { AVAILABILITY_LABEL, BOOKING_STATUS_LABEL, roomTypeLabel } from './constants'
import { cairoNow, addDays, isoDay } from './dates'
import { C, addSectionHead, addTitleBlock, download, fill, newWorkbook, styleHeaderRow, thinBorder } from './exportExcel'
import { tr } from './i18n'

type Cell = string | number
const MONEY = '#,##0'
export const SOURCE_LABEL = { website: tr('Guest website'), staff: tr('Staff (dashboard)') } as const

/** A titled table; `formats` are Excel number formats by column. */
function table(ws: ExcelJS.Worksheet, title: string, headers: string[], rows: Cell[][], cols: number, formats: (string | undefined)[] = []) {
  addSectionHead(ws, `  ${title.toUpperCase()}`, cols)
  styleHeaderRow(ws.addRow(headers), C.brandRed, C.white, 10)
  if (rows.length === 0) ws.addRow([tr('None')])
  rows.forEach((values, i) => {
    const row = ws.addRow(values)
    row.height = 21
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      fill(cell, i % 2 ? C.stripeBg : C.white)
      thinBorder(cell)
      cell.font = { size: 10, bold: col === 1 }
      cell.alignment = { vertical: 'middle', horizontal: typeof values[col - 1] === 'number' ? 'right' : 'left' }
      const f = formats[col - 1]
      if (f && typeof values[col - 1] === 'number') cell.numFmt = f
    })
  })
  ws.addRow([])
}

function sheet(wb: ExcelJS.Workbook, name: string, widths: number[]) {
  const ws = wb.addWorksheet(name, { pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } })
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  return ws
}

export async function exportSummaryExcel(r: SummaryReport) {
  const wb = await newWorkbook()
  const span = (p: { date_from: string; date_to: string }) => tr('{0} to {1}', p.date_from, addDays(p.date_to, -1))
  const cols = 8
  const ws = sheet(wb, tr('Report'), [34, 18, 18, 18, 18, 18, 16, 16])
  const { current: c, previous: p } = r
  addTitleBlock(ws, tr('E-JUST GUEST HOUSE'), tr('PERFORMANCE REPORT: {0}', span(c)), tr('Compared with {0}  ·  Generated: {1}', span(p), isoDay(cairoNow())), cols)
  table(ws, tr('Summary'), [tr('Figure'), tr('This period'), tr('Period before')], [
    [tr('Occupancy (%)'), c.occupancy, p.occupancy],
    [tr('Room-nights taken'), c.occupied_nights, p.occupied_nights],
    [tr('Room-nights available'), c.available_nights, p.available_nights],
    [tr('Revenue (EGP)'), c.revenue, p.revenue],
    [tr('Average daily rate (EGP)'), c.adr, p.adr],
    [tr('Revenue per available room-night (EGP)'), c.revpar, p.revpar],
    [tr('Arrivals'), c.arrivals, p.arrivals],
    [tr('Average stay (nights)'), c.average_stay, p.average_stay],
    [tr('Booked ahead (days)'), c.lead_time, p.lead_time],
    [tr('Cancelled'), c.cancelled, p.cancelled],
    [tr('Cancellation rate (%)'), c.cancellation_rate, p.cancellation_rate],
    [tr('No-shows'), c.no_shows, p.no_shows],
    [tr('No-show rate (%)'), c.no_show_rate, p.no_show_rate],
  ], cols, [undefined, '#,##0.##', '#,##0.##'])
  table(ws, tr('By room type'), [tr('Room type'), tr('Rooms'), tr('Nights taken'), tr('Nights available'), tr('Occupancy (%)'), tr('Revenue (EGP)'), 'ADR (EGP)', tr('RevPAR (EGP)')],
    r.by_type.map((t) => [roomTypeLabel(t.type), t.rooms, t.occupied_nights, t.available_nights, t.occupancy, t.revenue, t.adr, t.revpar]),
    cols, [undefined, MONEY, MONEY, MONEY, '0.0', MONEY, MONEY, MONEY])
  table(ws, tr('By source'), [tr('Booked through'), tr('Stays'), tr('Nights'), tr('Revenue (EGP)')],
    r.by_source.map((s) => [SOURCE_LABEL[s.source], s.stays, s.nights, s.revenue]), cols, [undefined, MONEY, MONEY, MONEY])
  table(ws, r.granularity === 'day' ? tr('Day by day') : tr('Month by month'), [r.granularity === 'day' ? tr('Day') : tr('From'), tr('Occupancy (%)'), tr('Revenue (EGP)')],
    r.points.map((d) => [d.period, d.occupancy, d.revenue]), cols, [undefined, '0.0', MONEY])
  await download(wb, `ejust-report-${c.date_from}-to-${addDays(c.date_to, -1)}`)
}

export async function exportDailyExcel(r: DailyReport) {
  const wb = await newWorkbook()
  const cols = 6
  const ws = sheet(wb, tr('Daily report'), [30, 28, 16, 16, 18, 18])
  addTitleBlock(ws, tr('E-JUST GUEST HOUSE'), tr('DAILY REPORT: {0}', r.date), tr('Generated: {0}', isoDay(cairoNow())), cols)
  table(ws, tr('Summary'), [tr('Figure'), tr('This day'), tr('Month to date')], [
    [tr('Occupancy (%)'), r.night.occupancy, r.month_to_date.occupancy],
    [tr('Room-nights taken'), r.night.occupied_nights, r.month_to_date.occupied_nights],
    [tr('Revenue (EGP)'), r.night.revenue, r.month_to_date.revenue],
    [tr('Average daily rate (EGP)'), r.night.adr, r.month_to_date.adr],
    [tr('Revenue per available room-night (EGP)'), r.night.revpar, r.month_to_date.revpar],
  ], cols, [undefined, '#,##0.##', '#,##0.##'])
  table(ws, tr('Rooms and bookings'), [tr('Figure'), tr('This day')], [
    [tr('Vacant rooms'), r.vacant_rooms], [tr('Out of order'), r.out_of_order.length],
    [tr('New bookings made'), r.new_bookings], [tr('Bookings cancelled'), r.cancellations],
  ], cols)
  const people = (title: string, list: ReportBooking[]) => table(ws, title, [tr('Guest'), tr('Phone'), tr('Room'), tr('Check-in'), tr('Check-out'), tr('Status')],
    list.map((b) => [b.guest_name, b.guest_phone ?? '', b.room_number, b.start_date, b.end_date, BOOKING_STATUS_LABEL[b.status]]), cols)
  people(tr('Arrivals'), r.arrivals)
  people(tr('Departures'), r.departures)
  people(tr('Staying the night'), r.staying)
  people(tr('No-shows'), r.no_shows)
  table(ws, tr('Out of order'), [tr('Reason'), tr('Kind'), tr('Room'), tr('Back on')],
    r.out_of_order.map((k) => [k.reason ?? '', AVAILABILITY_LABEL[k.kind], k.room_number, k.until ?? tr('Not set')]), cols)
  await download(wb, `ejust-daily-report-${r.date}`)
}
