// Browser check: the staff guide opens from the dashboard, and its words and pictures are still right.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/guide.mjs [output dir]
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173'
const out = process.argv[2]
let failed = 0, passed = 0
const check = (name, ok, extra = '') => {
  ok ? passed++ : failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`)
}
const arabic = JSON.parse(readFileSync(new URL('../src/lib/ar.json', import.meta.url), 'utf8'))
const browser = await chromium.launch({ channel: 'chrome' })

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.setDefaultNavigationTimeout(30000)

  // ── The link in the top bar ──
  await page.goto(`${WEB}/login`)
  await page.fill('input[type=email]', 'manager@e2e.ejust.edu.eg')
  await page.fill('input[type=password]', 'Passw0rd!')
  await page.click('button[type=submit]')
  await page.waitForURL('**/admin/**')
  for (const [lang, name] of [['en', 'Staff guide'], ['ar', arabic['Staff guide']]]) {
    await page.evaluate((l) => localStorage.setItem('language', l), lang)
    await page.reload()
    const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name }).click()])
    await tab.waitForLoadState()
    check(`${lang}: the link opens the guide in this language`, await tab.getByRole('heading', { level: 1 }).textContent() === name, tab.url())
    await tab.close()
  }
  await page.setViewportSize({ width: 360, height: 740 })
  const bar = await page.locator('header').first().evaluate((e) => [e.scrollWidth, e.clientWidth])
  check('the top bar fits a small phone', bar[0] <= bar[1], bar.join(' > '))
  if (out) await page.screenshot({ path: `${out}/guide-link-phone.png` })

  // ── The two pages ──
  const words = {}
  for (const lang of ['en', 'ar']) {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(`${WEB}/guide/${lang}.html`)
    const broken = await page.locator('img').evaluateAll(async (all) => {
      const bad = await Promise.all(all.map((i) => i.decode().then(() => null, () => i.src)))
      return [...bad.filter(Boolean), ...all.filter((i) => !i.alt).map((i) => `no alt: ${i.src}`)]
    })
    check(`${lang}: every picture shows`, await page.locator('img').count() === 7 && !broken.length, broken.join(' '))
    const dead = await page.locator('nav a').evaluateAll((all) => all.map((a) => a.hash).filter((h) => !document.querySelector(h)))
    check(`${lang}: every entry in the contents leads somewhere`, !dead.length, dead.join(' '))
    words[lang] = await page.locator('b').allTextContents()
    if (out) await page.screenshot({ path: `${out}/guide-${lang}.png`, fullPage: true })
    await page.setViewportSize({ width: 360, height: 740 })
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    check(`${lang}: fits a small phone`, width <= 360, `${width} px`)
    if (out) await page.screenshot({ path: `${out}/guide-${lang}-phone.png`, fullPage: true })
  }

  // ── Button and page names are the ones on the screens, and the two languages name the same ones ──
  const unknown = words.en.filter((w) => !(w in arabic))
  check('en: every name in bold is on the screens', words.en.length > 0 && !unknown.length, unknown.join(' | '))
  const other = words.en.flatMap((w, i) => arabic[w] === words.ar[i] ? [] : [`${w} → ${words.ar[i]}`])
  check('ar: the same names, as the Arabic screens write them', words.en.length === words.ar.length && !other.length, other.slice(0, 5).join(' | '))
} finally {
  await browser.close()
}
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
