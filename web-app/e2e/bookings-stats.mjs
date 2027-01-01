// Browser check: overview figures, bookings paging, room details, contact messages.
//
//   1. python -m tests.db.e2e_seed <url>            (in backend/, see that file)
//   2. backend on :8000 using that database, dashboard on :5173 (npm run dev)
//   3. node e2e/bookings-stats.mjs [screenshot dir]  (needs Chrome installed)
import { chromium } from 'playwright-core'
import ExcelJS from 'exceljs'

const WEB = process.env.WEB ?? 'http://localhost:5173', API = process.env.API ?? 'http://localhost:8000'
const shots = process.argv[2]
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
  page.setDefaultNavigationTimeout(30000) // the dev server's first load is slow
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
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
/** Wait until fn() is true, or give up and report false. */
async function until(fn, ms = 6000) {
  const end = Date.now() + ms
  for (;;) {
    if (await fn().catch(() => false)) return true
    if (Date.now() > end) return false
    await new Promise((r) => setTimeout(r, 100))
  }
}

try {
  // ── Overview ──
  const { page, get } = await signIn('manager')
  await page.goto(`${WEB}/admin/overview`)
  const perf = page.getByRole('region', { name: 'Performance' })
  const month = await get('/api/admin/stats/overview')
  const total = Object.values(month.counts).reduce((a, n) => a + n, 0)
  check('seed has more than the old 100-booking limit', total === 600, total)
  check('occupancy this month', await until(async () => (await perf.innerText()).includes(`${Math.round(month.occupancy)}%`)), await perf.innerText())
  check('room-nights', (await perf.innerText()).includes(`${month.occupied_nights} of ${month.available_nights} room-nights`))
  check('total bookings card', await until(async () => page.locator('main, body').first().innerText().then((t) => t.includes('600'))))
  await shot(page, 'overview')
  const y = new Date().getFullYear()
  const year = await get(`/api/admin/stats/overview?date_from=${y}-01-01&date_to=${y + 1}-01-01`)
  await perf.getByRole('button', { name: 'This year' }).click()
  check('switching to this year', await until(async () => (await perf.innerText()).includes(`${year.occupied_nights} of ${year.available_nights}`)))

  const pending = page.locator('div.glass', { hasText: 'Pending Approvals' }).last()
  const before = month.counts.pending
  await pending.getByRole('button', { name: 'Confirm' }).first().click()
  check('confirming on the overview lowers the pending count', await until(async () =>
    (await get('/api/admin/stats/overview')).counts.pending === before - 1 && (await pending.innerText()).includes(String(before - 1))))

  // ── Bookings ──
  await page.goto(`${WEB}/admin/bookings`)
  const rows = page.locator('tbody tr')
  await page.getByText('600 records').waitFor()
  check('15 rows on the first page', await rows.count() === 15)
  const first = await rows.first().innerText()
  const pager = page.getByRole('navigation', { name: 'Pages' })
  await pager.getByRole('button', { name: '40', exact: true }).click()
  check('last page', await until(async () => (await page.getByText('Showing 586–600 of 600').count()) === 1 && (await rows.first().innerText()) !== first))

  const search = page.getByLabel('Search bookings')
  await search.fill('guest 007')
  check('search reaches old bookings', await until(async () => await rows.count() === 1 && (await rows.innerText()).includes('Guest 007')))
  check('filtered counter', await page.getByText('1 filtered · 600 total').count() === 1)
  await search.fill('')
  await page.getByText('600 records').waitFor()

  await page.getByRole('button', { name: 'All Statuses' }).click()
  await page.getByRole('option', { name: 'Cancelled' }).click()
  const cancelled = (await get('/api/admin/bookings?status=cancelled')).total
  check('status filter', await until(async () => await page.getByText(`${cancelled} filtered · 600 total`).count() === 1))
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export Excel' }).click()])
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(await dl.path())
  const ids = wb.worksheets[0].getColumn(1).values.filter((v) => typeof v === 'number')
  check('export holds every match, not one page', ids.length === cancelled && cancelled > 15, `${ids.length} vs ${cancelled}`)
  await page.getByRole('button', { name: 'Cancelled', exact: true }).first().click()
  await page.getByRole('option', { name: 'All Statuses' }).click()
  await page.getByText('600 records').waitFor()

  await rows.nth(0).locator('input[type=checkbox]').check()
  await pager.getByRole('button', { name: '2', exact: true }).click()
  await page.getByText('Showing 16–30 of 600').waitFor()
  await until(async () => (await rows.first().innerText()) !== first)
  await rows.nth(0).locator('input[type=checkbox]').check()
  check('selection survives paging', await page.getByText('2 selected').count() === 1)
  await shot(page, 'bookings')

  // Price in the details and in the history
  const b = (await get('/api/admin/bookings?status=confirmed&sort=check_in&order=desc')).items[0]
  await page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  const dialog = page.getByRole('dialog', { name: `Booking #${b.id}` })
  await dialog.waitFor()
  const nights = Math.round((Date.parse(b.end_date) - Date.parse(b.start_date)) / 864e5)
  check('details show the stored price', (await dialog.innerText()).replace(/\s+/g, ' ').includes(`${nights} night`) && /EGP/.test(await dialog.innerText()))
  await page.keyboard.press('Escape')

  // ── New booking ──
  const rooms = await get('/api/admin/rooms')
  await page.goto(`${WEB}/admin/bookings`)
  await page.getByRole('button', { name: 'New Booking' }).click()
  const form = page.locator('form')
  const asked = page.waitForResponse((r) => r.url().includes('/rooms/unavailable'))
  for (const [label, day] of [['Check-in', '10'], ['Check-out', '12']]) {
    const field = form.locator('p', { hasText: new RegExp(`^${label}$`) }).locator('..')
    await field.getByRole('button').first().click()
    const picker = page.getByRole('dialog', { name: `${label} date` })
    await picker.getByRole('button', { name: 'Next month' }).click()
    await picker.getByRole('button', { name: day, exact: true }).click()
  }
  const taken = await (await asked).json()
  await form.getByRole('button', { name: /Select a room/ }).click()
  check('rooms taken on those dates are disabled', taken.length > 0 && await page.getByRole('listbox', { name: 'Room' }).getByText('Not available').count() === taken.length, taken.length)
  await page.getByRole('option', { name: new RegExp(`^Room ${rooms.find((r) => !taken.includes(r.id)).room_number}`) }).click()
  await form.getByPlaceholder('e.g. John Doe').fill('Browser Made')
  await page.getByRole('button', { name: 'Create Booking' }).click()
  check('a new booking tops the list', await until(async () => (await rows.first().innerText()).includes('Browser Made')))
  const mine = (await get('/api/admin/bookings?q=browser made')).items[0]
  check('and has a price', mine?.total_price > 0, JSON.stringify(mine))

  // ── Room details ──
  const room = rooms[3]
  const act = await get(`/api/admin/rooms/${room.id}/activity`)
  await page.goto(`${WEB}/admin/rooms?open=${room.id}`)
  await page.getByText('Upcoming Reservations').waitFor()
  check('room details count every booking', await until(async () =>
    (await page.getByText('Total bookings').locator('..').innerText()).includes(String(act.total))) && act.total >= 30, act.total)
  await shot(page, 'room')

  // ── Messages ──
  const desk = await signIn('front_desk')
  await desk.page.getByRole('link', { name: 'Messages' }).click()
  await desk.page.getByText('Unread (2)').waitFor()
  await desk.page.getByRole('button', { name: 'Mark as read' }).first().click()
  check('front desk marks a message read', await until(async () => await desk.page.getByText('Unread (1)').count() === 1))

  const viewer = await signIn('viewer')
  await viewer.page.goto(`${WEB}/admin/messages`)
  await viewer.page.getByText('Unread (1)').waitFor()
  check('viewer reads but has no mark button', await viewer.page.getByRole('button', { name: /Mark as/ }).count() === 0)
  await viewer.page.getByRole('button', { name: /Amira|Youssef/ }).first().click()
  await viewer.page.waitForTimeout(500)
  check('viewer opening a message changes nothing', await viewer.page.getByText('Unread (1)').count() === 1)

  const maid = await signIn('housekeeping')
  await maid.page.getByRole('link', { name: 'Housekeeping' }).waitFor()
  check('housekeeping has no Messages link', await maid.page.getByRole('link', { name: 'Messages' }).count() === 0)
  await maid.page.goto(`${WEB}/admin/messages`)
  await maid.page.waitForTimeout(800)
  check('housekeeping cannot open the page', await maid.page.getByText('Amira Hassan').count() === 0)

  check('no failed requests or page errors', problems.length === 0, problems.join('\n'))
} catch (e) {
  check('script finished', false, e.message)
} finally {
  await browser.close()
  console.log(`${passed} passed, ${failed} failed`)
  process.exitCode = failed ? 1 : 0
}
