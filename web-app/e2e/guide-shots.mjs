// Takes the pictures of the staff guide (public/guide/img) again, e.g. after a screen has changed.
// Not a check. The data is the sample data of e2e_seed.py, with invented names in place of "Guest 001".
//
//   Same setup as bookings-stats.mjs with a fresh database, then:  node e2e/guide-shots.mjs
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const WEB = process.env.WEB ?? 'http://localhost:5173'
const DIR = fileURLToPath(new URL('../public/guide/img/', import.meta.url))
const NAMES = {
  en: ['Omar Khaled', 'Nadia Samir', 'Karim Fathy', 'Laila Hany', 'Tarek Nabil', 'Salma Ashraf', 'Hossam Zaki', 'Dina Magdy', 'Sherif Anwar', 'Heba Gamal', 'Kenji Mori', 'Rania Fouad'],
  ar: ['عمر خالد', 'نادية سمير', 'كريم فتحي', 'ليلى هاني', 'طارق نبيل', 'سلمى أشرف', 'حسام زكي', 'دينا مجدي', 'شريف أنور', 'هبة جمال', 'كينجي موري', 'رانيا فؤاد'],
}
const STAFF = {
  en: { Admin: 'Mariam Adel', Manager: 'Ahmed Lotfy', 'Front Desk': 'Sara Ali', Housekeeping: 'Fatma Said', Maintenance: 'Mahmoud Reda', Viewer: 'Yara Hesham' },
  ar: { Admin: 'مريم عادل', Manager: 'أحمد لطفي', 'Front Desk': 'سارة علي', Housekeeping: 'فاطمة سعيد', Maintenance: 'محمود رضا', Viewer: 'يارا هشام' },
}
const TYPED_AR = { 'AC not cooling': 'التكييف لا يبرد', 'Loose door handle': 'مقبض الباب مخلوع', 'Broken lamp': 'مصباح مكسور' }

const browser = await chromium.launch({ channel: 'chrome' })
mkdirSync(DIR, { recursive: true })

for (const lang of ['en', 'ar']) {
  const signIn = async (role) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 780 }, reducedMotion: 'reduce' })
    await ctx.addInitScript((l) => { localStorage.setItem('language', l); localStorage.setItem('theme', 'light') }, lang)
    await ctx.route(/\/api\/(admin|v1\/auth\/me)/, async (route) => {
      if (route.request().method() !== 'GET' || route.request().url().includes('/events')) return route.continue()
      const answer = await route.fetch()
      let body = (await answer.text())
        .replace(/Guest (\d{3})/g, (_, n) => NAMES[lang][Number(n) % NAMES[lang].length])
        .replace(/(Admin|Manager|Front Desk|Housekeeping|Maintenance|Viewer) Tester/g, (_, r) => STAFF[lang][r])
        .replaceAll('@e2e.ejust', '@ejust')
      if (lang === 'ar') for (const [en, ar] of Object.entries(TYPED_AR)) body = body.replaceAll(en, ar)
      await route.fulfill({ response: answer, body })
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(`${WEB}/login`)
    await page.fill('input[type=email]', `${role}@e2e.ejust.edu.eg`)
    await page.fill('input[type=password]', 'Passw0rd!')
    await page.click('button[type=submit]')
    await page.waitForURL('**/admin/**')
    return page
  }
  const shot = async (page, name, target = page) => {
    await page.waitForTimeout(700)
    await target.screenshot({ path: `${DIR}${name}-${lang}.jpg`, type: 'jpeg', quality: 72 })
    console.log(`${name}-${lang}`)
  }
  const open = async (page, path) => {
    await page.goto(`${WEB}/admin/${path}`)
    await page.locator('h1').first().waitFor()
    await page.waitForTimeout(900)
  }

  const desk = await signIn('front_desk')
  await open(desk, 'front-desk')
  await shot(desk, 'front-desk')
  const row = desk.locator('[data-testid=fd-in-house] [data-testid^=fd-row-]').first()
  const id = (await row.getAttribute('data-testid')).match(/\d+/)[0]
  await open(desk, 'calendar')
  await shot(desk, 'calendar')
  await desk.goto(`${WEB}/admin/bookings?open=${id}`)
  const dialog = desk.getByRole('dialog')
  await dialog.getByTestId('folio-balance').scrollIntoViewIfNeeded()
  await dialog.getByRole('button', { name: lang === 'ar' ? 'تسجيل دفعة' : 'Record payment' }).click()
  await dialog.getByRole('form').scrollIntoViewIfNeeded()
  await shot(desk, 'payment', dialog)
  await open(desk, 'night-audit')
  await shot(desk, 'night-audit')

  const maid = await signIn('housekeeping')
  await open(maid, 'housekeeping')
  await shot(maid, 'housekeeping')

  const fixer = await signIn('maintenance')
  await open(fixer, 'maintenance')
  await shot(fixer, 'maintenance')

  const manager = await signIn('manager')
  await open(manager, 'staff')
  await shot(manager, 'staff')
}
await browser.close()
