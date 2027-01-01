// Browser check: the dashboard in Arabic, on every page: language, direction, leftover English, layout.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/arabic.mjs [output dir]
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const browser = await chromium.launch({ channel: 'chrome' })
const PAGES = ['overview', 'front-desk', 'bookings', 'calendar', 'rooms', 'housekeeping', 'maintenance', 'guests', 'messages', 'night-audit', 'reports', 'staff', 'audit']

/** What people typed stays as it is: the names, repairs and messages that e2e_seed.py writes. */
const TYPED = /Guest \d+|(Admin|Manager|Front Desk|Housekeeping|Maintenance|Viewer) Tester|AC not cooling|Loose door handle|Youssef Adel|Amira Hassan|Can I extend my stay\?|Is parking available\?/g
/** Texts on screen that still have English words in them. */
const leftover = (page, scope = 'body') => page.evaluate(([sel, typed]) => {
  const data = new RegExp(typed, 'g')
  const fine = /^(E-JUST|EJUST|RevPAR|Excel|PDF|Esc|Enter|Ctrl|English|Paymob|K|G|EGP|AC)$/
  const found = new Set()
  const add = (text, el) => {
    if (!text || el.closest('script, style, svg')) return
    if (/@/.test(text)) return
    const words = (text.replace(data, '').match(/[A-Za-z][A-Za-z'’-]+/g) ?? []).filter((w) => !fine.test(w))
    if (words.length) found.add(text.trim().replace(/\s+/g, ' ').slice(0, 90))
  }
  for (const root of document.querySelectorAll(sel)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) { const el = walk.currentNode.parentElement; if (el.checkVisibility()) add(walk.currentNode.textContent, el) }
    for (const el of root.querySelectorAll('[aria-label],[title],[placeholder]')) {
      if (!el.checkVisibility()) continue
      for (const a of ['aria-label', 'title', 'placeholder']) add(el.getAttribute(a), el)
    }
  }
  return [...found]
}, [scope, TYPED.source])

async function signIn(viewport) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000)
  await page.goto(`${WEB}/login`)
  await page.getByRole('button', { name: 'العربية' }).click()
  await page.getByRole('heading', { name: 'دخول الموظفين' }).waitFor()
  return page
}
async function enter(page) {
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  await page.locator('h1').first().waitFor()
}

