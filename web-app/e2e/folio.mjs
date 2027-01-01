// Browser check: a booking's folio. Charges, payments, refunds, and the question at check-out.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/folio.mjs [output dir]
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
  // 409 at check-out is the "still owes" question.
  page.on('response', (r) => { if (r.url().startsWith(API) && r.status() >= 400 && r.status() !== 409) problems.push(`${role}: ${r.status()} ${r.url()}`) })
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', `${role}@e2e.ejust.edu.eg`)
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  const token = await page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }).find((v) => /^ey.*\..*\./.test(v)))
  const get = (path) => fetch(API + path, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json())
  const open = async (id) => {
    await page.goto(`${WEB}/admin/bookings?open=${id}`)
    const dialog = page.getByRole('dialog', { name: `Booking #${id}` })
    await dialog.waitFor()
    return dialog
  }
  return { page, get, open }
}
const egp = (n) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })} EGP`

try {
  const desk = await signIn('front_desk')
  const { in_house } = await desk.get('/api/admin/front-desk/today')
  const [b, second] = in_house
  let d = await desk.open(b.id)
  const balance = (dlg, label, n) => dlg.getByTestId('folio-balance').filter({ hasText: label }).filter({ hasText: egp(n) }).waitFor()
  await balance(d, 'Still owed', b.total_price)
  check('a new stay owes its room price', true)

  await d.getByRole('button', { name: 'Add charge' }).click()
  const charge = d.getByRole('form', { name: 'Add a charge' })
  await charge.getByLabel('Amount (EGP)').fill('75.5')
  await charge.getByLabel('What for').fill('Laundry')
  await charge.getByRole('button', { name: 'Add charge' }).click()
  const total = b.total_price + 75.5
  await balance(d, 'Still owed', total)
  check('an extra charge raises the balance', true)

  await d.getByRole('button', { name: 'Record payment' }).click()
  const pay = d.getByRole('form', { name: 'Record a payment' })
  check('the payment form starts with what is owed', await pay.getByLabel('Amount (EGP)').inputValue() === String(total))
  await pay.getByLabel('Amount (EGP)').fill('100')
  await pay.getByRole('button', { name: /^Method/ }).click()
  await desk.page.getByRole('option', { name: 'Bank transfer' }).click()
  await pay.getByRole('button', { name: 'Save payment' }).click()
  check('a transfer needs its number', await pay.isVisible() && (await desk.get(`/api/admin/bookings/${b.id}/folio`)).payments.length === 0)
  await pay.getByLabel('Transfer number').fill('TRX-1001')
  await pay.getByRole('button', { name: 'Save payment' }).dblclick()
  await balance(d, 'Still owed', total - 100)
  let f = await desk.get(`/api/admin/bookings/${b.id}/folio`)
  check('a double click saves one payment', f.payments.length === 1 && f.payments[0].reference === 'TRX-1001' && f.balance === total - 100, JSON.stringify(f.payments))
  check('front desk has no refund or remove button', await d.getByRole('button', { name: /^(Refund|Remove)/ }).count() === 0)

  // ── Manager, seeing it live, then giving money back ──
  const boss = await signIn('manager')
  const m = await boss.open(b.id)
  await balance(m, 'Still owed', total - 100)
  await d.getByRole('button', { name: 'Record payment' }).click()
  await d.getByRole('form').getByRole('button', { name: 'Save payment' }).click()
  await balance(d, 'Paid in full', 0)
  await balance(m, 'Paid in full', 0)
  check('another screen follows by itself', true)
  await m.getByRole('button', { name: 'Refund' }).first().click()
  const refund = m.getByRole('form', { name: 'Record a refund' })
  await refund.getByLabel('Amount (EGP)').fill('40')
  await refund.getByLabel('Reason').fill('Laundry was late')
  await refund.getByRole('button', { name: 'Save refund' }).click()
  await balance(m, 'Still owed', 40)
  await m.getByRole('button', { name: 'Remove Laundry' }).click()
  await m.getByRole('form', { name: 'Remove a charge' }).getByLabel('Reason').fill('Goodwill')
  await m.getByRole('button', { name: 'Remove charge' }).click()
  await balance(m, 'To give back', 35.5)
  check('refund and removed charge add up', true)
  await m.getByRole('list', { name: 'Change history' }).getByText('Recorded refund').waitFor()
  await m.getByRole('list', { name: 'Change history' }).getByText('Removed charge').first().waitFor()
  check('the history names them', true)
  if (out) {
    await m.getByTestId('folio').scrollIntoViewIfNeeded()
    await boss.page.screenshot({ path: `${out}/folio.png` })
  }

  // ── Check-out ──
  await desk.page.goto(`${WEB}/admin/front-desk`)
  const row = desk.page.getByTestId('fd-in-house').getByTestId(`fd-row-${second.id}`)
  const out1 = row.getByRole('button', { name: /^Check out/ })
  await out1.click()
  if (await row.getByRole('button', { name: 'Free the remaining nights?' }).count()) await row.getByRole('button', { name: 'Free the remaining nights?' }).click()
  await row.getByRole('alert').getByText(/still owes .* EGP/).waitFor()
  const asked = await row.getByRole('alert').innerText()
  check('check-out asks about unpaid money', (await desk.get(`/api/admin/bookings/${second.id}`)).status === 'checked_in')
  if (out) await desk.page.screenshot({ path: `${out}/folio-checkout.png` })
  await row.getByRole('link', { name: 'Take payment' }).click()
  d = desk.page.getByRole('dialog', { name: `Booking #${second.id}` })
  await d.getByTestId('folio-balance').waitFor()
  const early = (await desk.get(`/api/admin/bookings/${second.id}/folio`)).balance_if_leaving_today
  check('the folio says what is owed when leaving today', asked.includes(early.toLocaleString('en-US')) && (await d.getByTestId('folio-early').innerText()).includes(egp(early)), asked)
  await d.getByRole('button', { name: /^Check out/ }).first().click()
  await d.getByRole('button', { name: 'Check out anyway' }).click()
  await d.getByRole('button', { name: 'Check out anyway' }).waitFor({ state: 'detached' })
  check('and lets the desk go ahead', (await desk.get(`/api/admin/bookings/${second.id}`)).status === 'checked_out')
  check('nothing left to save after an early check-out', await d.getByRole('button', { name: 'No Changes' }).count() === 1)

  // ── Others ──
  const viewer = await signIn('viewer')
  const v = await viewer.open(b.id)
  await balance(v, 'To give back', 35.5)
  check('viewer sees the folio, changes nothing', await v.getByRole('button', { name: /Record payment|Add charge|^Refund|^Remove/ }).count() === 0)
  const maid = await signIn('housekeeping')
  const h = await maid.open(b.id)
  await maid.page.waitForTimeout(500)
  check('housekeeping sees no money', await h.getByTestId('folio').count() === 0)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
