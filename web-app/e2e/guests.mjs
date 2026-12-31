// Browser check: guest profiles. Editing, flags, do-not-rent at the front desk, merging duplicates.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/guests.mjs [output dir]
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
  // 409: do not rent, and the "different ID numbers" question.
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
  // ── Front desk: from a booking to the profile, edit it ──
  const desk = await signIn('front_desk')
  const { arrivals } = await desk.get('/api/admin/front-desk/today')
  const b = arrivals.find((x) => x.status === 'confirmed')
  await desk.page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  await desk.page.getByRole('dialog', { name: `Booking #${b.id}` }).getByRole('link', { name: b.guest_name }).click()
  const p = desk.page.getByTestId(`guest-profile-${b.guest_id}`)
  await p.getByRole('button', { name: 'Edit profile' }).click()
  check('a booking leads to its guest', true)
  check('front desk has no do-not-rent or merge button', await p.getByRole('button', { name: /Do not rent|Merge/ }).count() === 0)

  const form = p.getByRole('form', { name: 'Edit guest' })
  await form.getByLabel('Name', { exact: true }).fill('Salma Nour')
  await form.getByLabel('Email').fill('salma@example.org')
  await form.getByLabel('Nationality').fill('Egyptian')
  await form.getByLabel('National ID').fill('29505051234567')
  await form.getByLabel(/^Notes/).fill('Late arrival, call first')
  await form.getByRole('button', { name: 'Save profile' }).click()
  await form.waitFor({ state: 'detached' })
  await p.getByText('Late arrival, call first').first().waitFor()
  await p.getByRole('button', { name: 'VIP' }).click()
  await p.getByRole('button', { name: 'VIP', pressed: true }).waitFor()
  let g = await desk.get(`/api/admin/guests/${b.guest_id}`)
  check('the edit is saved, the ID masked', g.full_name === 'Salma Nour' && g.nationality === 'Egyptian' && g.national_id_masked.endsWith('4567') && g.flags.join() === 'vip', JSON.stringify(g))
  check('the ID number is not on the page', !(await desk.page.content()).includes('29505051234567'))
  await desk.page.waitForTimeout(800) // the search follows the new e-mail
  check('the guest stays on screen after a new e-mail', await p.isVisible())

  // ── Manager: do not rent, and the front desk sees it by itself ──
  await desk.page.goto(`${WEB}/admin/front-desk`)
  const row = desk.page.getByTestId('fd-arrivals').getByTestId(`fd-row-${b.id}`)
  await row.getByText('VIP', { exact: true }).waitFor()
  const boss = await signIn('manager')
  await boss.page.goto(`${WEB}/admin/guests?q=salma@example.org&open=${b.guest_id}`)
  const m = boss.page.getByTestId(`guest-profile-${b.guest_id}`)
  await m.getByRole('button', { name: 'Do not rent' }).click()
  const why = m.getByRole('form', { name: 'Do not rent' })
  await why.getByRole('button', { name: 'Mark do not rent' }).click()
  check('do not rent needs a reason', await why.isVisible() && (await boss.get(`/api/admin/guests/${b.guest_id}`)).flags.length === 1)
  await why.getByRole('textbox').fill('Damaged room 104')
  await why.getByRole('button', { name: 'Mark do not rent' }).click()
  await m.getByTestId('do-not-rent').getByText('Damaged room 104').waitFor()
  await m.getByRole('list', { name: 'Change history' }).getByText('Edited guest profile').first().waitFor()
  check('the flag and its history show', true)
  await boss.shot('guest-profile')
  await row.getByText('Do not rent').waitFor()
  check('the front desk sees it without reloading', true)
  await row.getByRole('button', { name: 'Check in' }).click()
  await row.getByRole('alert').waitFor()
  check('and cannot check the guest in', /do not rent/i.test(await row.getByRole('alert').innerText()) && await row.getByRole('button', { name: /anyway/ }).count() === 0
    && (await desk.get(`/api/admin/bookings/${b.id}`)).status === 'confirmed', await row.getByRole('alert').innerText())
  await desk.shot('guest-front-desk')
  await desk.page.goto(`${WEB}/admin/bookings?open=${b.id}`)
  await desk.page.getByRole('note').getByText(/do not rent/).waitFor()
  await desk.page.waitForTimeout(500) // the dialog's opening animation
  await desk.shot('guest-booking')
  await boss.page.getByRole('button', { name: /^Show/ }).click()
  await boss.page.getByRole('option', { name: 'Do not rent' }).click()
  await boss.page.getByText('of 1 guests').waitFor()
  check('the filter finds the guest', await m.isVisible())
  await m.getByRole('button', { name: 'Do not rent' }).click()
  await why.getByRole('button', { name: 'Allow this guest again' }).click()
  await boss.page.getByText('No guests match your search or filter').waitFor()
  g = await boss.get(`/api/admin/guests/${b.guest_id}`)
  check('a manager can allow them again', g.flags.join() === 'vip' && g.do_not_rent_reason === null, JSON.stringify(g.flags))

  // ── Merging ──
  await boss.page.getByRole('button', { name: 'Show all guests' }).click()
  await boss.page.getByRole('button', { name: /^Show:/ }).click()
  await boss.page.getByRole('option', { name: 'Possible duplicates' }).click()
  await boss.page.getByText('of 2 guests').waitFor()
  const { items } = await boss.get('/api/admin/guests?q=mona&sort=name&order=asc&page=1&page_size=10')
  const keep = items.find((x) => x.full_name === 'Mona Adel'), other = items.find((x) => x.full_name === 'Mona A. Adel')
  await boss.page.getByRole('button', { name: /Mona Adel/ }).click()
  const k = boss.page.getByTestId(`guest-profile-${keep.id}`)
  await k.getByText('Same phone').waitFor()
  await k.getByRole('button', { name: 'Merge with…' }).click()
  await k.getByLabel('Find the other profile of this guest').fill('mona')
  await k.getByRole('list', { name: 'Found profiles' }).getByRole('button', { name: /^Merge Mona A/ }).click()
  await k.getByRole('button', { name: 'Merge profiles' }).click()
  await k.getByRole('button', { name: 'Merge anyway' }).waitFor()
  check('different ID numbers ask first', (await boss.get(`/api/admin/guests/${other.id}`)).id === other.id)
  await boss.shot('guest-merge')
  await k.getByRole('button', { name: 'Merge anyway' }).click()
  await boss.page.getByText('No guests match your search or filter').waitFor()
  g = await boss.get(`/api/admin/guests/${keep.id}`)
  check('one profile is left, with both sets of notes', g.notes.includes('Prefers a quiet room') && g.notes.includes('mona.adel@example.org') && !!(await boss.get(`/api/admin/guests/${other.id}`)).detail, g.notes)

  // ── Viewer ──
  const viewer = await signIn('viewer')
  await viewer.page.goto(`${WEB}/admin/guests?q=mona@example.org&open=${keep.id}`)
  const v = viewer.page.getByTestId(`guest-profile-${keep.id}`)
  await v.getByRole('list', { name: 'Change history' }).getByText('Merged another profile into this one').waitFor()
  check('viewer sees the profile, changes nothing', await v.getByRole('button').count() === 0)
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no failed requests or page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
