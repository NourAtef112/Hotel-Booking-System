// Browser check: a staff member changes their own password.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/password.mjs [output dir]
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173', API = process.env.API ?? 'http://localhost:8000'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const post = (path, body, token) => fetch(API + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body),
})
const signIn = (email, password) => post('/api/v1/auth/login', { email, password })
const browser = await chromium.launch({ channel: 'chrome' })

try {
  // A new account, so that nobody else's password changes.
  const email = `new${Date.now()}@e2e.ejust.edu.eg`
  const manager = (await (await signIn('manager@e2e.ejust.edu.eg', 'Passw0rd!')).json()).access_token
  const old = (await (await post('/api/admin/staff', { full_name: 'New Person', email, role: 'housekeeping' }, manager)).json()).temporary_password

  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
  page.setDefaultTimeout(10000)
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', email)
  await page.fill('input[type=password]', old)
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')

  await page.getByRole('button', { name: 'Change password' }).click()
  const box = page.getByRole('dialog', { name: 'Change password' })
  const fill = async (current, next, again = next) => {
    await box.getByLabel('Current password').fill(current)
    await box.getByLabel('New password', { exact: false }).first().fill(next)
    await box.getByLabel('New password again').fill(again)
    await box.getByRole('button', { name: 'Change password' }).click()
  }
  const says = (text) => box.getByText(text).waitFor().then(() => true, () => false)

  await fill(old, 'MyOwnPass2!', 'MyOwnPass3!')
  check('two different new passwords are refused', await says('The two new passwords are not the same.'))
  await fill('wrong-pass', 'MyOwnPass2!')
  check('a wrong current password is named as such', await says('The current password is not correct.'))
  check('and does not end the session', page.url().includes('/admin/') && await page.evaluate(() => !!localStorage.getItem('ejust_admin_token')))
  if (out) await page.screenshot({ path: `${out}/password-wrong.png` })
  await fill(old, old)
  check('the same password again is refused', await says('The new password must be different from the current one.'))
  check('the passwords are hidden', await box.locator('input[type=password]').count() === 3)
  await box.getByLabel('Show the passwords').check()
  check('and can be shown', await box.locator('input[type=password]').count() === 0)
  await fill(old, 'MyOwnPass2!')
  check('the change is confirmed', await says('Your password is changed.'))
  if (out) await page.screenshot({ path: `${out}/password-done.png` })
  await box.getByRole('button', { name: 'Done' }).click()
  await box.waitFor({ state: 'detached' })
  await page.reload()
  check('the person stays signed in', await page.getByRole('button', { name: 'Sign out' }).isVisible().catch(() => false)
    || await page.getByRole('button', { name: 'Sign out' }).waitFor().then(() => true, () => false))
  check('the old password no longer works', (await signIn(email, old)).status === 401)
  check('the new one does', (await signIn(email, 'MyOwnPass2!')).status === 200)

  // ── Arabic, on a phone ──
  await page.setViewportSize({ width: 360, height: 640 })
  await page.evaluate(() => localStorage.setItem('language', 'ar'))
  await page.reload()
  await page.getByRole('button', { name: 'فتح القائمة' }).click()
  await page.getByRole('button', { name: 'تغيير كلمة المرور' }).click()
  const arabic = page.getByRole('dialog', { name: 'تغيير كلمة المرور' })
  const inputs = arabic.locator('input[type=password]')
  for (const [i, v] of ['wrong-pass', 'MyOwnPass4!', 'MyOwnPass4!'].entries()) await inputs.nth(i).fill(v)
  await arabic.getByRole('button', { name: 'تغيير كلمة المرور' }).click()
  const said = await arabic.getByRole('alert').innerText()
  check('the answer is in Arabic too', said === 'كلمة المرور الحالية غير صحيحة.', said)
  await page.waitForTimeout(400)
  check('the buttons are reachable on a small phone', await arabic.getByRole('button', { name: 'إلغاء' }).evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight))
  if (out) await page.screenshot({ path: `${out}/password-ar-phone.png` })
} catch (e) {
  check('no unexpected error', false, e.message)
} finally {
  await browser.close()
}
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
