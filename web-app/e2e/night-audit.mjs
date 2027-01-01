// Browser check: night audit. Open ends stop the day, closing keeps its figures, a manager can open it again.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/night-audit.mjs [output dir]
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
  const desk = await signIn('front_desk')
  const token = await desk.page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }).find((v) => /^ey.*\..*\./.test(v)))
  const send = (method, path, body) => fetch(`${API}/api/admin/bookings/${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
  }).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`) })
  await desk.page.getByRole('link', { name: 'Night Audit' }).waitFor()
  await desk.page.keyboard.press('g')
  await desk.page.keyboard.press('n')
  await desk.page.waitForURL('**/admin/night-audit')
  await desk.page.getByTestId('day-check').waitFor()
  check('G then N opens the page', true)
  const d = await desk.get('/api/admin/night-audit')
  const left = [...d.not_arrived, ...d.unanswered, ...d.not_left]
  const button = desk.page.getByRole('button', { name: 'Close the day' })
  check('open ends stop the day', left.length > 0 && await button.isDisabled(), String(left.length))
  await desk.page.getByRole('region', { name: 'Guests who should have arrived' }).getByRole('link').first().waitFor()
  await desk.shot('night-audit-open')

  // The desk finishes them elsewhere; this page follows by itself.
  for (const b of d.not_arrived) await send('POST', `${b.id}/check-in`, { allow_not_ready: true }).catch(() => send('POST', `${b.id}/no-show`))
  for (const b of d.unanswered) await send('PATCH', `${b.id}/status`, { status: 'rejected' })
  for (const b of d.not_left) await send('POST', `${b.id}/check-out`, { allow_unpaid: true })
  await button.and(desk.page.locator(':enabled')).waitFor()
  check('the page follows, and the day can be closed', true)
  await button.click()
  const dialog = desk.page.getByRole('dialog', { name: 'Close the day' })
  check('warns that today is not over', await dialog.getByRole('note').isVisible())
  await dialog.getByLabel('Note').fill('Two late arrivals')
  await dialog.getByRole('button', { name: 'Close the day' }).click()
  const row = desk.page.getByTestId(`closed-${d.day}`)
  await row.getByText(/% full/).click()
  await row.getByText('Two late arrivals').waitFor()
  await desk.page.getByText('This day is closed.').waitFor()
  check('the closed day is listed with its note', true)
  check('the desk cannot open it again', await row.getByRole('button').count() === 0)
  await desk.shot('night-audit-closed')

  const boss = await signIn('manager')
  await boss.page.goto(`${WEB}/admin/night-audit`)
  const mine = boss.page.getByTestId(`closed-${d.day}`)
  await mine.getByText(/% full/).click()
  await mine.getByRole('button', { name: 'Open this day again…' }).click()
  await boss.page.getByRole('dialog').getByRole('button', { name: 'Open again' }).click()
  await mine.waitFor({ state: 'detached' })
  await row.waitFor({ state: 'detached' })
  check('a manager opens it again, and the desk sees that', await button.isEnabled())
  const viewer = await signIn('viewer')
  await viewer.page.goto(`${WEB}/admin/night-audit`)
  await viewer.page.getByText('This day is still open.').waitFor()
  check('viewer can only read', await viewer.page.getByRole('button', { name: 'Close the day' }).count() === 0)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
