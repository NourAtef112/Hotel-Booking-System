// Browser check: a lost connection or a double click saves things once.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/once.mjs [output dir]
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173', API = process.env.API ?? 'http://localhost:8000'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const browser = await chromium.launch({ channel: 'chrome' })

try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage()
  page.setDefaultTimeout(10000)
  page.setDefaultNavigationTimeout(30000)
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  const token = await page.evaluate(() => localStorage.getItem('ejust_admin_token'))
  const get = (path) => fetch(API + path, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())

  // The server saves it, but the answer never arrives.
  const loseFirstAnswer = async (url) => {
    let calls = 0
    await page.route(url, async (route) => {
      if (route.request().method() !== 'POST' || calls++) return route.continue()
      await route.fetch()
      await route.abort('connectionreset')
    })
  }

  // ── A repair report, tried again after a lost answer ──
  const title = `Lamp ${Date.now()}`
  const tickets = async () => (await get('/api/admin/maintenance/tickets')).items.filter((t) => t.title === title).length
  await loseFirstAnswer('**/api/admin/maintenance/tickets')
  await page.goto(`${WEB}/admin/maintenance`)
  await page.getByRole('button', { name: 'Report a problem' }).first().click()
  const form = page.getByRole('dialog', { name: 'Report a problem' })
  await form.getByRole('button', { name: 'Room' }).click()
  await page.getByRole('option').nth(1).click()
  await form.getByLabel('What is broken').fill(title)
  await form.getByRole('button', { name: 'Report', exact: true }).click()
  await form.getByText('Cannot reach the server').waitFor()
  check('the first try was saved although the answer was lost', await tickets() === 1)
  if (out) await page.screenshot({ path: `${out}/once-lost.png` })
  await form.getByRole('button', { name: 'Report', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  check('trying again does not save it twice', await tickets() === 1, `${await tickets()} tickets`)

  // ── The same cleaning task twice: an impatient double click is one, a later second one is two ──
  await page.goto(`${WEB}/admin/housekeeping`)
  const card = page.getByTestId('hk-room-119')
  const note = `Towels ${Date.now()}`
  const tasks = async () => (await get('/api/admin/housekeeping/board')).rooms.find((r) => r.room_number === '119').tasks.filter((t) => t.notes === note).length
  const add = async (click) => {
    await card.getByRole('button', { name: '+ Task' }).click()
    const f = card.getByRole('form')
    await f.getByLabel('Note').fill(note)
    await click(f.getByRole('button', { name: 'Add task' }))
    await f.waitFor({ state: 'detached' })
  }
  await add((b) => b.evaluate((el) => { el.click(); el.click() }))
  await page.waitForTimeout(800)
  check('a double click adds one task', await tasks() === 1, `${await tasks()} tasks`)
  await add((b) => b.click())
  check('adding the same task again later still works', await tasks() === 2, `${await tasks()} tasks`)
} catch (e) {
  check('ran to the end', false, e.message)
} finally {
  await browser.close()
}
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
