// Runs every browser check, one after the other, and sums up. Used by .github/workflows/tests.yml.
//
//   Same setup as bookings-stats.mjs, then:  node e2e/run-all.mjs [output dir] [name ...]
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [out = '', ...only] = process.argv.slice(2)
const MINUTES = 5 // for one check
// They share one database, so the order matters: first those that need the sample data as it was made
// (`guests` merges the duplicate that `themes` opens).
const CHECKS = [
  ['themes', 'light'], ['themes', 'dark'], ['arabic'], ['bookings-stats'], ['reports'], ['print'], ['folio'],
  ['guests'], ['maintenance'], ['guest-messages'], ['night-audit'], ['login'], ['password'], ['once'], ['guide'], ['ui'],
].filter(([name]) => !only.length || only.includes(name))

if (out) mkdirSync(out, { recursive: true })
const failed = []
for (const [name, ...args] of CHECKS) {
  const title = [name, ...args].join(' ')
  const start = Date.now()
  const run = spawnSync(process.execPath, [fileURLToPath(new URL(`${name}.mjs`, import.meta.url)), ...args, ...(out ? [out] : [])],
    { encoding: 'utf8', timeout: MINUTES * 60_000, maxBuffer: 1e8 })
  const text = `${run.stdout}${run.stderr}`
  const ok = run.status === 0
  if (!ok) failed.push(title)
  const summary = text.match(/\d+ passed, \d+ failed/)?.[0] ?? (run.error?.code === 'ETIMEDOUT' ? `stopped after ${MINUTES} min` : 'no summary')
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${title}: ${summary} (${Math.round((Date.now() - start) / 1000)} s)`)
  if (!ok) console.log(text.split('\n').filter((line) => line.trim() && !line.startsWith('ok ')).map((line) => `     ${line}`).join('\n'))
}
console.log(failed.length ? `\nFailed: ${failed.join(', ')}` : `\nAll ${CHECKS.length} browser checks passed`)
process.exit(failed.length || !CHECKS.length ? 1 : 0)
