// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/** Every test, one after another: node test/run.mjs (VERBOSE=1 lists each check). */
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
let failed = 0
for (const t of ['pin.mjs', 'core.mjs', 'hash.mjs', 'pay-browser.mjs']) {
  const r = spawnSync('node', [join(HERE, t)], { stdio: 'inherit' })
  if (r.status !== 0) failed++
}
console.log(failed ? `\n⚠  ${failed} test file(s) failed` : '\n✅  every test passed')
process.exit(failed ? 1 : 0)