try {
  const page = await signIn({ width: 1440, height: 900 })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  check('the sign-in page changes to Arabic', await page.evaluate(() => document.documentElement.dir === 'rtl' && document.documentElement.lang === 'ar'))
  if (out) await page.screenshot({ path: `${out}/ar-login.png` })
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'wrong-password')
  await page.click('button[type=submit]')
  await page.getByText('البريد الإلكتروني أو كلمة المرور غير صحيحة').waitFor()
  check('a wrong password is explained in Arabic', true)
  await enter(page)
  check('the menu is on the right', await page.locator('aside').evaluate((a) => a.getBoundingClientRect().right === innerWidth))

  const all = new Map()
  for (const p of PAGES) {
    await page.goto(`${WEB}/admin/${p}`)
    await page.locator('main h1').first().waitFor()
    await page.waitForTimeout(900)
    const wide = await page.evaluate(() => {
      const box = document.querySelector('main').parentElement.parentElement
      return document.documentElement.scrollWidth > innerWidth || box.scrollWidth > box.clientWidth + 1
    })
    check(`${p}: nothing slides sideways`, !wide)
    for (const t of await leftover(page)) all.set(t, [...(all.get(t) ?? []), p])
    if (out) await page.screenshot({ path: `${out}/ar-${p}.png` })
  }

  // ── A booking, its lists and the server's messages ──
  await page.goto(`${WEB}/admin/bookings`)
  await page.locator('tbody tr', { hasText: '#' }).first().locator('td').nth(2).click() // not a loading row
  const booking = page.getByRole('dialog', { name: /^الحجز رقم/ })
  await booking.waitFor()
  await page.waitForTimeout(900)
  for (const t of await leftover(page, '[role=dialog]')) all.set(t, [...(all.get(t) ?? []), 'booking'])
  if (out) await page.screenshot({ path: `${out}/ar-booking.png` })
  await page.keyboard.press('Escape')
  await booking.waitFor({ state: 'detached' })

  await page.getByRole('button', { name: 'حجز جديد' }).click()
  const form = page.getByRole('dialog', { name: 'حجز يدوي جديد' })
  await form.waitFor()
  await form.getByRole('button', { name: /تاريخ الوصول/ }).click()
  await page.waitForTimeout(300)
  for (const t of await leftover(page, '[role=dialog]')) all.set(t, [...(all.get(t) ?? []), 'new booking'])
  if (out) await page.screenshot({ path: `${out}/ar-new-booking.png` })
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')

  await page.goto(`${WEB}/admin/overview`)
  await page.getByRole('button', { name: 'الإشعارات', exact: true }).click()
  await page.waitForTimeout(500)
  if (out) await page.screenshot({ path: `${out}/ar-bell.png` })
  for (const t of await leftover(page, 'header')) all.set(t, [...(all.get(t) ?? []), 'bell'])

  // Any server sentence will do, so let the sign-in form show one with a name and a date in it.
  const login = await page.context().newPage()
  await login.route('**/api/v1/auth/login', (route) => route.fulfill({
    status: 429, headers: { 'Access-Control-Allow-Origin': '*' },
    json: { detail: { message: 'Room 101 is blocked until 05 Jan (Painting). Move the booking to another room.' } },
  }))
  await login.goto(`${WEB}/login`)
  await login.fill('input[type=email]', 'someone@e2e.ejust.edu.eg')
  await login.fill('input[type=password]', 'whatever')
  await login.click('button[type=submit]')
  const said = await login.getByRole('alert').innerText()
  await login.close()
  check('server messages are translated', said === 'الغرفة 101 محجوبة حتى 05 يناير (Painting). انقل الحجز إلى غرفة أخرى.', said)

  const left = [...all]
  check('no English left on the pages', left.length === 0, `\n${left.map(([t, where]) => `   ${where.slice(0, 3).join(', ')}: ${t}`).join('\n')}`)
  check('no page errors', errors.length === 0, errors.join(' | '))

  // ── Paper ──
  await page.goto(`${WEB}/admin/bookings`)
  await page.locator('tbody tr', { hasText: '#' }).first().locator('td').nth(2).click() // not a loading row
  const id = (await page.getByRole('dialog', { name: /^الحجز رقم/ }).getAttribute('aria-label')).match(/\d+/)[0]
  await page.goto(`${WEB}/admin/print/confirmation/${id}`)
  await page.getByRole('heading', { level: 1, name: 'تأكيد الحجز' }).waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-testid=print-loading]'))
  const paper = await leftover(page, 'article')
  check('the confirmation is in Arabic', paper.length === 0, paper.join(' | '))
  if (out) await page.screenshot({ path: `${out}/ar-print.png`, fullPage: true })
  await page.goto(`${WEB}/admin/night-audit`)

  // ── Phone ──
  const phone = await signIn({ width: 390, height: 844 })
  await enter(phone)
  await phone.waitForTimeout(400)
  const aside = phone.locator('aside')
  check('on a phone the menu waits outside the right edge', await aside.evaluate((a) => a.getBoundingClientRect().left >= innerWidth))
  await phone.getByRole('button', { name: 'فتح القائمة' }).click()
  await phone.waitForTimeout(500)
  check('and opens from the right', await aside.evaluate((a) => Math.round(a.getBoundingClientRect().right) === innerWidth))
  if (out) await phone.screenshot({ path: `${out}/ar-phone-menu.png` })
  for (const p of PAGES) {
    await phone.goto(`${WEB}/admin/${p}`)
    await phone.locator('main h1').first().waitFor()
    await phone.waitForTimeout(500)
    check(`phone ${p}: fits`, await phone.evaluate(() => {
      const box = document.querySelector('main').parentElement.parentElement
      return document.documentElement.scrollWidth <= innerWidth && box.scrollWidth <= box.clientWidth + 1
    }))
  }

  // ── And back ──
  await page.getByRole('button', { name: 'English' }).click()
  await page.getByRole('heading', { name: 'Night Audit' }).waitFor()
  check('the switch goes back to English', await page.evaluate(() => document.documentElement.dir === 'ltr'))
} catch (e) {
  failed++
  console.log('FAIL', e.message.split('\n').slice(0, 4).join(' '))
} finally {
  await browser.close()
}
console.log(`${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
