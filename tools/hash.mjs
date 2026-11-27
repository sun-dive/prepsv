// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * prepsv.html's script policy and fingerprint. The policy names each inline script and the style block by its
 * SHA-256, so the page runs only the code it carries and talks only to the two hosts Settle and Make a coin file
 * use. prepsv.html.sha256 is the fingerprint published with the download.
 *
 *   node tools/hash.mjs            write the policy into prepsv.html, then prepsv.html.sha256
 *   node tools/hash.mjs --check    fail if either is out of date
 *   node tools/hash.mjs --staged   the commit hook: the same for the staged prepsv.html, written into the index; the
 *                                  working files follow only where they match what is staged
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = process.env.PREPSV_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..')
const PAGE = join(ROOT, 'prepsv.html'), SUM = join(ROOT, 'prepsv.html.sha256')
const b64 = s => createHash('sha256').update(s, 'utf8').digest('base64')
const HOSTS = 'https://api.whatsonchain.com https://bananablocks.com'

export function policy(page) {
  const scripts = [...page.matchAll(/<script id="[a-z]+">([\s\S]*?)<\/script>/g)].map(m => `'sha256-${b64(m[1])}'`)
  const style = /<style>([\s\S]*?)<\/style>/.exec(page)
  if (scripts.length !== 3 || !style) throw new Error(`expected 3 scripts and a style block, found ${scripts.length}`)
  return `default-src 'none'; script-src ${scripts.join(' ')}; style-src 'sha256-${b64(style[1])}'; img-src data: blob:; ` +
    `media-src blob: mediastream:; connect-src ${HOSTS}; form-action 'none'; base-uri 'none'`
}

const META = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(">)/
export const withPolicy = page => page.replace(META, `$1${policy(page)}$2`)
export const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex') + '  prepsv.html\n'

const git = (args, input) => execFileSync('git', args, { cwd: ROOT, input, encoding: 'utf8' }).trim()
const staged = path => { try { return execFileSync('git', ['show', `:${path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }) } catch { return null } }
function stage(path, text) {
  const blob = git(['hash-object', '-w', '--stdin'], text)
  git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`])
}

if (process.argv.includes('--staged')) {
  const was = staged('prepsv.html')
  if (was === null) process.exit(0)
  const next = withPolicy(was), sum = fingerprint(Buffer.from(next, 'utf8'))
  if (next !== was) stage('prepsv.html', next)
  if (staged('prepsv.html.sha256') !== sum) stage('prepsv.html.sha256', sum)
  if (existsSync(PAGE) && readFileSync(PAGE, 'utf8') === was) { writeFileSync(PAGE, next); writeFileSync(SUM, sum) }
  process.exit(0)
}

const page = readFileSync(PAGE, 'utf8')
if (process.argv.includes('--check')) {
  const good = withPolicy(page) === page && readFileSync(SUM, 'utf8') === fingerprint(Buffer.from(page, 'utf8'))
  if (!good) { console.error('prepsv.html: the policy or prepsv.html.sha256 is out of date (run node tools/hash.mjs)'); process.exit(1) }
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const next = withPolicy(page)
  writeFileSync(PAGE, next)
  writeFileSync(SUM, fingerprint(Buffer.from(next, 'utf8')))
  console.log(fingerprint(Buffer.from(next, 'utf8')).trim())
}
