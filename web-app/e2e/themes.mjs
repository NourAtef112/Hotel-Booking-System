// Browser check: every page in light and dark mode. Readable text, menus that aren't cut off,
// and a booking dialog whose body stays above its buttons.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/themes.mjs light|dark [screenshot dir]
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173'
const [theme, shots] = process.argv.slice(2)
if (!['light', 'dark'].includes(theme)) throw new Error('Say which theme: light or dark')
// Faint captions are deliberate, fainter in dark mode; this catches text that has all but vanished.
const MIN_CONTRAST = { light: 2.4, dark: 1.6 }
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}

/** Texts on screen whose contrast with what is painted behind them is too low. */
function lowContrast(min) {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const seen = new Map()
  const rgba = (css) => { // the canvas also resolves color-mix() and friends
    if (!seen.has(css)) seen.set(css, resolve(css))
    return seen.get(css)
  }
  const resolve = (css) => {
    canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = css; canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
  const base = document.documentElement.classList.contains('dark') ? [8, 8, 8] : [240, 240, 244]
  const bad = new Set()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.data.trim(), el = n.parentElement
    if (!text || !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
    const r = el.getBoundingClientRect()
    if (!r.width || r.bottom < 0 || r.top > innerHeight) continue
    if (el.closest('[aria-hidden=true], :disabled, svg')) continue
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue // covered by a dialog
    const layers = []
    for (let e = el; e; e = e.parentElement) layers.push(getComputedStyle(e).backgroundColor)
    const bg = layers.reverse().reduce((under, c) => over(rgba(c), under), base)
    const fg = over(rgba(getComputedStyle(el).color), bg)
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
    const ratio = (a + 0.05) / (b + 0.05)
    if (ratio < min) bad.add(`"${text.slice(0, 30)}" ${ratio.toFixed(1)}`)
  }
  return [...bad]
}

const PAGES = ['overview', 'front-desk', 'bookings', 'calendar', 'rooms', 'housekeeping', 'maintenance', 'guests', 'messages', 'night-audit', 'reports', 'staff', 'audit']
const browser = await chromium.launch({ channel: 'chrome' })
const problems = []

async function run() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
  await ctx.addInitScript((t) => localStorage.setItem('theme', t), theme)
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.setDefaultNavigationTimeout(30000) // the dev server's first load is slow
  page.on('crash', () => problems.push(`page crashed at ${page.url()}`))
  page.on('pageerror', (e) => problems.push(`${theme}: ${e.message}`))
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${theme}-${name}.png` })
  const readable = async (name) => {
    await page.waitForTimeout(700) // entry animations
    const bad = await page.evaluate(lowContrast, MIN_CONTRAST[theme])
    check(`${theme}: ${name} is readable`, bad.length === 0, bad.join(', '))
    await shot(name)
  }
  /** Open a dropdown and check that all of it is on screen and on top. */
  const menu = async (name, trigger, panel = page.getByRole('listbox')) => {
    await trigger.click()
    await panel.waitFor()
    const clear = await panel.evaluate((p) => {
      const r = p.getBoundingClientRect()
      const corners = [[r.left + 12, r.top + 12], [r.right - 12, r.top + 12], [r.left + 12, r.bottom - 12], [r.right - 12, r.bottom - 12]]
      return r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && corners.every(([x, y]) => p.contains(document.elementFromPoint(x, y)))
    })
    check(`${theme}: ${name} menu is fully visible`, clear)
    await readable(name)
    await page.keyboard.press('Escape')
    check(`${theme}: ${name} closes with Escape`, await panel.count() === 0)
  }
  const go = async (path) => {
    await page.goto(`${WEB}/admin/${path}`)
    // Not 'networkidle': the live-updates connection never goes idle.
    await page.locator('main h1, h1').first().waitFor()
    await page.waitForFunction(() => !document.querySelector('.animate-pulse:not(.rounded-full.bg-emerald-400)') /* the Live dot always pulses */)
    await page.waitForTimeout(300)
  }

  await page.goto(`${WEB}/login`)
  await readable('login')
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')

  for (const p of PAGES) {
    await go(p)
    await readable(p)
    check(`${theme}: ${p} has no browser-styled dropdown or date field`, await page.locator('select, input[type=date]').count() === 0)
  }

  // ── Booking dialog, at a normal and a short window ──
  await go('bookings')
  await page.getByRole('button', { name: 'All Statuses' }).click()
  await page.getByRole('option', { name: 'Confirmed' }).click()
  await page.waitForTimeout(800)
  await page.locator('tbody tr', { hasText: '#' }).first().locator('td').nth(2).click() // not a loading row
  const dialog = page.getByRole('dialog', { name: /Booking #/ })
  await dialog.waitFor()
  for (const height of [900, 620]) {
    await page.setViewportSize({ width: 1440, height })
    await page.waitForTimeout(400)
    const fits = await dialog.evaluate((d) => {
      const body = d.querySelector('[data-testid=booking-body]'), foot = body.nextElementSibling
      const b = body.getBoundingClientRect(), f = foot.getBoundingClientRect(), box = d.getBoundingClientRect()
      body.scrollTop = body.scrollHeight
      const last = body.lastElementChild.getBoundingClientRect()
      return { ok: b.bottom <= f.top + 1 && f.bottom <= box.bottom + 1 && b.height > 60 && last.bottom <= f.top + 1, body: b.height }
    })
    check(`${theme}: booking dialog scrolls above its buttons at ${height}px`, fits.ok, JSON.stringify(fits))
    await readable(`booking-dialog-${height}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await dialog.getByTestId('booking-body').evaluate((b) => { b.scrollTop = 0 })
  const date = dialog.locator('button[aria-haspopup=dialog]').first()
  await date.scrollIntoViewIfNeeded()
  await menu('booking-date', date, page.getByRole('dialog', { name: 'Check-in' }))
  check(`${theme}: Escape in the date picker keeps the booking open`, await dialog.count() === 1)

  await dialog.getByRole('button', { name: 'Record payment' }).click()
  const pay = dialog.getByRole('form', { name: 'Record a payment' })
  await pay.scrollIntoViewIfNeeded()
  await readable('folio-payment')
  await menu('folio-method', pay.getByRole('button', { name: /^Method/ }))

  // ── Calendar: a booking's popup, and the new booking dialog ──
  await go('calendar')
  await page.locator('[data-testid^=tc-bar-]').first().click()
  await readable('calendar-popup')
  await page.keyboard.press('Escape')
  await menu('calendar-goto', page.getByRole('button', { name: /^Go to date/ }), page.getByRole('dialog', { name: 'Go to date' }))
  const free = await page.evaluate(() => {
    for (const t of document.querySelectorAll('[data-testid^=tc-track-]')) {
      const r = t.getBoundingClientRect()
      for (let x = r.left + 20; x < Math.min(r.right, innerWidth) - 100; x += 72) {
        const y = r.top + r.height / 2
        if (y < innerHeight - 20 && [0, 72].every((d) => t === document.elementFromPoint(x + d, y))) return { x, y }
      }
    }
  })
  check(`${theme}: found free days on the calendar`, !!free)
  if (free) {
    await page.mouse.move(free.x, free.y); await page.mouse.down()
    await page.mouse.move(free.x + 72, free.y, { steps: 4 }); await page.mouse.up()
    const form = page.getByRole('dialog', { name: 'New booking' })
    await form.waitFor()
    await readable('calendar-new')
    await menu('calendar-new-room', form.getByRole('button', { name: /^Room:/ }))
    await page.getByRole('tab', { name: 'Block room' }).click()
    await readable('calendar-block')
    await page.keyboard.press('Escape')
  }

  // ── A guest's profile: duplicates, the edit form, the do-not-rent reason, merging ──
  await go('guests?q=mona@example.org')
  await page.getByRole('button', { name: /^MA\s*Mona Adel/ }).click()
  const profile = page.getByTestId(/^guest-profile-/)
  await profile.getByRole('list', { name: 'Possible duplicates' }).waitFor()
  await profile.getByRole('button', { name: 'Do not rent' }).click()
  await readable('guest-profile')
  await profile.getByRole('button', { name: 'Cancel' }).click()
  await profile.getByRole('button', { name: 'Edit profile' }).click()
  await readable('guest-edit')
  await profile.getByRole('button', { name: 'Cancel' }).click()
  await profile.getByRole('button', { name: /^Merge Mona A/ }).click()
  await readable('guest-merge')
  await menu('guests-show', page.getByRole('button', { name: /^Show/ }))

  // ── Housekeeping, Staff, Audit ──
  await go('housekeeping')
  const card = page.locator('[data-testid^=hk-room-]').nth(1)
  await card.getByRole('button', { name: '+ Task' }).click()
  await menu('housekeeping-assign', card.getByRole('button', { name: /^Assign to/ }).last())
  await card.getByRole('button', { name: 'Cancel' }).last().click()
  await card.getByRole('button', { name: 'Out of order…' }).click()
  await menu('housekeeping-block', card.getByRole('button', { name: /^Availability/ }))

  await go('staff')
  await menu('staff-role', page.getByRole('button', { name: /^Role for/ }).and(page.locator(':enabled')).last())
  await page.getByRole('button', { name: 'Add Staff' }).click()
  await menu('staff-add', page.getByRole('button', { name: /^Role:/ }))

  await go('reports')
  await menu('reports-first-day', page.getByRole('button', { name: /^First day/ }), page.getByRole('dialog', { name: 'First day' }))
  await page.getByRole('tab', { name: 'Daily report' }).click()
  await page.getByRole('region', { name: 'Arrivals' }).waitFor()
  await readable('reports-daily')

  await go('audit')
  await menu('audit-action', page.getByRole('button', { name: /^Action/ }))
  await menu('audit-from', page.getByRole('button', { name: 'From date' }), page.getByRole('dialog', { name: 'From date' }))
  await ctx.close()
}

try {
  await run()
} catch (e) {
  check('ran to the end', false, e.message)
}
check('no page errors', problems.length === 0, problems.join(' | '))
await browser.close()
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
