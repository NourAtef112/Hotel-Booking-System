// Browser check: writing to a guest from the booking. Ready texts in two languages, the WhatsApp link, and the record of it.
// WhatsApp itself is never contacted. E-mail is off on the test server.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/guest-messages.mjs [output dir]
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
  const { arrivals } = await desk.get('/api/admin/front-desk/today')
  const b = arrivals.find((x) => x.status === 'confirmed')
  const token = await desk.page.evaluate(() => Object.values({ ...localStorage, ...sessionStorage }).find((v) => /^ey.*\..*\./.test(v)))
  await fetch(`${API}/api/admin/bookings/${b.id}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ guest_phone: '01001234567' }),
  })
  await desk.page.context().route('https://wa.me/**', (r) => r.fulfill({ body: 'stopped here', contentType: 'text/html' }))
  await desk.page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  const d = desk.page.getByRole('dialog', { name: `Booking #${b.id}` })
  await d.getByRole('button', { name: 'Write to guest' }).click()
  const form = d.getByRole('form', { name: 'Write to guest' })
  const text = form.getByLabel('Message text')
  check('starts with the confirmation', (await text.inputValue()).includes('Your booking is confirmed.') && (await text.inputValue()).includes(b.guest_name))
  check('e-mail is off and says so', await form.getByRole('button', { name: 'E-mail' }).isDisabled() && await form.getByText('E-mail is not set up').isVisible())
  await form.getByRole('button', { name: 'العربية' }).click()
  check('Arabic text, right to left', (await text.inputValue()).includes('تم تأكيد حجزك') && await text.getAttribute('dir') === 'rtl')
  await form.getByRole('button', { name: /^Message/ }).click()
  await desk.page.getByRole('option', { name: 'Reminder before arrival' }).click()
  check('another text, same language', (await text.inputValue()).includes('نتطلع إلى استقبالك'))
  await desk.page.waitForTimeout(300)
  await desk.shot('guest-messages')
  const [tab] = await Promise.all([desk.page.context().waitForEvent('page'), form.getByRole('button', { name: 'Open WhatsApp' }).click()])
  await tab.waitForURL('https://wa.me/**')
  check('WhatsApp opens with the number and text', tab.url().startsWith('https://wa.me/201001234567?text=') && decodeURIComponent(tab.url()).includes('نتطلع'), tab.url())
  await d.getByRole('list', { name: 'Messages to the guest' }).getByText('Opened in WhatsApp').waitFor()
  check('it is kept with the booking', await form.count() === 0)

  const viewer = await signIn('viewer')
  await viewer.page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  const v = viewer.page.getByRole('dialog', { name: `Booking #${b.id}` })
  await v.getByText('Opened in WhatsApp').waitFor()
  await v.getByText('Wrote to the guest').waitFor()
  check('viewer reads it, cannot write', await v.getByRole('button', { name: 'Write to guest' }).count() === 0)
  const hk = await signIn('housekeeping')
  await hk.page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  await hk.page.getByRole('dialog', { name: `Booking #${b.id}` }).waitFor()
  check('housekeeping does not see messages', await hk.page.getByText('Messages to the guest').count() === 0)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
