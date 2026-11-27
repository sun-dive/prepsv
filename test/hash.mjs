// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * prepsv.html's script policy and published fingerprint (tools/hash.mjs), and the commit hook that refreshes them.
 *
 *   1 · the policy names exactly the page's three scripts and its style, and lets it reach only the two hosts
 *   2 · prepsv.html.sha256 is the file's SHA-256, and the check fails on a copy with one byte changed
 *   3 · in a scratch repository, a commit of an edited page carries a refreshed policy and fingerprint, and a part of
 *       the page left unstaged stays out of the commit
 *
 *   node test/hash.mjs
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ROOT, page, tally } from './load.mjs'

const { ok, done } = tally('hash · the policy, the fingerprint and the commit hook')
const TOOL = join(ROOT, 'tools', 'hash.mjs')
const html = page()
const run = (root, ...args) => { try { execFileSync('node', [TOOL, ...args], { env: { ...process.env, PREPSV_ROOT: root }, stdio: 'pipe', cwd: root }); return true } catch { return false } }

console.log('── 1 · the policy ──')
const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? ''
const hashOf = s => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`
const scripts = [...html.matchAll(/<script id="[a-z]+">([\s\S]*?)<\/script>/g)].map(m => m[1])
ok(scripts.length === 3 && scripts.every(s => csp.includes(hashOf(s))), 'the policy names each of the three scripts by its hash')
ok(csp.includes(hashOf(/<style>([\s\S]*?)<\/style>/.exec(html)[1])), 'the policy names the style block by its hash')
ok(/connect-src https:\/\/api\.whatsonchain\.com https:\/\/bananablocks\.com;/.test(csp) && /default-src 'none'/.test(csp), 'it reaches only WhatsOnChain and BananaBlocks; everything else is refused')
ok((html.match(/<script/g) ?? []).length === 3 && !/\son[a-z]+="/i.test(html), 'no other script: no external scripts, no inline handlers')

console.log('── 2 · the fingerprint ──')
const sum = readFileSync(join(ROOT, 'prepsv.html.sha256'), 'utf8')
ok(sum === createHash('sha256').update(readFileSync(join(ROOT, 'prepsv.html'))).digest('hex') + '  prepsv.html\n', 'prepsv.html.sha256 is the file\'s SHA-256')
ok(run(ROOT, '--check'), 'the check passes on the repository')
{
  const d = mkdtempSync(join(tmpdir(), 'prepsv-hash-'))
  for (const f of ['prepsv.html', 'prepsv.html.sha256']) cpSync(join(ROOT, f), join(d, f))
  ok(run(d, '--check'), 'a faithful copy passes')
  writeFileSync(join(d, 'prepsv.html'), html.replace('Open my wallet', 'Open my wa11et'))
  ok(!run(d, '--check'), 'a copy with one word changed fails')
  rmSync(d, { recursive: true, force: true })
}

console.log('── 3 · the commit hook ──')
{
  const d = mkdtempSync(join(tmpdir(), 'prepsv-hook-'))
  const g = (...a) => execFileSync('git', a, { cwd: d, encoding: 'utf8', stdio: 'pipe' }).trim()
  mkdirSync(join(d, 'tools', 'hooks'), { recursive: true })
  for (const f of ['prepsv.html', 'prepsv.html.sha256', 'tools/hash.mjs', 'tools/hooks/pre-commit']) cpSync(join(ROOT, f), join(d, f))
  g('init', '-q'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'test'); g('config', 'core.hooksPath', 'tools/hooks')
  g('add', 'prepsv.html', 'prepsv.html.sha256', 'tools/hash.mjs', 'tools/hooks/pre-commit'); g('commit', '-q', '-m', 'one')
  const edited = html.replace('Cash for when the network is down.', 'Cash for when the grid is down.').replace("const VERSION = '", "const VERSION = 'test-")
  ok(edited !== html && edited.includes("VERSION = 'test-"), 'the edit changes a script, so its hash in the policy must change')
  writeFileSync(join(d, 'prepsv.html'), edited)
  g('add', 'prepsv.html')
  writeFileSync(join(d, 'prepsv.html'), edited.replace('Make a new wallet', 'Make a wallet, unstaged'))
  g('commit', '-q', '-m', 'two')
  const committed = g('show', 'HEAD:prepsv.html'), committedSum = g('show', 'HEAD:prepsv.html.sha256')
  ok(committed.includes('the grid is down') && !committed.includes('unstaged'), 'the commit carries the staged edit and not the unstaged one')
  const blob = execFileSync('git', ['cat-file', 'blob', 'HEAD:prepsv.html'], { cwd: d })
  ok(committedSum.split(' ')[0] === createHash('sha256').update(blob).digest('hex'), 'byte for byte: the committed fingerprint matches the committed blob')
  const scriptsNow = [...committed.matchAll(/<script id="[a-z]+">([\s\S]*?)<\/script>/g)].map(m => m[1])
  ok(committed.includes("VERSION = 'test-") && scriptsNow.every(s => committed.includes(hashOf(s))), 'the committed policy names the edited script by its new hash')
  ok(readFileSync(join(d, 'prepsv.html'), 'utf8').includes('unstaged'), 'the unstaged edit is still in the working file')
  rmSync(d, { recursive: true, force: true })
}
done()
