// Browser check: too many wrong passwords (English and Arabic), and signing out on the server.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/login.mjs [output dir]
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
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  page.setDefaultTimeout(10000)
  const signIn = async (email, password) => {
    await page.fill('input[type=email]', email)
    await page.fill('input[type=password]', password)
    const done = page.waitForResponse((r) => r.url().endsWith('/auth/login') && r.request().method() === 'POST')
    await page.click('button[type=submit]')
    return (await done).status()
  }
  const alert = page.getByRole('alert')

  // ── Signing out ──
  await page.goto(`${WEB}/login`)
  await signIn('manager@e2e.ejust.edu.eg', 'Passw0rd!')
  await page.waitForURL('**/admin/**')
  const token = await page.evaluate(() => localStorage.getItem('ejust_admin_token'))
  const me = async () => (await fetch(`${API}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).status
  check('the session works', await me() === 200)
  const told = page.waitForResponse((r) => r.url().endsWith('/auth/logout') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Sign out' }).click()
  check('Sign out tells the server', (await told).status() === 200)
  await page.waitForURL('**/login')
  check('a copy of the old session no longer works', await me() === 401)

  // ── Too many wrong passwords (an account that does not exist, so nobody is locked out) ──
  const email = `nobody${Date.now()}@e2e.ejust.edu.eg`
  const answers = []
  for (let i = 0; i < 5; i++) answers.push(await signIn(email, 'wrong-pass'))
  check('five wrong passwords are only refused', answers.every((s) => s === 401), answers.join())
  await alert.waitFor()
  check('a wrong password is named as such', (await alert.innerText()) === 'Invalid email or password')
  check('the sixth is paused', await signIn(email, 'wrong-pass') === 429)
  await page.getByText('Too many wrong passwords. Try again in 15 min.').waitFor()
  check('and says how long to wait', true)
  if (out) await page.screenshot({ path: `${out}/login-paused.png` })

  await page.getByRole('button', { name: 'العربية' }).click()
  await page.locator('html[dir=rtl]').waitFor()
  await signIn(email, 'wrong-pass')
  await alert.waitFor()
  const arabic = await alert.innerText()
  check('the message is in Arabic too', /محاولات كثيرة/.test(arabic) && !/[A-Za-z]/.test(arabic), arabic)
  if (out) await page.screenshot({ path: `${out}/login-paused-ar.png` })
} catch (e) {
  check('no unexpected error', false, e.message)
} finally {
  await browser.close()
}
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
