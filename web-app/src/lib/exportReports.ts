import type ExcelJS from 'exceljs'
import type { DailyReport, ReportBooking, SummaryReport } from '../types/reports'
import { AVAILABILITY_LABEL, BOOKING_STATUS_LABEL, roomTypeLabel } from './constants'
import { addDays, isoDay } from './dates'
import { C, addSectionHead, addTitleBlock, download, fill, newWorkbook, styleHeaderRow, thinBorder } from './exportExcel'

type Cell = string | number
const MONEY = '#,##0'
export const SOURCE_LABEL = { website: 'Guest website', staff: 'Staff (dashboard)' } as const

/** A titled table; `formats` are Excel number formats by column. */
function table(ws: ExcelJS.Worksheet, title: string, headers: string[], rows: Cell[][], cols: number, formats: (string | undefined)[] = []) {
  addSectionHead(ws, `  ${title.toUpperCase()}`, cols)
  styleHeaderRow(ws.addRow(headers), C.brandRed, C.white, 10)
  if (rows.length === 0) ws.addRow(['None'])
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
  const span = (p: { date_from: string; date_to: string }) => `${p.date_from} to ${addDays(p.date_to, -1)}`
  const cols = 8
  const ws = sheet(wb, 'Report', [34, 18, 18, 18, 18, 18, 16, 16])
  const { current: c, previous: p } = r
  addTitleBlock(ws, 'E-JUST GUEST HOUSE', `PERFORMANCE REPORT: ${span(c)}`, `Compared with ${span(p)}  ·  Generated: ${isoDay(new Date())}`, cols)
  table(ws, 'Summary', ['Figure', 'This period', 'Period before'], [
    ['Occupancy (%)', c.occupancy, p.occupancy],
    ['Room-nights taken', c.occupied_nights, p.occupied_nights],
    ['Room-nights available', c.available_nights, p.available_nights],
    ['Revenue (EGP)', c.revenue, p.revenue],
    ['Average daily rate (EGP)', c.adr, p.adr],
    ['Revenue per available room-night (EGP)', c.revpar, p.revpar],
    ['Arrivals', c.arrivals, p.arrivals],
    ['Average stay (nights)', c.average_stay, p.average_stay],
    ['Booked ahead (days)', c.lead_time, p.lead_time],
    ['Cancelled', c.cancelled, p.cancelled],
    ['Cancellation rate (%)', c.cancellation_rate, p.cancellation_rate],
    ['No-shows', c.no_shows, p.no_shows],
    ['No-show rate (%)', c.no_show_rate, p.no_show_rate],
  ], cols, [undefined, '#,##0.##', '#,##0.##'])
  table(ws, 'By room type', ['Room type', 'Rooms', 'Nights taken', 'Nights available', 'Occupancy (%)', 'Revenue (EGP)', 'ADR (EGP)', 'RevPAR (EGP)'],
    r.by_type.map((t) => [roomTypeLabel(t.type), t.rooms, t.occupied_nights, t.available_nights, t.occupancy, t.revenue, t.adr, t.revpar]),
    cols, [undefined, MONEY, MONEY, MONEY, '0.0', MONEY, MONEY, MONEY])
  table(ws, 'By source', ['Booked through', 'Stays', 'Nights', 'Revenue (EGP)'],
    r.by_source.map((s) => [SOURCE_LABEL[s.source], s.stays, s.nights, s.revenue]), cols, [undefined, MONEY, MONEY, MONEY])
  table(ws, r.granularity === 'day' ? 'Day by day' : 'Month by month', [r.granularity === 'day' ? 'Day' : 'From', 'Occupancy (%)', 'Revenue (EGP)'],
    r.points.map((d) => [d.period, d.occupancy, d.revenue]), cols, [undefined, '0.0', MONEY])
  await download(wb, `ejust-report-${c.date_from}-to-${addDays(c.date_to, -1)}`)
}

export async function exportDailyExcel(r: DailyReport) {
  const wb = await newWorkbook()
  const cols = 6
  const ws = sheet(wb, 'Daily report', [30, 28, 16, 16, 18, 18])
  addTitleBlock(ws, 'E-JUST GUEST HOUSE', `DAILY REPORT: ${r.date}`, `Generated: ${isoDay(new Date())}`, cols)
  table(ws, 'Summary', ['Figure', 'This day', 'Month to date'], [
    ['Occupancy (%)', r.night.occupancy, r.month_to_date.occupancy],
    ['Room-nights taken', r.night.occupied_nights, r.month_to_date.occupied_nights],
    ['Revenue (EGP)', r.night.revenue, r.month_to_date.revenue],
    ['Average daily rate (EGP)', r.night.adr, r.month_to_date.adr],
    ['Revenue per available room-night (EGP)', r.night.revpar, r.month_to_date.revpar],
  ], cols, [undefined, '#,##0.##', '#,##0.##'])
  table(ws, 'Rooms and bookings', ['Figure', 'This day'], [
    ['Vacant rooms', r.vacant_rooms], ['Out of order', r.out_of_order.length],
    ['New bookings made', r.new_bookings], ['Bookings cancelled', r.cancellations],
  ], cols)
  const people = (title: string, list: ReportBooking[]) => table(ws, title, ['Guest', 'Phone', 'Room', 'Check-in', 'Check-out', 'Status'],
    list.map((b) => [b.guest_name, b.guest_phone ?? '', b.room_number, b.start_date, b.end_date, BOOKING_STATUS_LABEL[b.status]]), cols)
  people('Arrivals', r.arrivals)
  people('Departures', r.departures)
  people('Staying the night', r.staying)
  people('No-shows', r.no_shows)
  table(ws, 'Out of order', ['Reason', 'Kind', 'Room', 'Back on'],
    r.out_of_order.map((k) => [k.reason ?? '', AVAILABILITY_LABEL[k.kind], k.room_number, k.until ?? 'Not set']), cols)
  await download(wb, `ejust-daily-report-${r.date}`)
}
