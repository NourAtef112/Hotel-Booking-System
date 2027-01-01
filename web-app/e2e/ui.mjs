// Browser check: keyboard use, dialogs, a page that breaks, and phone-sized screens.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/ui.mjs [output dir]
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173', API = process.env.API ?? 'http://localhost:8000'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const browser = await chromium.launch({ channel: 'chrome' })
const PAGES = ['overview', 'front-desk', 'bookings', 'calendar', 'rooms', 'housekeeping', 'maintenance', 'guests', 'messages', 'night-audit', 'reports', 'staff', 'audit']

async function signIn(viewport) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  return page
}
const focusInside = (dialog) => dialog.evaluate((d) => d.contains(document.activeElement))

try {
  const page = await signIn({ width: 1440, height: 900 })

  // ── Shortcuts ──
  await page.locator('h1').first().waitFor()
  await page.keyboard.press('g'); await page.keyboard.press('b')
  await page.waitForURL('**/admin/bookings')
  check('G then B opens Bookings', true)
  await page.keyboard.press('Shift+?')
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await help.waitFor()
  await page.keyboard.press('Escape')
  check('? shows the shortcuts, Escape closes them', await help.count() === 0)
  await page.getByPlaceholder('Guest, phone, room or #id…').pressSequentially('gr')
  await page.waitForTimeout(300)
  check('letters typed in a field are not shortcuts', page.url().endsWith('/admin/bookings'))
  await page.getByPlaceholder('Guest, phone, room or #id…').fill('')

  // ── A dialog keeps the keyboard ──
  const opener = page.getByRole('button', { name: 'New Booking' })
  await opener.focus()
  await page.keyboard.press('Enter')
  const form = page.getByRole('dialog', { name: 'New Manual Booking' })
  await form.waitFor()
  let inside = await focusInside(form)
  for (let i = 0; i < 20; i++) { await page.keyboard.press('Tab'); inside &&= await focusInside(form) }
  await page.keyboard.press('Shift+Tab')
  check('Tab stays inside a dialog', inside && await focusInside(form))
  await form.getByRole('button', { name: /^Country code/ }).click()
  await page.keyboard.press('Escape')
  await form.getByRole('button', { name: /Select a room/ }).click()
  await page.getByRole('listbox', { name: 'Room' }).waitFor()
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Escape')
  check('Escape in a dropdown keeps the dialog', await form.isVisible() && await page.getByRole('listbox').count() === 0)
  const body = form.locator('.overflow-y-auto').first()
  check('nothing slides sideways', await body.evaluate((b) => b.scrollLeft === 0 && b.scrollWidth <= b.clientWidth))
  await form.getByRole('button', { name: 'Create Booking' }).click()
  check('a form says what is missing', await form.getByRole('alert').count() === 4)
  if (out) await page.screenshot({ path: `${out}/ui-new-booking.png` })
  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })
  check('closing it returns to the button', await opener.evaluate((b) => b === document.activeElement))

  await page.locator('tbody tr', { hasText: '#' }).first().locator('td').nth(2).click() // not a loading row
  const booking = page.getByRole('dialog', { name: /^Booking #/ })
  await booking.waitFor()
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog', { name: 'Search' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Search' }).waitFor({ state: 'detached' })
  await page.waitForTimeout(400)
  check('Escape closes only the top window', await booking.isVisible())
  await page.keyboard.press('Escape')
  await booking.waitFor({ state: 'detached' })

  // ── Rooms: the shared dialogs ──
  await page.goto(`${WEB}/admin/rooms`)
  await page.getByRole('button', { name: 'Add Room' }).click()
  const add = page.getByRole('dialog', { name: 'Add New Room' })
  await add.getByLabel('Room Number').fill('900')
  await add.getByLabel('Price per Night (EGP)').fill('700')
  await add.getByRole('button', { name: 'Add Room' }).click()
  await add.waitFor({ state: 'detached' })
  await page.getByText('900', { exact: true }).first().waitFor()
  check('a room can still be added', true)
  await page.getByRole('button', { name: 'Add Room' }).click()
  await add.getByLabel('Room Number').fill('900')
  await add.getByLabel('Price per Night (EGP)').fill('700')
  await add.getByRole('button', { name: 'Add Room' }).click()
  check('a taken number is explained', /already exists/.test(await add.getByRole('alert').innerText()))

  // ── A page that breaks ──
  await page.route(`${API}/api/admin/staff`, (r) => r.fulfill({ json: { not: 'a list' }, headers: { 'access-control-allow-origin': '*' } }))
  await page.goto(`${WEB}/admin/staff`)
  await page.getByText('This page stopped working').waitFor()
  await page.getByRole('link', { name: 'Rooms' }).click()
  await page.getByRole('heading', { name: 'Rooms' }).waitFor()
  check('a broken page leaves the rest working', true)

  // ── Phone ──
  const phone = await signIn({ width: 390, height: 844 })
  for (const p of PAGES) {
    await phone.goto(`${WEB}/admin/${p}`)
    await phone.locator('h1').first().waitFor()
    await phone.waitForFunction(() => !document.querySelector('main .animate-pulse'))
    await phone.waitForTimeout(400)
    // Wide things may scroll in their own box; the page itself may not.
    const wide = await phone.evaluate(() => {
      const main = document.querySelector('main'), limit = innerWidth + 1
      const boxed = (e) => { for (let x = e.parentElement; x && x !== main; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX)) return true; return false }
      return [...main.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && e.textContent && (r.right > limit || r.left < -1) && !boxed(e) && !e.closest('svg') })
        .slice(0, 3).map((e) => `<${e.tagName.toLowerCase()} ${String(e.className).slice(0, 60)}> ${Math.round(e.getBoundingClientRect().right)}`)
    })
    check(`phone: ${p} fits`, wide.length === 0, wide.join(' ; '))
    if (out) await phone.screenshot({ path: `${out}/phone-${p}.png` })
  }
} catch (e) {
  check('ran to the end', false, e.message)
}
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
