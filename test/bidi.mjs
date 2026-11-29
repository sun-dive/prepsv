// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * A headless Firefox driven through WebDriver BiDi, with the same face as cdp.mjs's Chromium (name, ev, until,
 * problems, close): its own profile in the system's temp folder, removed on close, with every request sent to a proxy
 * that does not exist, so the page has no network.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const sleep = ms => new Promise(r => setTimeout(r, ms))
const freePort = () => new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }) })

export async function firefox(name, { preload = null } = {}) {
  const profile = await mkdtemp(join(tmpdir(), `prepsv-${name}-`))
  const noNetwork = { 'network.proxy.type': 1, 'network.proxy.http': '"127.0.0.1"', 'network.proxy.http_port': 9,
    'network.proxy.ssl': '"127.0.0.1"', 'network.proxy.ssl_port': 9 }
  await writeFile(join(profile, 'user.js'), Object.entries(noNetwork).map(([k, v]) => `user_pref("${k}", ${v});\n`).join(''))
  const port = await freePort()
  const proc = spawn(process.env.FIREFOX ?? 'firefox', ['--headless', '--no-remote', '--profile', profile, `--remote-debugging-port=${port}`], { stdio: ['ignore', 'ignore', 'pipe'] })
  let ready = false
  proc.stderr.on('data', d => { if (/WebDriver BiDi listening/.test(String(d))) ready = true })
  for (let i = 0; i < 300 && !ready; i++) await sleep(100)
  if (!ready) { proc.kill(); await rm(profile, { recursive: true, force: true }); throw new Error('Firefox did not start (set FIREFOX to its path)') }
  const ws = new WebSocket(`ws://127.0.0.1:${port}/session`)
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0
  const pending = new Map(), problems = []
  ws.onmessage = m => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) }
    if (d.method === 'log.entryAdded' && ['error', 'warn'].includes(d.params.level)) problems.push(d.params.text)
  }
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id
    pending.set(i, d => d.type === 'error' ? rej(new Error(`${method}: ${d.error} ${d.message}`)) : res(d.result))
    ws.send(JSON.stringify({ id: i, method, params }))
  })
  await send('session.new', { capabilities: {} })
  await send('session.subscribe', { events: ['log.entryAdded'] })
  const context = (await send('browsingContext.getTree', {})).contexts[0].context
  if (preload) await send('script.addPreloadScript', { functionDeclaration: `() => { ${preload} }` })
  const ev = async expr => {
    const r = await send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expr})))()`, target: { context }, awaitPromise: true, userActivation: true })
    if (r.type === 'exception') throw new Error(`${name}: ${r.exceptionDetails.text}`)
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value)
  }
  const until = async (expr, ms = 15000, what = expr) => {
    for (let t = 0; t < ms; t += 100) { if (await ev(expr)) return true; await sleep(100) }
    throw new Error(`${name}: timed out waiting for ${what}`)
  }
  const go = url => send('browsingContext.navigate', { context, url, wait: 'complete' })
  const close = async () => { try { ws.close() } catch { /* closed */ } proc.kill(); await sleep(600); await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
  return { name, send, ev, until, go, problems, close }
}
