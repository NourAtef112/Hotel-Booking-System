// Browser check: registration card, confirmation and receipt. Right content, one page each, black on white.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/print.mjs [output dir]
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
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 1200 }, colorScheme: 'dark' })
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
  const api = (path, body) => fetch(API + path, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  }).then((r) => r.json())
  return { ctx, page, api }
}

try {
  const { ctx, page, api } = await signIn('front_desk')
  const b = (await api('/api/admin/front-desk/today')).in_house.at(-1) // folio.mjs changes the first ones
  await api(`/api/admin/bookings/${b.id}/charges`, { description: 'Laundry', amount: '75.50', request_id: 'print-check' })
  await api(`/api/admin/bookings/${b.id}/payments`, { amount: '100', method: 'cash', request_id: 'print-check' })

  await page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  const dialog = page.getByRole('dialog', { name: `Booking #${b.id}` })
  for (const [label, kind] of [['Registration card', 'registration'], ['Booking confirmation', 'confirmation'], ['Receipt', 'receipt']]) {
    const [tab] = await Promise.all([ctx.waitForEvent('page'), dialog.getByRole('link', { name: label }).click()])
    tab.setDefaultTimeout(8000)
    await tab.getByRole('heading', { level: 1, name: label }).waitFor()
    await tab.waitForFunction(() => !document.querySelector('[data-testid=print-loading]'))
    const text = await tab.locator('article').innerText()
    check(`${kind}: names the guest and the booking`, text.includes(b.guest_name) && text.includes(`#${b.id}`))
    if (kind === 'receipt') {
      const total = (b.total_price + 75.5).toLocaleString('en-US', { minimumFractionDigits: 2 })
      const owed = (b.total_price - 24.5).toLocaleString('en-US', { minimumFractionDigits: 2 })
      check('receipt: adds up', text.includes('Laundry') && text.includes(`${total} EGP`) && (await tab.getByTestId('print-balance').innerText()).includes(`${owed} EGP`), text)
    }
    if (out) await tab.screenshot({ path: `${out}/print-${kind}.png`, fullPage: true })
    await tab.emulateMedia({ media: 'print' })
    check(`${kind}: no buttons on paper`, !(await tab.getByRole('button').isVisible()))
    const pdf = (await tab.pdf({ format: 'A4', preferCSSPageSize: true, printBackground: true })).toString('latin1')
    const pages = (pdf.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length
    check(`${kind}: fits on one page`, pages === 1, `${pages} pages`)
    await tab.close()
  }

  const cancelled = (await api('/api/admin/bookings?status=cancelled')).items[0]
  await page.goto(`${WEB}/admin/print/confirmation/${cancelled.id}`)
  await page.getByRole('alert').getByText('not available for this booking').waitFor()
  check('no confirmation for a cancelled booking', true)

  const maid = await signIn('housekeeping')
  await maid.page.goto(`${WEB}/admin/print/registration/${b.id}`)
  await maid.page.getByRole('alert').getByText("doesn't have access").waitFor()
  check('housekeeping cannot print guest papers', true)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
