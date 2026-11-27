// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * The code prepsv.html copies from Phar Lap 2 is Phar Lap 2's: each block is the module's text under the one rule in
 * tools/pharlap2.mjs, and the QR reader is jsqr.min.js byte for byte. A change on either side fails here until
 * `node tools/pharlap2.mjs --write` copies it again.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PHARLAP2, PARTS, toBlock, copied, region, START } from '../tools/pharlap2.mjs'
import { page, scriptText, tally } from './load.mjs'

const { ok, done } = tally('pin · the copied code is Phar Lap 2\'s')
const html = page()
if (!existsSync(PHARLAP2)) { ok(false, `Phar Lap 2 is not at ${PHARLAP2} (set PHARLAP2): not checked`); done(); process.exit() }
for (const p of PARTS) ok(html.includes(toBlock(p, readFileSync(join(PHARLAP2, p), 'utf8'))), `${p} is copied unchanged`)
const [a, b] = region(html)
ok(html.slice(a, b) === copied(), 'the copied blocks sit together at the start of the core, in order')
ok(html.indexOf(START) === html.indexOf('<script id="core">'), 'the core starts as the copy rule expects')
ok(scriptText(html, 'jsqr') === readFileSync(join(PHARLAP2, 'jsqr.min.js'), 'utf8'), 'the QR reader is jsqr.min.js byte for byte')
ok(toBlock('x/a.mjs', "// © 2026 sun-dive — x\nimport { q as r } from './b.mjs'\nexport const s = r\n") ===
  "const $a = (() => {\nconst { q: r } = $b\nconst s = r\nreturn { s }\n})()\n", 'the copy rule: header dropped, import and export rewritten')
let threw = false
try { toBlock('x/a.mjs', 'export default 1\n') } catch { threw = true }
ok(threw, 'the copy rule refuses a form it does not handle')
done()
