// Browser check: the Reports page. Figures match the API, periods, Excel, PDF and who may open it.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/reports.mjs [output dir]
import { chromium } from 'playwright-core'
import ExcelJS from 'exceljs'

const WEB = process.env.WEB ?? 'http://localhost:5173', API = process.env.API ?? 'http://localhost:8000'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const browser = await chromium.launch({ channel: 'chrome' })
const problems = []

async function signIn(role) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  page.on('pageerror', (e) => problems.push(`${role}: ${e.message}`))
  page.on('response', (r) => { if (r.url().startsWith(API) && r.status() >= 400) problems.push(`${role}: ${r.status()} ${r.url()}`) })
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', `${role}@e2e.ejust.edu.eg`)
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  const token = await page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }).find((v) => /^ey.*\..*\./.test(v)))
  const get = (path) => fetch(API + path, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
  return { page, get }
}
const num = (n, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d })
async function workbook(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Excel' }).click()])
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(await dl.path())
  const rows = []
  wb.worksheets[0].eachRow((r) => rows.push(r.values.slice(1)))
  return { name: dl.suggestedFilename(), rows, find: (label) => rows.find((r) => r[0] === label) }
}

try {
  const { page, get } = await signIn('manager')
  await page.getByRole('link', { name: 'Reports' }).click()
  const tile = (label) => page.getByTestId(`tile-${label}`)
  const matches = async (name, r) => {
    await page.getByTestId('tile-Revenue').getByText(`${num(r.current.revenue)} EGP`, { exact: true }).waitFor()
    const [occ, stay, cancel] = await Promise.all(['Occupancy', 'Average stay', 'Cancellation rate'].map((l) => tile(l).innerText()))
    check(`${name}: tiles match the API`, occ.includes(`${num(r.current.occupancy, 1)}%`) && occ.includes(`from ${num(r.previous.occupancy, 1)}%`)
      && stay.includes(`${num(r.current.average_stay, 1)} nights`) && cancel.includes(`${num(r.current.cancellation_rate, 1)}%`), `${occ} ${stay} ${cancel}`)
  }
  await matches('this month', await get('/api/admin/reports/summary'))

  // Answers are matched by their first day, so a slow earlier one is never mistaken for the next.
  const thisMonth = (await get('/api/admin/reports/summary')).current.date_from
  const answer = (skip) => page.waitForResponse((r) => r.url().includes('/reports/summary')
    && !skip.includes(new URL(r.url()).searchParams.get('date_from')))
  const lastMonth = answer([thisMonth])
  await page.getByRole('button', { name: 'Last month' }).click()
  const lm = await (await lastMonth).json()
  await matches('last month', lm)
  const span = await page.getByTestId('report-span').innerText()
  const asked = answer([thisMonth, lm.current.date_from])
  await page.getByRole('button', { name: 'Last 30 days' }).click()
  const last30 = await (await asked).json()
  await matches('last 30 days', last30)
  check('last 30 days covers 30 days, day by day', last30.points.length === 30, last30.points.length)
  check('the period text follows', await page.getByTestId('report-span').innerText() !== span)

  // Charts: hover a bar, and walk with the keyboard.
  const chart = page.getByTestId('report-chart').first()
  await chart.getByRole('img').press('ArrowRight')
  check('chart reads out a value from the keyboard', (await chart.locator('figcaption').innerText()).includes(`${num(last30.points[0].occupancy, 1)}%`))
  if (out) await page.screenshot({ path: `${out}/reports-period.png`, fullPage: true })

  const xl = await workbook(page)
  check('Excel holds the same figures', xl.find('Revenue (EGP)')?.[1] === last30.current.revenue && xl.find('Occupancy (%)')?.[2] === last30.previous.occupancy, JSON.stringify([xl.name, xl.find('Revenue (EGP)'), last30.current.revenue, xl.find('Occupancy (%)'), last30.current.occupancy, last30.previous.occupancy]))
  check('Excel lists every day', xl.rows.filter((r) => /^\d{4}-\d\d-\d\d$/.test(r[0])).length === 30, xl.name)

  await page.getByRole('button', { name: /^First day/ }).click()
  const picker = page.getByRole('dialog', { name: 'First day' })
  await picker.getByRole('button', { name: 'Previous month' }).click()
  const custom = answer([thisMonth, last30.current.date_from])
  await picker.getByRole('button', { name: '1', exact: true }).click()
  const c = await (await custom).json()
  await matches('own dates', c)
  check('own dates start where asked', c.current.date_from.endsWith('-01') && c.granularity === (c.points.length > 12 ? 'day' : 'month'))

  await page.getByRole('button', { name: 'This year' }).click()
  await matches('this year', await get(`/api/admin/reports/summary?date_from=${new Date().getFullYear()}-01-01&date_to=${new Date().getFullYear() + 1}-01-01`))
  if (out) await page.pdf({ path: `${out}/report-period.pdf`, format: 'A4', printBackground: true })
  check('back to dark after printing', await page.evaluate(() => document.documentElement.classList.contains('dark')))

  // ── Daily ──
  await page.getByRole('tab', { name: 'Daily report' }).click()
  const daily = await get('/api/admin/reports/daily')
  const region = (name) => page.getByRole('region', { name, exact: true })
  await region('Arrivals').waitFor()
  for (const [name, key] of [['Arrivals', 'arrivals'], ['Departures', 'departures'], ['Staying the night', 'staying']]) {
    check(`daily: ${name.toLowerCase()} listed`, await region(name).locator('tbody tr').count() === daily[key].length, daily[key].length)
  }
  check('daily: rooms', (await tile('Rooms taken').innerText()).includes(`${daily.night.occupied_nights} of ${daily.night.rooms}`)
    && (await tile('Vacant rooms').innerText()).includes(String(daily.vacant_rooms)))
  if (out) {
    await page.screenshot({ path: `${out}/reports-daily.png`, fullPage: true })
    await page.pdf({ path: `${out}/report-daily.pdf`, format: 'A4', printBackground: true })
  }
  const dx = await workbook(page)
  check('daily Excel lists the guests', daily.staying.every((b) => dx.rows.some((r) => r[0] === b.guest_name)), dx.name)
  const next = page.waitForResponse((r) => r.url().includes('/reports/daily'))
  await page.getByRole('button', { name: 'Day before' }).click()
  const yesterday = await (await next).json()
  check('day before', yesterday.date < daily.date && yesterday.today === daily.today, yesterday.date)
  await region('Staying the night').getByRole('link').first().waitFor()
  await region('Staying the night').getByRole('link').first().click()
  await page.getByRole('dialog', { name: /Booking #/ }).waitFor()
  check('a guest opens their booking', true)

  // ── Who may see it ──
  const viewer = await signIn('viewer')
  await viewer.page.getByRole('link', { name: 'Reports' }).click()
  await viewer.page.getByTestId('tile-Revenue').waitFor()
  check('viewer can read reports', true)
  const desk = await signIn('front_desk')
  check('front desk has no Reports link', await desk.page.getByRole('link', { name: 'Reports' }).count() === 0)
  await desk.page.goto(`${WEB}/admin/reports`)
  check('front desk cannot open the page', await desk.page.getByText("Your role doesn't have access").isVisible().catch(() => false)
    || await desk.page.getByRole('alert').first().waitFor().then(() => true))
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
