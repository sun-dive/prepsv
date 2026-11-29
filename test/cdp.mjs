// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * A headless Chromium driven through DevTools, for the browser tests: its own profile in the system's temp folder,
 * every outside host unresolvable, and all of it removed on close. A profile kept on close can be given to the next
 * Chromium, as a phone switched off and on keeps its storage; `tab()` opens another tab of the same browser, in front,
 * and closing it brings the first tab back to the front: a page behind another runs no animation frames.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function connect(name, url) {
  const ws = new WebSocket(url)
  await new Promise(r => { ws.onopen = r })
  let id = 0
  const pending = new Map(), handlers = new Map(), problems = []
  ws.onmessage = m => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) }
    if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
    if (d.method === 'Log.entryAdded' && ['error', 'warning'].includes(d.params.entry.level) && !/favicon/.test(d.params.entry.text)) problems.push(d.params.entry.text)
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') problems.push(d.params.args.map(a => a.value ?? a.description).join(' '))
    for (const h of handlers.get(d.method) ?? []) h(d.params)
  }
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id
    pending.set(i, d => d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result))
    ws.send(JSON.stringify({ id: i, method, params }))
  })
  const on = (method, h) => { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(h) }
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true })
    if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
    return r.result.value
  }
  const until = async (expr, ms = 15000, what = expr) => {
    for (let t = 0; t < ms; t += 100) { if (await ev(expr)) return true; await sleep(100) }
    throw new Error(`${name}: timed out waiting for ${what}`)
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('DOM.enable')
  return { name, ws, send, on, ev, until, problems }
}

export async function chromium(name, { profile: kept = null } = {}) {
  const profile = kept ?? await mkdtemp(join(tmpdir(), `prepsv-${name}-`))
  rmSync(join(profile, 'DevToolsActivePort'), { force: true })
  const proc = spawn(process.env.CHROMIUM ?? 'chromium', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' })
  const exited = new Promise(r => proc.once('exit', r))
  let port = null
  for (let i = 0; i < 150 && port == null; i++) { await sleep(100); const f = join(profile, 'DevToolsActivePort'); if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0] }
  if (port == null) { proc.kill(); await rm(profile, { recursive: true, force: true }); throw new Error('Chromium did not start (set CHROMIUM to its path)') }
  const newTab = async () => (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
  const c = await connect(name, (await newTab()).webSocketDebuggerUrl)
  c.tab = async () => {
    const info = await newTab()
    const t = await connect(`${name} (tab 2)`, info.webSocketDebuggerUrl)
    t.go = async url => { await t.send('Page.navigate', { url }); await t.until("document.readyState === 'complete'", 15000, 'the page') }
    t.close = async () => {
      try { t.ws.close() } catch { /* closed */ }
      await fetch(`http://127.0.0.1:${port}/json/close/${info.id}`)
      await c.send('Page.bringToFront')
    }
    return t
  }
  c.close = async ({ keep = false, hard = false } = {}) => {
    try { c.ws.close() } catch { /* closed */ }
    proc.kill(hard ? 'SIGKILL' : 'SIGTERM')
    await Promise.race([exited, sleep(5000)])
    if (!keep) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
  c.profile = profile
  return c
}
