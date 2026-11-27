// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/** The core script of prepsv.html, run in Node: the same text the page runs, with no page code. */
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const page = () => readFileSync(join(ROOT, 'prepsv.html'), 'utf8')
export const scriptText = (html, id) => {
  const m = new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`).exec(html)
  if (!m) throw new Error(`prepsv.html has no script "${id}"`)
  return m[1]
}
export const loadCore = (html = page()) => new Function(scriptText(html, 'core') + '\nreturn PrepSV')()
export function tally(name) {
  let pass = 0, fail = 0
  const ok = (c, what) => { c ? pass++ : fail++; if (!c || process.env.VERBOSE) console.log(`  ${c ? '✓' : '✗'} ${what}`) }
  const done = () => { console.log(`${fail ? '⚠' : '✅'}  ${pass} passed · ${fail} failed   [${name}]`); process.exitCode = fail ? 1 : process.exitCode }
  return { ok, done }
}
