// Browser check: repair tickets, from the report to the finished repair, and closing the room for it.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/maintenance.mjs [output dir]
import { chromium } from 'playwright-core'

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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  page.on('pageerror', (e) => problems.push(`${role}: ${e.message}`))
  // 409: closing a room that is booked.
  page.on('response', (r) => { if (r.url().startsWith(API) && r.status() >= 400 && r.status() !== 409) problems.push(`${role}: ${r.status()} ${r.url()}`) })
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', `${role}@e2e.ejust.edu.eg`)
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  const token = await page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }).find((v) => /^ey.*\..*\./.test(v)))
  const get = (path) => fetch(API + path, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
  return { page, get, shot: (name) => out && page.screenshot({ path: `${out}/${name}.png` }) }
}

try {
  // ── The desk reports, maintenance sees it by itself ──
  const fixer = await signIn('maintenance')
  check('maintenance starts on its own page', fixer.page.url().endsWith('/admin/maintenance'), fixer.page.url())
  await fixer.page.getByRole('heading', { name: 'AC not cooling' }).waitFor()
  check('most urgent first', /AC not cooling/.test(await fixer.page.getByRole('article').first().innerText()))
  const desk = await signIn('front_desk')
  const { rooms } = await desk.get('/api/admin/housekeeping/board')
  const room = rooms[3]
  await desk.page.goto(`${WEB}/admin/housekeeping`)
  await desk.page.getByTestId(`hk-room-${room.room_number}`).getByRole('link', { name: 'Report a problem' }).click()
  const form = desk.page.getByRole('dialog', { name: 'Report a problem' })
  await form.getByText(new RegExp(`^${room.room_number} · `)).waitFor()
  check('the room is already chosen', true)
  check('the desk cannot close the room', await form.getByText('Close the room for this repair').count() === 0)
  await form.getByLabel('What is broken').fill('Shower leaks')
  await form.getByRole('button', { name: /^Priority/ }).click()
  await desk.page.getByRole('option', { name: 'High' }).click()
  await form.getByRole('button', { name: 'Report', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  const { items } = await desk.get('/api/admin/maintenance/tickets')
  const t = items.find((x) => x.title === 'Shower leaks')
  const card = fixer.page.getByTestId(`ticket-${t.id}`)
  await card.waitFor()
  check('maintenance sees the report without reloading', true)
  check('the desk has no buttons on a ticket', await desk.page.getByTestId(`ticket-${t.id}`).getByRole('button').count() === 0)

  // ── Close the room, repair, open it again ──
  await card.getByRole('button', { name: 'Start' }).click()
  await card.getByText('In progress').waitFor()
  await card.getByRole('button', { name: 'Close room…' }).click()
  const close = fixer.page.getByRole('dialog', { name: `Close room ${room.room_number}` })
  await fixer.shot('maintenance-close')
  await close.getByRole('button', { name: 'Close room' }).click()
  // The seeded room may be booked tonight: either it closes, or the reason is shown.
  await close.getByRole('alert').or(card.getByText(/^Room closed/)).first().waitFor()
  if (await close.isVisible()) {
    check('a booked room cannot be closed, and it says why', /has bookings/.test(await close.getByRole('alert').innerText()))
    await close.getByRole('button', { name: 'Cancel' }).click()
  } else check('the room is closed', true)
  await card.getByRole('button', { name: 'Finish…' }).click()
  const finish = fixer.page.getByRole('dialog', { name: 'Finish repair' })
  await finish.getByLabel('What was done').fill('New seal')
  await finish.getByRole('button', { name: 'Finish' }).click()
  await card.waitFor({ state: 'detached' })
  await fixer.page.getByRole('button', { name: /^Finished/ }).click()
  await card.getByText('New seal').waitFor()
  check('a finished repair moves to the other list', true)
  await fixer.shot('maintenance-done')

  // ── The reporter hears about it, and the link finds it ──
  await desk.page.getByRole('button', { name: /notifications/i }).first().click()
  await desk.page.getByText('Repair finished').last().click()
  await desk.page.getByTestId(`ticket-${t.id}`).getByText('New seal').waitFor()
  check('the reporter is told, and the link opens the ticket', true)

  const viewer = await signIn('viewer')
  await viewer.page.goto(`${WEB}/admin/maintenance`)
  await viewer.page.getByRole('heading', { name: 'AC not cooling' }).waitFor()
  check('viewer can only read', await viewer.page.getByRole('button', { name: 'Report a problem' }).count() === 0)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
