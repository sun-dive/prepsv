// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * prepsv.html end to end, opened from its file in two headless Chromiums, one per phone, with every outside host
 * unresolvable. Each phone's camera is a canvas showing the other phone's screen, so a payment travels the real way:
 * drawn as QR codes, read back by jsQR, reassembled from BRC-141 parts, and checked. WhatsOnChain and BananaBlocks are
 * played by this test, on a made-up chain.
 *
 *   the main menu's two parts · make a wallet (a wrong word typed back is refused) · make coins spendable offline: the
 *   payment found from the address, saved once in a block, counted to 6 · open the wallet offline · load them ·
 *   ask, pay (the request scanned, or the address typed in with no camera), receive · pay on offline · settle, parents first, and fetch the proofs · back up · close and reopen, typed,
 *   pasted and from its key (WIF) ·
 *   check a copy of the file · the way back to the main menu · a Firefox phone is paid by the Chromium one and pays it back ·
 *   a phone with no camera · an address with a typo refused · Stop goes back to where the scan began · a wallet checks the network as it opens ·
 *   the passphrase stands out and can be shown · the active wallet is named on every screen ·
 *   a wallet kept on the device: back after its browser is killed, in a second tab (never paying a coin twice), closed
 *   and opened again from the list, kept under its passphrase ·
 *   a browser that refuses the page a camera: the camera app films the moving codes and the request, and PrepSV reads
 *   the films, keeping what a short one held · a backup asked for after each payment, loaded as coins in another
 *   browser, and an older one called out · the same coins paid in two browsers: the smaller balance counted until the
 *   network takes one, then the other said not to have gone through · coins already paid to a payee refused by it, and
 *   the payer cancelling that payment · a fresh phone offers Make a new wallet beside opening one: made, it opens
 *   straight away, is paid by QR, and is kept under its passphrase ·
 *   no script, policy or page errors
 *
 *   node test/pay-browser.mjs        (CHROMIUM=…, FIREFOX=… to choose the browsers)
 */
import { mkdtemp, rm, readdir, readFile, writeFile, stat, copyFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ROOT, loadCore, tally } from './load.mjs'
import { chromium } from './cdp.mjs'
import { firefox } from './bidi.mjs'
import { fakeChain } from './fake-chain.mjs'

const P = loadCore()
const { ok, done } = tally('pay-browser · two phones pay each other from the file, offline')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const FILE = join(ROOT, 'prepsv.html')
const PAGE = 'file://' + FILE
const dsha = b => new Uint8Array(createHash('sha256').update(createHash('sha256').update(b).digest()).digest())

const CAMERA = `(() => {
  const canvas = document.createElement('canvas')
  canvas.width = 480; canvas.height = 480
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 480, 480)
  window.__feed = svg => new Promise(res => {
    const img = new Image()
    img.onload = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 480, 480); ctx.drawImage(img, 20, 20, 440, 440); res(true) }
    img.onerror = () => res(false)
    img.src = 'data:image/svg+xml;base64,' + btoa(svg)
  })
  setInterval(() => { ctx.fillStyle = 'rgba(255,255,255,0.01)'; ctx.fillRect(0, 0, 1, 1) }, 50)
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 480, 480); return canvas.captureStream(30) }
})()`

const REFUSED = `(() => {
  window.__asks = 0
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { __asks++; throw new DOMException('Permission denied', 'NotAllowedError') }
})()`

const RECORDER = `(() => {
  const canvas = document.createElement('canvas')
  canvas.width = 480; canvas.height = 480
  document.body.append(canvas)
  const ctx = canvas.getContext('2d')
  const blank = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 480, 480) }
  blank()
  window.__feed = svg => new Promise(res => {
    const img = new Image()
    img.onload = () => { blank(); ctx.drawImage(img, 20, 20, 440, 440); res(true) }
    img.onerror = () => res(false)
    img.src = 'data:image/svg+xml;base64,' + btoa(svg)
  })
  setInterval(() => { ctx.fillStyle = 'rgba(255,255,255,0.01)'; ctx.fillRect(0, 0, 1, 1) }, 50)
  window.__record = () => {
    const chunks = [], r = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' })
    r.ondataavailable = e => chunks.push(e.data)
    r.start(100)
    window.__stop = () => new Promise(res => {
      r.onstop = async () => { let s = ''; for (const x of new Uint8Array(await new Blob(chunks).arrayBuffer())) s += String.fromCharCode(x); res(btoa(s)) }
      r.stop()
    })
    return true
  }
  return true
})()`

const { chain, pool, opts, mine, woc } = fakeChain(P)
const relayed = []
let nextHeight = 1000, holdBlocks = false
opts.onBeef = id => {
  if (holdBlocks) return
  const waiting = relayed.map(r => P.fromHex(r)).filter(r => !chain.has(P.idOf(r)))
  if (waiting.length && relayed.some(r => P.idOf(P.fromHex(r)) === id)) mine(waiting, ++nextHeight)
}
const taken = new Map()
const arrivals = []
function network(c, p) {
  if (p.request.method !== 'OPTIONS') arrivals.push({ phone: c.name, host: new URL(p.request.url).host, at: performance.now() })
  if (c.offline) return c.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'InternetDisconnected' })
  const u = new URL(p.request.url)
  const reply = (code, body) => c.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: code, body: Buffer.from(body).toString('base64'),
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' },
      { name: 'Access-Control-Allow-Headers', value: 'Content-Type' }, { name: 'Access-Control-Allow-Methods', value: 'GET, POST' }] })
  if (p.request.method === 'OPTIONS') return reply(204, '')
  if (/\/tx\/(raw|broadcast)$/.test(u.pathname)) {
    const b = JSON.parse(p.request.postData)
    const raw = b.txhex ?? b.rawtx
    const id = P.idOf(P.fromHex(raw))
    const coins = P.Tx.parse(P.fromHex(raw)).inputs.map(i => Buffer.from(i.txid).reverse().toString('hex') + ':' + i.vout)
    if (coins.some(k => taken.has(k) && taken.get(k) !== id)) return reply(400, JSON.stringify('txn-mempool-conflict'))
    for (const k of coins) taken.set(k, id)
    if (!relayed.includes(raw)) relayed.push(raw)
    if (!chain.has(id)) pool.set(id, P.fromHex(raw))
    return reply(200, JSON.stringify(id))
  }
  const a = woc(u.pathname, u.searchParams)
  return reply(a.code, a.body)
}

async function phone(name, { camera = true, profile = null } = {}) {
  const c = await chromium(name, { profile })
  c.downloads = await mkdtemp(join(tmpdir(), `prepsv-dl-${name}-`))
  await c.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: c.downloads })
  if (camera === true) await c.send('Page.addScriptToEvaluateOnNewDocument', { source: CAMERA })
  if (camera === 'refused') await c.send('Page.addScriptToEvaluateOnNewDocument', { source: REFUSED })
  await c.send('Page.setInterceptFileChooserDialog', { enabled: true })
  let next = null
  c.pick = f => { next = f }
  c.on('Page.fileChooserOpened', p => c.send('DOM.setFileInputFiles', { files: [next], backendNodeId: p.backendNodeId }))
  await c.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })
  c.on('Fetch.requestPaused', p => network(c, p))
  await c.send('Page.navigate', { url: PAGE })
  await c.until("(document.getElementById('version')?.textContent ?? '') !== '' && ['home', 'wallet', 'open'].some(id => !document.getElementById(id).hidden)", 15000, 'the first screen')
  return c
}

const q = id => JSON.stringify(id)
const click = (c, id) => c.ev(`document.getElementById(${q(id)}).click(), true`)
const text = (c, id) => c.ev(`document.getElementById(${q(id)}).textContent`)
const value = (c, id) => c.ev(`document.getElementById(${q(id)}).value`)
const shown = (c, id) => c.ev(`!document.getElementById(${q(id)}).hidden`)
const drawn = (c, id) => c.ev(`document.getElementById(${q(id)}).getClientRects().length > 0`)
const net = (c, re) => c.until(`${re}.test(document.getElementById('w-net').textContent)`, 15000, `${re} on ${c.name}`)
const put = (c, id, v) => c.ev(`(e => { e.value = ${q(v)}; e.dispatchEvent(new Event('input')); return true })(document.getElementById(${q(id)}))`)
const waitShown = (c, id, ms) => c.until(`!document.getElementById(${q(id)}).hidden`, ms, `${id} on ${c.name}`)
const message = c => text(c, 'msg')
const paste = (c, id, s) => c.ev(`(e => { const d = new DataTransfer(); d.setData('text/plain', ${q(s)}); e.focus(); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); return true })(document.getElementById(${q(id)}))`)
const boxes = (c, box) => c.ev(`[...document.querySelectorAll('#${box} input')].map(i => i.value).join(' ')`)

async function makeWallet(c) {
  await click(c, 'go-setup'); await click(c, 'go-make'); await click(c, 'make-words')
  const words = await c.ev("[...document.querySelectorAll('#made-words .word b')].map(b => b.textContent)")
  await click(c, 'made-written')
  for (let i = 0; i < 12; i++) await put(c, `cw${i + 1}`, i === 4 ? (words[4] === 'zoo' ? 'abandon' : 'zoo') : words[i])
  await click(c, 'check-go')
  ok(/Word 5 does not match/.test(await message(c)) && await shown(c, 'make-3') && !(await shown(c, 'make-4')), `${c.name}: a wrong word typed back makes no wallet`)
  await put(c, 'cw5', words[4]); await click(c, 'check-go')
  await waitShown(c, 'make-4')
  await click(c, 'pass-go')
  await waitShown(c, 'made')
  const address = await text(c, 'made-address')
  const left = await c.ev(`[...document.querySelectorAll('#check-words input')].map(i => i.value).join('') + document.getElementById('made-words').textContent`)
  ok(P.readRequest(address) && left === '', `${c.name}: the wallet is made, and its words are gone from the page`)
  const said = await message(c)
  await click(c, 'made-done')
  return { words, address, said }
}

async function openWallet(c, words) {
  await click(c, 'go-open')
  for (let i = 0; i < 12; i++) await put(c, `ow${i + 1}`, words[i])
  await click(c, 'open-go')
  await waitShown(c, 'wallet')
}

const balance = async c => Number((await text(c, 'w-balance')).split(' ')[0].replace(/,/g, ''))

let copies = 0
async function savedFile(c, since, prefix) {
  for (let t = 0; t < 10000; t += 100) {
    for (const n of await readdir(c.downloads)) {
      if (!n.startsWith(prefix) || n.endsWith('.crdownload') || (await stat(join(c.downloads, n))).mtimeMs < since) continue
      const copy = join(c.downloads, `copy-${++copies}-${n}`)
      await copyFile(join(c.downloads, n), copy)
      return copy
    }
    await sleep(100)
  }
  throw new Error(`${c.name}: no ${prefix}… file saved`)
}

async function newest(c, prefix, ms = 10000) {
  for (let t = 0; t < ms; t += 100) {
    const f = (await readdir(c.downloads)).filter(n => n.startsWith(prefix) && !n.endsWith('.crdownload'))
    if (f.length) return join(c.downloads, f.sort().pop())
    await sleep(100)
  }
  throw new Error(`${c.name}: no ${prefix}… download`)
}

async function scanInto(c, screen) {
  await c.until("document.getElementById('scan-video').readyState >= 2", 10000, `${c.name}'s camera`)
  for (let t = 0; t < 40000; t += 120) {
    if (!(await shown(c, 'scan'))) return true
    const svg = await screen()
    if (svg) await c.ev(`__feed(${q(svg)})`)
    await sleep(120)
  }
  throw new Error(`${c.name}: the scan did not finish (read ${await c.ev("document.getElementById('scan-progress').value")}, said: ${await text(c, 'msg')})`)
}

async function pay(payer, payee, amount, { typed = false } = {}) {
  await click(payee, 'w-ask'); await put(payee, 'ask-amount', String(amount)); await click(payee, 'ask-go')
  await waitShown(payee, 'ask-2')
  const to = await text(payee, 'active-address')
  if (typed) await payer.ev("(g => { window.__cameras = 0; navigator.mediaDevices.getUserMedia = (...a) => (__cameras++, g.apply(navigator.mediaDevices, a)); return true })(navigator.mediaDevices.getUserMedia)")
  await click(payer, 'w-pay'); await waitShown(payer, 'pay')
  if (typed) {
    await put(payer, 'pay-address', to); await put(payer, 'pay-amount', String(amount))
  } else {
    const request = await payee.ev("document.getElementById('ask-qr').innerHTML")
    await click(payer, 'pay-scan')
    await scanInto(payer, async () => request)
    await waitShown(payer, 'pay')
    ok(await value(payer, 'pay-address') === to && await value(payer, 'pay-amount') === String(amount),
      `${payer.name} reads ${payee.name}'s request from the camera into both boxes: its address and ${amount} sats`)
  }
  await click(payer, 'pay-go')
  await waitShown(payer, 'frames')
  if (typed) ok(await payer.ev('__cameras') === 0, `${payer.name} pays ${payee.name}'s address typed in, without opening its camera`)
  const caption = await text(payer, 'frames-caption')
  ok(caption.startsWith(`Paid ${amount.toLocaleString('en-US')} sats`) && caption.endsWith('until their screen says ✓ Received.'), `${payer.name}'s screen says: ${caption}`)
  const parts = await text(payer, 'frames-count')
  await click(payee, 'ask-scan')
  await scanInto(payee, () => payer.ev("document.getElementById('frames-qr').innerHTML"))
  await waitShown(payee, 'result')
  const said = await text(payee, 'result-text')
  ok(said === `✓ Received: ${amount.toLocaleString('en-US')} sats (${(amount / 1e8).toFixed(8).replace(/0+$/, '')} BSV).` && await drawn(payee, 'result-save'),
    `${payee.name} reads the payment from ${parts.toLowerCase()}, says: ${said}, and asks for a backup`)
  await click(payee, 'to-wallet'); await click(payer, 'frames-done')
}

const phones = []
try {
  const A = await phone('A'), B = await phone('B')
  phones.push(A, B)
  console.log('1 · make two wallets')
  const a = await makeWallet(A), b = await makeWallet(B)
  ok(a.address !== b.address, 'two wallets, two addresses')

  console.log('2 · fund A, and save its coins to a file as cold storage')
  ok(await A.ev("[...document.querySelectorAll('#home > .part > button')].map(b => b.textContent).join(' | ')") === 'OPEN EMERGENCY WALLET | Set up PrepSV cold storage wallet',
    'the main menu has two separate parts: the emergency wallet and the cold storage setup')
  await click(A, 'go-setup')
  ok(await A.ev("[...document.querySelectorAll('#setup .step b')].map(b => b.firstChild.textContent.trim()).join(' | ')") === 'Make the wallet | Fund it | Make coins spendable offline',
    'the setup lists its three steps in order')
  const funding = new P.Tx(1, [{ txid: dsha(Buffer.from('outside')), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }],
    [{ value: 100000, script: P.scriptForAddress(a.address) }], 0).serialize()
  pool.set(P.idOf(funding), funding)
  await click(A, 'go-coinfile')
  ok(await A.ev("document.getElementById('cf-address').value") === a.address, 'the wallet just made is the active one: Make coins spendable offline is filled in with its address')
  await click(A, 'cf-go')
  await A.until("/not in a block yet/.test(document.getElementById('cf-list').textContent)", 15000, 'the payment, not yet in a block')
  ok(/as soon as it is in a block/.test(await text(A, 'cf-note')) && !(await readdir(A.downloads)).some(n => n.startsWith('prepsv-coins-')),
    'a payment not yet in a block is shown, with nothing saved yet')
  mine([funding], nextHeight)
  await A.ev('checkWatch(), true')
  await A.until("/^Saved:/.test(document.getElementById('cf-note').textContent)", 15000, 'the coins file')
  const coinFile = await newest(A, 'prepsv-coins-')
  ok(JSON.parse(await readFile(coinFile, 'utf8')).headers.length === 1 && /Received 100,000 sats.*1 of 6 confirmations/.test(await text(A, 'cf-list')),
    'as soon as it is in a block, the coins file is saved by itself, with its proof and block header')
  await click(A, 'to-root')
  ok(await drawn(A, 'watching') && /saved, 1 of 6 confirmations/.test(await text(A, 'watching')), 'on another screen, a line at the top says how the check is going')
  opts.tip = nextHeight + 5
  await A.ev("(set => { window.delays = []; window.setTimeout = (f, ms) => { delays.push(ms); return set(f, ms) }; return true })(window.setTimeout)")
  await A.ev('checkWatch(), true')
  await A.until("/✓ saved, 6 confirmations/.test(document.getElementById('watching').textContent)", 15000, 'six confirmations')
  ok((await readdir(A.downloads)).filter(n => n.startsWith('prepsv-coins-')).length === 1 && await A.ev('delays.at(-1)') === 180000,
    'at 6 confirmations the file has been saved only once, and the next check is set for 3 minutes, in case the coins are spent')

  console.log('3 · open the wallets with no connection; add the coins file')
  A.offline = true
  await openWallet(A, a.words); await openWallet(B, b.words)
  await net(A, /^Offline/)
  A.pick(coinFile); await click(A, 'w-add-coins')
  await A.until("/Added/.test(document.getElementById('msg').textContent)", 10000, 'the coins')
  ok(await balance(A) === 100000 && await balance(B) === 0, 'A holds 100,000 sats from the drive, with no connection; B holds none')
  A.offline = false

  console.log("4 · A pays B 30,000, then B pays A 5,000 from that unsettled coin, A's address typed in")
  await pay(A, B, 30000)
  ok(await drawn(A, 'w-unsaved') && await drawn(B, 'w-unsaved'), 'after a payment, both wallets say they are not backed up since, with a button to save one')
  const fee1 = 100000 - 30000 - await balance(A)
  ok(await balance(B) === 30000 && fee1 > 0 && fee1 < 40, `balances: B 30,000; A paid a ${fee1}-sat fee`)
  await pay(B, A, 5000, { typed: true })
  const fee2 = 30000 - 5000 - await balance(B)
  ok(await balance(A) === 100000 - 30000 - fee1 + 5000, 'A checked the whole history and holds its change plus 5,000')

  console.log('5 · settle on A')
  await click(A, 'w-settle')
  await A.until("/Done\\./.test(document.getElementById('settle-log').textContent)", 20000, 'settling')
  const log = await text(A, 'settle-log')
  ok((log.match(/accepted by/g) ?? []).length === 2 && /is in block 1,001/.test(log), 'both payments sent and found in a block')
  const order = relayed.map(r => P.Tx.parse(P.fromHex(r)))
  ok(order.length === 2 && P.idOf(order[1].inputs[0].txid.slice().reverse().reverse()) !== null && order[1].inputs.some(i => Buffer.from(i.txid).reverse().toString('hex') === P.idOf(P.fromHex(relayed[0]))), 'the parent was sent before the payment that spends it')
  await click(A, 'to-wallet')
  ok(/Everything is sent/.test(await text(A, 'w-unsettled')), 'A has nothing left to send')
  await A.ev('checkWatch(), true')
  await A.until("/were spent/.test(document.getElementById('watching').textContent)", 15000, 'the spent coins')
  const files = (await readdir(A.downloads)).filter(n => n.startsWith('prepsv-coins-')).map(n => join(A.downloads, n))
  const inFiles = await Promise.all(files.map(async f => { const w = new P.Wallet(P.fromWords(a.words.join(' ')).signer); w.addCoins(P.readCoinFile(await readFile(f))); return w.balance() }))
  ok(await drawn(A, 'watching') && await A.ev("document.getElementById('watching').classList.contains('bad')") && await balance(A) < 100000 && inFiles.includes(await balance(A)),
    `once A's coins are spent, the setup check saves a new file holding what A's wallet holds (${inFiles.join(' and ')} sats) and says so in red`)

  console.log('6 · back up, close and reopen')
  await click(A, 'w-backup')
  const backupFile = await newest(A, 'prepsv-backup-')
  const backup = JSON.parse(await readFile(backupFile, 'utf8'))
  ok(new RegExp(`^prepsv-backup-${a.address.slice(0, 8)}-\\d{4}-\\d\\d-\\d\\d-\\d{4}\\.json$`).test(backupFile.split('/').pop()) && !(await drawn(A, 'w-unsaved')),
    `the backup is named for its wallet and the minute it was saved (${backupFile.split('/').pop()}), and the wallet no longer asks for one`)
  ok(backup.prepsv === 'backup' && backup.data && !JSON.stringify(backup).includes(a.address), 'the backup is sealed: not even the address shows')
  const kept = await balance(A)
  await click(A, 'w-close'); await openWallet(A, a.words)
  ok(await balance(A) === kept, 'closed and reopened, A has the same balance')
  await click(A, 'w-close'); await click(A, 'go-open')
  const offered = () => A.ev("[...document.getElementById('wordlist').options].map(o => o.value).join(' ')")
  for (const typed of ['d', 'da', 'Dawn']) {
    await put(A, 'ow1', typed)
    const want = P.words().filter(w => w.startsWith(typed.toLowerCase())).join(' ')
    ok(want !== '' && await offered() === want, `typing "${typed}" offers only the words starting with it (${want.split(' ').length})`)
  }
  await put(A, 'ow1', '')
  ok(await offered() === '', 'an empty box offers no words')
  await paste(A, 'ow1', [...a.words, 'abandon'].join(' '))
  ok(/That is 13 words/.test(await message(A)) && (await boxes(A, 'open-words')).trim() === '', 'thirteen words pasted are refused, and no box is filled')
  await paste(A, 'ow4', a.words.map((w, i) => `${i + 1}. ${w}`).join('\n'))
  ok(await boxes(A, 'open-words') === a.words.join(' '), 'twelve numbered words pasted into any box fill all twelve, in order')
  await click(A, 'open-go'); await waitShown(A, 'wallet')
  ok(await balance(A) === kept, 'opened from the pasted words, A has the same balance')
  await click(A, 'w-save-key')
  const keyFile = await newest(A, 'prepsv-key-')
  const keyText = await readFile(keyFile, 'utf8')
  ok(/Key saved/.test(await message(A)) && keyText.includes(a.address), 'Save my key writes a key file naming its address')
  await click(A, 'w-close'); await click(A, 'go-open'); A.pick(keyFile); await click(A, 'open-key-file')
  await waitShown(A, 'wallet')
  ok(await balance(A) === kept, 'opened from its key file, A has the same balance')
  await click(A, 'w-close'); await click(A, 'go-open'); await put(A, 'open-wif', keyText.trim().split('\n').pop()); await put(A, 'ow1', a.words[0])
  await click(A, 'open-go')
  ok(/not both/.test(await message(A)) && await shown(A, 'open'), 'the words and a key together are refused')
  await put(A, 'ow1', ''); await click(A, 'open-go'); await waitShown(A, 'wallet')
  ok(await balance(A) === kept, 'opened from its pasted key, A has the same balance')

  console.log('7 · check a copy')
  await click(A, 'w-close'); await click(A, 'go-check')
  A.pick(FILE); await click(A, 'check-pick')
  await A.until("document.getElementById('check-hash').textContent !== ''", 10000, 'the hash')
  const published = readFileSync(join(ROOT, 'prepsv.html.sha256'), 'utf8').split(' ')[0]
  await put(A, 'check-want', published)
  ok((await text(A, 'check-result')).startsWith('✓ The same'), 'the file checks against prepsv.html.sha256')
  await put(A, 'check-want', published.replace(/^./, c => (c === '0' ? '1' : '0')))
  ok((await text(A, 'check-result')).startsWith('✗ Not the same'), 'a different fingerprint is called out')

  console.log('8 · the way back to the main menu')
  ok(await drawn(A, 'to-menu') && await A.ev("document.getElementById('to-menu').parentElement.tagName === 'HEADER'"),
    'a screen other than the main menu shows Main Menu, in the header beside PrepSV')
  await click(A, 'to-root')
  ok(await shown(A, 'home') && !(await drawn(A, 'to-menu')), 'with no wallet open, the header goes home, where Main Menu is not drawn')
  const sweep = await A.ev(`[...document.querySelectorAll('main > section')].map(s => { show(s.id); const b = document.getElementById('to-menu'); return { id: s.id, flag: !b.hidden, drawn: b.getClientRects().length > 0 } })`)
  await A.ev("show('home'), true")
  const off = sweep.filter(s => s.flag !== s.drawn).map(s => s.id)
  ok(off.length === 0, `on every screen (${sweep.length}), Main Menu is drawn exactly when it is meant to be${off.length ? `: not on ${off.join(', ')}` : ''}`)
  await click(A, 'go-make'); await click(A, 'make-words')
  const shownWords = await A.ev("[...document.querySelectorAll('#made-words .word b')].map(b => b.textContent).join(' ')")
  await click(A, 'made-written'); await paste(A, 'cw1', shownWords)
  ok(await shown(A, 'make-3') && (await boxes(A, 'check-words')).trim() === '', 'a paste does not spread across the type-back boxes when making a wallet')
  await click(A, 'to-menu')
  ok(await shown(A, 'home') && await text(A, 'made-words') === '', 'leaving a wallet half made goes home, and its words are wiped from the page')
  await click(B, 'w-ask')
  await click(B, 'to-menu')
  ok(await shown(B, 'home') && await B.ev('open !== null') && await drawn(B, 'to-wallet'), 'with a wallet open, Main Menu goes to the main menu and the wallet stays open, with Wallet Menu')
  ok(await B.ev("['to-wallet', 'to-menu'].every(id => document.getElementById(id).parentElement.tagName === 'HEADER') && document.querySelectorAll('#active button').length === 0"),
    'Wallet Menu and Main Menu sit side by side in the header, and the bar under it only names the wallet')
  await click(B, 'to-wallet')
  ok(await shown(B, 'wallet') && await drawn(B, 'to-menu') && !(await drawn(B, 'to-wallet')), 'Wallet Menu goes back to it; the wallet shows Main Menu')
  await click(B, 'w-history')
  await B.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true })
  ok(await B.ev("(r => r.every(x => x.height > 0) && new Set(r.map(x => Math.round(x.top / 10))).size === 1)(['to-root', 'to-wallet', 'to-menu'].map(id => document.getElementById(id).getBoundingClientRect()))"),
    'on a phone 360 px wide, PrepSV, Wallet Menu and Main Menu fit on one line')
  await B.send('Emulation.clearDeviceMetricsOverride')
  await click(B, 'to-wallet')
  const exits = await B.ev(`[...document.querySelectorAll('main > section')].map(sec => sec.id + ':' + [...sec.querySelectorAll('button')].map(b => b.textContent).join('|'))`)
  ok(!exits.some(e => /(^|[:|])Back/.test(e)), `no screen keeps a Back button beside Main Menu (${exits.filter(e => /Back/.test(e)).join('; ')})`)

  console.log('9 · a Firefox phone: paid by A, then pays A back')
  const Fx = await firefox('F', { preload: CAMERA })
  phones.push(Fx)
  Fx.downloads = await mkdtemp(join(tmpdir(), 'prepsv-dl-F-'))
  await Fx.go(PAGE)
  await Fx.until("(document.getElementById('version')?.textContent ?? '') !== '' && !document.getElementById('home').hidden", 15000, 'the home screen in Firefox')
  ok(!(await drawn(Fx, 'to-menu')), 'Firefox does not draw Main Menu on the main menu')
  const f = await makeWallet(Fx)
  await openWallet(Fx, f.words)
  ok(await Fx.until("/^Offline/.test(document.getElementById('w-net').textContent)", 15000).catch(() => false), 'Firefox has no network: its wallet says it is offline')
  await click(A, 'w-close'); await openWallet(A, a.words)
  await pay(A, Fx, 20000)
  ok(await balance(Fx) === 20000, 'Firefox holds the 20,000 sats Chromium paid it')
  await pay(Fx, A, 3000)
  ok(await balance(Fx) < 17000 && await balance(Fx) > 16900, 'Firefox paid 3,000 back from its unsettled coin, with change')

  console.log('10 · a phone with no camera; Stop goes back to where the scan began')
  const C = await phone('C', { camera: false })
  phones.push(C)
  const said = (c, re) => c.until(`${re}.test(document.getElementById('msg').textContent)`, 10000, `${re} on ${c.name}`)
  await click(C, 'go-setup'); await click(C, 'go-coinfile'); await put(C, 'cf-address', 'typed'); await click(C, 'cf-scan')
  await said(C, /no camera/)
  ok(await shown(C, 'coinfile') && await C.ev("document.getElementById('cf-address').value") === 'typed' &&
    /type or paste the address instead/.test(await message(C)), 'no camera: Scan the address says so, and the screen and what was typed stay')
  const nc = await makeWallet(C)
  await openWallet(C, nc.words)
  await net(C, /Nothing has ever been paid/)
  ok((await text(C, 'w-net')).includes(nc.address) && /passphrase/.test(await text(C, 'w-net')) && await C.ev("document.getElementById('w-net').classList.contains('bad')"),
    'a wallet nothing has ever been paid to says so, names its address and points to the passphrase')
  await click(C, 'w-pay'); await waitShown(C, 'pay')
  await put(C, 'pay-address', 'typed'); await click(C, 'pay-scan')
  await said(C, /no camera/)
  ok(await shown(C, 'pay') && await value(C, 'pay-address') === 'typed' && /type or paste their address instead/.test(await message(C)),
    'no camera: Pay opens with a box for their address; Scan their request says so, and what was typed stays')
  await put(C, 'pay-address', ''); await click(C, 'pay-go')
  ok(await shown(C, 'pay') && /Type or paste their address/.test(await message(C)), 'Pay with no address asks for one')
  const typo = a.address.slice(0, 10) + (a.address[10] === 'z' ? 'y' : 'z') + a.address.slice(11)
  await put(C, 'pay-address', typo); await put(C, 'pay-amount', '1000'); await click(C, 'pay-go')
  ok(P.readRequest(typo) === null && await shown(C, 'pay') && /not a valid address/.test(await message(C)),
    'an address with one character wrong is refused before anything is signed')
  await put(C, 'pay-address', a.address); await put(C, 'pay-amount', '1.5'); await click(C, 'pay-go')
  ok(await shown(C, 'pay') && /whole number/.test(await message(C)), 'an amount that is not a whole number of sats is refused')
  await put(C, 'pay-amount', ''); await put(C, 'pay-address', P.requestText(a.address, 1234))
  ok(await value(C, 'pay-address') === a.address && await value(C, 'pay-amount') === '1234',
    'a payment link pasted into the address box fills in both the address and the amount')
  await click(C, 'pay-cancel')
  await click(C, 'w-ask'); await put(C, 'ask-amount', '1000'); await click(C, 'ask-go'); await click(C, 'ask-scan')
  await said(C, /no camera/)
  ok(await shown(C, 'ask-2') && /cannot read their payment/.test(await message(C)), 'no camera: Scan their payment says so, and the request stays on screen')
  await click(A, 'to-wallet'); await click(A, 'w-pay'); await put(A, 'pay-amount', '777'); await click(A, 'pay-scan')
  await waitShown(A, 'scan'); await click(A, 'scan-stop')
  ok(await shown(A, 'pay') && await value(A, 'pay-amount') === '777', 'Stop on Scan their request goes back to Pay, with what was typed')
  await click(A, 'pay-cancel')
  await click(A, 'w-close'); await click(A, 'go-setup'); await click(A, 'go-coinfile'); await put(A, 'cf-address', 'kept'); await click(A, 'cf-scan')
  await waitShown(A, 'scan'); await click(A, 'scan-stop')
  ok(await shown(A, 'coinfile') && await A.ev("document.getElementById('cf-address').value") === 'kept', 'Stop on Scan the address goes back to that screen, with what was typed')


  console.log('11 · a wallet checks the network as it opens')
  const outsider = P.scriptForAddress(P.fromWords(P.newWords()).signer.address())
  const coin = new P.Tx(1, [{ txid: dsha(Buffer.from('outside 2')), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }],
    [{ value: 50000, script: outsider }], 0).serialize()
  mine([coin], ++nextHeight)
  const gift = new P.Tx(1, [{ txid: dsha(coin), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }],
    [{ value: 7000, script: P.scriptForAddress(b.address) }, { value: 42000, script: outsider }], 0).serialize()
  const giftId = P.idOf(gift)
  pool.set(giftId, gift)
  const held = await balance(B)
  await click(B, 'w-close')
  ok(await B.ev('rechecking === null'), 'a closed wallet stops checking the network')
  await openWallet(B, b.words)
  ok(await B.ev('rechecking !== null'), 'an open wallet rechecks the network every 3 minutes')
  await net(B, /^Checked the network/)
  ok(await balance(B) === held + 7000 && /received 7,000 sats/.test(await text(B, 'w-net')), 'a payment not yet in a block counts as soon as the wallet opens online')
  await click(B, 'w-history')
  ok(/Received 7,000 sats/.test(await text(B, 'history-list')), 'History lists the payment found on the network')
  await click(B, 'to-wallet')
  mine([gift], ++nextHeight)
  await B.ev("dispatchEvent(new Event('online')), true")
  await net(B, /up to date/)
  ok(await B.ev(`!!open.wallet.store.txs.get('${giftId}').bump`) && await balance(B) === held + 7000, 'once it is in a block, the next check adds its proof and counts it once')
  B.offline = true
  await B.ev("dispatchEvent(new Event('online')), true")
  await net(B, /^Offline/)
  ok(await balance(B) === held + 7000, 'with no connection the wallet says so and keeps what it holds')
  B.offline = false

  const lanes = Map.groupBy(arrivals, r => `${r.phone} ${r.host}`)
  const closest = Math.min(...[...lanes.values()].flatMap(rs => rs.slice(1).map((r, i) => r.at - rs[i].at)))
  ok(arrivals.length >= 20 && closest >= 290, `each phone's requests to an explorer arrive one at a time, ${Math.round(closest)} ms apart or more (${arrivals.length} requests)`)
  console.log('12 · the passphrase stands out, and can be shown')
  await click(C, 'w-close'); await click(C, 'go-open')
  ok(await C.ev("!!document.getElementById('open-pass').closest('.card.pass') && getComputedStyle(document.getElementById('open-pass').closest('.card')).borderTopWidth === '2px'"),
    'on Open, the passphrase has its own highlighted box under the words')
  ok(await C.ev("(c => !!c && c.contains(document.getElementById('pass-2')) && /strongly advised/.test(c.textContent))(document.getElementById('pass-1').closest('.card.pass'))"),
    'making a wallet, the passphrase is strongly advised, in a highlighted box')
  const kind = (c, id) => c.ev(`document.getElementById(${q(id)}).type`)
  const reveal = (c, id) => c.ev(`document.querySelector('[data-reveal=${q(id)}]').click(), document.querySelector('[data-reveal=${q(id)}]').textContent`)
  for (const id of ['open-pass', 'pass-1', 'pass-2']) {
    await put(C, id, 'my Pass phrase')
    const hidden = await kind(C, id), label = await reveal(C, id), shown = await kind(C, id), back = await reveal(C, id)
    ok(hidden === 'password' && shown === 'text' && label === 'Hide' && back === 'Show' && await kind(C, id) === 'password' &&
      await C.ev(`document.getElementById(${q(id)}).value`) === 'my Pass phrase', `${id}: Show reveals what was typed, Hide covers it again`)
    ok(await C.ev(`(i => i.autocapitalize === 'none' && i.getAttribute('autocorrect') === 'off' && i.spellcheck === false)(document.getElementById(${q(id)}))`),
      `${id}: a shown passphrase is never capitalised or corrected by the phone`)
  }
  await reveal(C, 'open-pass'); await click(C, 'to-root'); await click(C, 'go-open')
  ok(await kind(C, 'open-pass') === 'password', 'a passphrase left shown is covered again when the screen changes')

  console.log('13 · the active wallet stays across screens')
  const bar = c => c.ev("document.getElementById('active-kind').textContent + ' ' + document.getElementById('active-address').textContent")
  ok(!(await drawn(C, 'active')), 'with no wallet open or made, no wallet is named')
  await openWallet(C, nc.words)
  ok(await drawn(C, 'active') && await bar(C) === `Wallet ${nc.address}` && !(await C.ev("!!document.getElementById('w-address')")),
    'an open wallet is named by its address above the screen, and the wallet screen no longer repeats it at the bottom')
  const every = await C.ev(`[...document.querySelectorAll('main > section')].map(s => { show(s.id); const a = document.getElementById('active'), b = document.getElementById('to-wallet')
    return { id: s.id, named: a.getClientRects().length > 0 && document.getElementById('active-address').textContent === ${q(nc.address)}, back: b.getClientRects().length > 0 } })`)
  await C.ev("showWallet(), true")
  const unnamed = every.filter(s => !s.named).map(s => s.id)
  const back = every.filter(s => s.back).map(s => s.id).join(' ')
  ok(unnamed.length === 0, `every screen (${every.length}) names the open wallet's address${unnamed.length ? `: not ${unnamed.join(', ')}` : ''}`)
  ok(back === 'home setup make open address ask cancel result history settle coinfile check', `Wallet Menu is drawn on every screen but the wallet and a payment or scan under way (${back})`)
  await click(C, 'to-menu'); await click(C, 'go-open')
  ok(await shown(C, 'wallet') && await bar(C) === `Wallet ${nc.address}`, 'OPEN EMERGENCY WALLET, with a wallet open, goes back to that wallet')
  await click(C, 'to-menu'); await click(C, 'go-setup'); await click(C, 'go-coinfile')
  ok(await C.ev("document.getElementById('cf-address').value") === nc.address, 'Make coins spendable offline is filled in with the open wallet\'s address')
  await click(C, 'to-menu'); await click(C, 'go-setup'); await click(C, 'go-make')
  ok(await drawn(C, 'make-open') && /closes the wallet that is open/.test(await text(C, 'make-open')), 'Make a new wallet, with a wallet open, warns that it will be closed and to back it up first')
  await click(C, 'make-backup')
  await C.until("/^Backup saved/.test(document.getElementById('msg').textContent)", 10000, 'the backup')
  ok(JSON.parse(await readFile(await newest(C, 'prepsv-backup-'), 'utf8')).prepsv === 'backup', 'the warning saves a backup of the open wallet')
  await click(C, 'to-menu')
  const fresh = await makeWallet(C)
  ok(await C.ev('open === null && rechecking === null') && /The wallet that was open is closed/.test(fresh.said) && await bar(C) === `New wallet ${fresh.address}`,
    'making a wallet makes it the active one: the open wallet is closed, and the new one is named')
  await click(C, 'go-setup'); await click(C, 'go-make')
  ok(!(await drawn(C, 'make-open')), 'with no wallet open, there is no warning')
  await click(C, 'go-setup'); await click(C, 'go-coinfile')
  ok(await shown(C, 'home') === false && await C.ev("document.getElementById('cf-address').value") === fresh.address && await bar(C) === `New wallet ${fresh.address}`,
    'after Done, the new wallet stays named, and Make coins spendable offline is filled in with its address')
  const other = await makeWallet(A)
  await click(A, 'go-setup'); await click(A, 'go-coinfile')
  ok(await A.ev("document.getElementById('cf-address').value") === other.address && !(await drawn(A, 'cf-result')),
    "a second wallet made: its address is filled in, and the first wallet's payments are not shown under it")
  await put(A, 'cf-address', a.address)
  ok(await drawn(A, 'cf-result') && /Received 100,000 sats/.test(await text(A, 'cf-list')), "typing the first wallet's address shows its payments again")

  console.log('14 · a wallet kept on the device')
  const keptList = c => c.ev("[...document.querySelectorAll('#kept-list button')].map(b => b.textContent)")
  const stored = (c, address) => c.ev(`PrepSV.loadSecret('kept:${address}').then(s => s?.wif ?? null)`)
  const closeIt = async c => { await click(c, 'w-close'); await c.until("open === null && !document.getElementById('home').hidden", 10000, 'the wallet closed') }
  const reload = async c => { await c.send('Page.reload'); await c.until("(document.getElementById('version')?.textContent ?? '') !== ''", 15000, 'the page again'); await sleep(800) }
  await click(C, 'to-menu'); await click(C, 'go-open')
  await C.until("document.querySelectorAll('#kept-list button').length > 0", 10000, 'the wallets kept')
  ok((await keptList(C)).some(t => t.startsWith(nc.address)), 'a wallet closed by making a new one is kept on this device: Open lists it')
  let D = await phone('D')
  phones.push(D)
  D.offline = true
  const d = await makeWallet(D)
  await openWallet(D, d.words)
  await pay(B, D, 2000)
  ok(await balance(D) === 2000, 'a new user with no connection makes a wallet, opens it, and is paid 2,000 sats by QR')
  const profile = D.profile
  await D.close({ keep: true, hard: true })
  phones.splice(phones.indexOf(D), 1)
  await rm(D.downloads, { recursive: true, force: true })
  D = await phone('D', { profile })
  phones.push(D)
  D.offline = true
  await waitShown(D, 'wallet')
  ok(await bar(D) === `Wallet ${d.address}` && await balance(D) === 2000, 'the browser killed, as a phone switched off, and started again: PrepSV opens straight to the wallet, holding the payment, with no words typed')
  await click(D, 'w-history')
  ok(/Received 2,000 sats/.test(await text(D, 'history-list')), 'History still lists the payment received')
  await click(D, 'to-wallet')
  const T = await D.tab()
  await T.go(PAGE)
  await T.until("!document.getElementById('wallet').hidden", 15000, 'the wallet in a second tab')
  ok(await T.ev("document.getElementById('active-address').textContent") === d.address && (await T.ev("document.getElementById('w-balance').textContent")).startsWith('2,000 sats'),
    'the same file opened in a second tab opens the wallet there too, ready to use')
  await T.ev(`synced(w => w.pay(${q(a.address)}, 500)).then(() => true)`)
  await D.ev(`synced(w => w.pay(${q(a.address)}, 500)).then(() => true)`)
  const spends = await D.ev("(w => w.log.filter(e => e.dir === 'out').map(e => P.Tx.parse(w.store.txs.get(e.txid).raw).inputs.map(i => P.toHex(i.txid) + ':' + i.vout)))(open.wallet)")
  ok(spends.length === 2 && !spends[1].some(x => spends[0].includes(x)), "two tabs paying offline never pay the same coin: the second pays from the first's change")
  ok(await T.ev('synced().then(() => open.wallet.balance())') === await D.ev('open.wallet.balance()'), 'both tabs then hold the same balance')
  await T.close()
  await closeIt(D)
  await reload(D)
  ok(await shown(D, 'home') && !(await drawn(D, 'active')), 'a closed wallet does not open by itself')
  await click(D, 'go-open')
  await D.until("document.querySelectorAll('#kept-list button').length > 0", 10000, 'the wallets kept')
  ok((await keptList(D)).some(t => t === d.address), 'Open lists it among the wallets kept on this device')
  await D.ev("document.querySelector('#kept-list button').click(), true")
  await waitShown(D, 'wallet')
  ok(await bar(D) === `Wallet ${d.address}` && await balance(D) < 2000 - 1000, 'one tap opens it again, without the words')
  await closeIt(D)
  const PASS = 'Prep 2026', pw = P.fromWords(d.words.join(' '), PASS).signer
  await click(D, 'go-open')
  for (let i = 0; i < 12; i++) await put(D, `ow${i + 1}`, d.words[i])
  await put(D, 'open-pass', PASS); await click(D, 'open-go')
  await D.until(`document.getElementById('active-address').textContent === ${q(pw.address())}`, 15000, 'the wallet with a passphrase')
  const sealed = await stored(D, pw.address())
  ok(P.isLocked(sealed) && !sealed.includes(pw.toWif()) && await P.unlockWif(sealed, PASS) === pw.toWif(),
    'a wallet opened with a passphrase is kept under it: the key stored on the device cannot be read without the passphrase')
  await reload(D)
  ok(await shown(D, 'open') && await drawn(D, 'kept-pass') && await text(D, 'kept-pass-address') === pw.address() && await D.ev('open === null'),
    'reopened, it asks for the passphrase, not the 12 words')
  await put(D, 'kept-pass-input', 'prep 2026'); await click(D, 'kept-pass-go')
  await D.until("/not this wallet's passphrase/.test(document.getElementById('msg').textContent)", 15000, 'the refusal')
  ok(await D.ev('open === null'), 'a wrong passphrase is refused, and says so')
  await put(D, 'kept-pass-input', PASS); await click(D, 'kept-pass-go')
  await waitShown(D, 'wallet')
  ok(await bar(D) === `Wallet ${pw.address()}`, 'the passphrase opens it')
  await click(D, 'w-save-key')
  const keyFileD = await newest(D, 'prepsv-key-')
  await closeIt(D); await click(D, 'go-open'); D.pick(keyFileD); await click(D, 'open-key-file')
  await D.until(`document.getElementById('active-address').textContent === ${q(pw.address())} && !document.getElementById('wallet').hidden`, 15000, 'the wallet from its key file')
  ok(P.isLocked(await stored(D, pw.address())), 'opened from its key file, it stays kept under its passphrase')

  console.log("15 · a browser that refuses the page a camera: the phone's camera app films the codes")
  const R = await phone('R', { camera: 'refused' })
  phones.push(R)
  R.offline = true
  const Rec = await chromium('film')
  await Rec.ev(RECORDER)
  let films = 0
  const filmOf = async (screen, ms) => {
    const first = await screen()
    if (first) await Rec.ev(`__feed(${q(first)})`)
    await Rec.ev('__record()')
    for (let t = 0; t < ms; t += 120) { const svg = await screen(); if (svg) await Rec.ev(`__feed(${q(svg)})`); await sleep(120) }
    const f = join(R.downloads, `film-${++films}.webm`)
    await writeFile(f, Buffer.from(await Rec.ev('__stop()'), 'base64'))
    return f
  }
  const watchFilm = async file => {
    R.pick(file)
    await R.ev("document.getElementById('film-what').textContent = '', true")
    await click(R, 'film-go')
    await R.until("job === null || document.getElementById('film-what').textContent !== ''", 30000, 'the film read')
  }
  const offer = () => text(R, 'film-what')
  const r = await makeWallet(R)
  await openWallet(R, r.words)
  await R.ev("(c => { HTMLInputElement.prototype.click = function () { if (this.type === 'file') window.__asked = { accept: this.accept, capture: this.getAttribute('capture') }; return c.call(this) }; return true })(HTMLInputElement.prototype.click)")
  await click(R, 'w-ask'); await put(R, 'ask-amount', '3000'); await click(R, 'ask-go'); await waitShown(R, 'ask-2')
  await click(R, 'ask-scan')
  await waitShown(R, 'film')
  ok(/will not let PrepSV use the camera here \(NotAllowedError\)/.test(await offer()) && /Film their moving codes for about 10 seconds/.test(await offer()) &&
    await text(R, 'film-go') === 'Use the camera app' && await shown(R, 'ask-2'),
    'the camera refused: PrepSV offers the camera app, says how long to film, and the request stays on screen')
  await click(B, 'to-wallet'); await click(B, 'w-pay'); await put(B, 'pay-address', r.address); await put(B, 'pay-amount', '3000'); await click(B, 'pay-go')
  await waitShown(B, 'frames')
  const codes = () => B.ev("document.getElementById('frames-qr').innerHTML")
  await watchFilm(await filmOf(codes, 400))
  const asked = await R.ev('__asked')
  const first = Number((/read (\d+)%/.exec(await offer()) ?? [])[1])
  ok(asked?.accept === 'video/*' && asked?.capture === 'environment', 'Use the camera app asks the browser for a film from the camera at the back')
  ok(first < 100 && /Film the moving codes again, a little longer: what was read is kept/.test(await offer()) && await text(R, 'film-go') === 'Film again' && await shown(R, 'ask-2'),
    `a film too short to hold the payment says how much it held (${first}%), and offers Film again`)
  await R.ev('(window.__kept = job.decoder, true)')
  await watchFilm(await filmOf(codes, 400))
  const second = Number((/read (\d+)%/.exec(await offer()) ?? [])[1])
  ok(await R.ev('job.decoder === __kept') && second >= first && second < 100, `a second short film adds to what the first held (${first}% then ${second}%)`)
  await watchFilm(await filmOf(codes, 6000))
  await waitShown(R, 'result')
  const paidR = await text(R, 'result-text')
  await click(R, 'to-wallet')
  ok(paidR === '✓ Received: 3,000 sats (0.00003 BSV).' && await balance(R) === 3000 && await R.ev('__asks') === 1,
    'a longer film completes the payment: ✓ Received, R holds 3,000 sats, and the live camera was asked only once')
  await click(B, 'frames-done')

  await click(R, 'w-pay'); await click(R, 'pay-scan')
  await waitShown(R, 'film')
  ok(await offer() === 'Film their QR code for 2 or 3 seconds, then stop. PrepSV reads the film.' && await text(R, 'film-go') === 'Open the camera app' && await R.ev('__asks') === 1,
    'once refused, Scan their request goes straight to the camera app, without asking the browser again')
  await watchFilm(await filmOf(async () => null, 600))
  ok(/No payment request or address was found in the film/.test(await offer()) && await shown(R, 'pay'), 'a film with no QR code in it says so, and offers Film again')
  await click(B, 'w-ask'); await put(B, 'ask-amount', '700'); await click(B, 'ask-go'); await waitShown(B, 'ask-2')
  const requestB = await B.ev("document.getElementById('ask-qr').innerHTML")
  await watchFilm(await filmOf(async () => requestB, 800))
  ok(await shown(R, 'pay') && await value(R, 'pay-address') === await text(B, 'active-address') && await value(R, 'pay-amount') === '700',
    "a film of their request fills in Pay with their address and amount")
  await click(R, 'pay-go'); await waitShown(R, 'frames')
  await click(B, 'ask-scan')
  await scanInto(B, () => R.ev("document.getElementById('frames-qr').innerHTML"))
  await waitShown(B, 'result')
  ok(await text(B, 'result-text') === '✓ Received: 700 sats (0.000007 BSV).', 'and the payment goes back to a live camera: B is paid 700 sats')
  await click(R, 'frames-done'); await click(B, 'to-wallet')

  await click(R, 'w-ask'); await put(R, 'ask-amount', '100'); await click(R, 'ask-go'); await click(R, 'ask-scan')
  await waitShown(R, 'film')
  const junk = join(R.downloads, 'not-a-film.webm')
  await writeFile(junk, 'not a film')
  await watchFilm(junk)
  ok(/This browser could not play the film/.test(await offer()) && await shown(R, 'ask-2'), 'a file that is not a film says it could not be played, and offers Film again')
  await Rec.close()

  console.log('16 · a backup after each payment, loaded as coins in another browser; an older one called out')
  const pre = `prepsv-backup-${b.address.slice(0, 8)}-`
  await click(B, 'to-wallet')
  let since = Date.now()
  ok(await drawn(B, 'w-unsaved'), 'B has paid and been paid since its last backup: the wallet says so')
  await click(B, 'w-backup-now')
  const b1 = await savedFile(B, since, pre)
  ok(!(await drawn(B, 'w-unsaved')), 'Save a backup in that box saves one, and the box goes')
  await B.ev(`synced(w => w.pay(${q(a.address)}, 400)).then(() => (drawWallet(), true))`)
  ok(await drawn(B, 'w-unsaved'), 'a new payment brings the box back')
  const heldB = await balance(B)
  B.pick(b1); await click(B, 'w-add-coins')
  await B.until("/older than this wallet/.test(document.getElementById('msg').textContent)", 10000, 'the warning')
  ok(/^Backup saved \d+ \w+ \d{4}, \d\d:\d\d\. Nothing in it was new\. This backup is older than this wallet: it does not have 1 payment made since\./.test(await message(B)) &&
    await balance(B) === heldB && await B.ev("document.getElementById('msg').classList.contains('bad')"),
    `an older backup loaded as coins is called out in red, and nothing is lost: "${await message(B)}"`)
  since = Date.now()
  await click(B, 'w-backup-now')
  const b2 = await savedFile(B, since, pre)
  const E = await phone('E')
  phones.push(E)
  E.offline = true
  await openWallet(E, b.words)
  ok(await balance(E) === 0, "B's wallet opened in another browser holds nothing there")
  E.pick(b2); await click(E, 'w-add-coins')
  await E.until("/^Backup saved/.test(document.getElementById('msg').textContent)", 10000, 'the backup')
  const logB = await B.ev('open.wallet.log.length')
  ok(new RegExp(`^Backup saved .*\\. Added: ${logB} payments\\.$`).test(await message(E)) && await balance(E) === heldB &&
    await E.ev("document.getElementById('msg').classList.contains('ok')") && !(await drawn(E, 'w-unsaved')),
    `the newest backup, loaded as coins in the other browser, brings back every payment and the balance: "${await message(E)}"`)
  E.pick(b1); await click(E, 'w-restore')
  await E.until("/older than this wallet/.test(document.getElementById('msg').textContent)", 10000, 'the warning')
  ok(await balance(E) === heldB, 'Restore a backup calls out an older one the same way')
  E.pick(backupFile); await click(E, 'w-add-coins')
  await E.until("/different wallet/.test(document.getElementById('msg').textContent)", 10000, 'the refusal')
  ok(await balance(E) === heldB, "another wallet's backup is refused")

  console.log('17 · the same wallet pays the same coins in two browsers')
  const all = await balance(B)
  ok(await balance(E) === all, `B and E hold the same wallet, with the same ${all} sats`)
  await B.ev(`synced(w => w.pay(${q(a.address)}, ${all - 3000})).then(() => (drawWallet(), true))`)
  await E.ev(`synced(w => w.pay(${q(a.address)}, ${all - 5000})).then(() => (drawWallet(), true))`)
  const vB = await balance(B), vE = await balance(E)
  since = Date.now()
  await click(B, 'w-backup-now')
  const b3 = await savedFile(B, since, pre)
  E.pick(b3); await click(E, 'w-add-coins')
  await E.until("/^Backup saved/.test(document.getElementById('msg').textContent)", 10000, 'the backup')
  ok(await drawn(E, 'w-twice') && /paid the same coins twice/.test(await text(E, 'w-twice')) && await balance(E) === Math.min(vB, vE),
    `B's backup loaded where E paid the same coins: E says so in red, and counts the smaller balance (${vB} and ${vE}: ${await balance(E)}, not ${vB + vE})`)
  E.offline = false
  await click(E, 'w-settle')
  await E.until("/Done\\./.test(document.getElementById('settle-log').textContent)", 30000, 'settling')
  ok(/refused/.test(await text(E, 'settle-log')), 'Settle sends both: the network takes the first and refuses the other')
  await click(E, 'to-wallet')
  ok(/^1 payment did not go through/.test(await text(E, 'w-twice')) && await balance(E) === vE, `E counts the payment the network took: ${await text(E, 'w-twice')}`)
  await click(E, 'w-history')
  ok(await E.ev("[...document.querySelectorAll('#history-list li.bad')].some(li => /did not go through/.test(li.textContent) && !li.querySelector('button'))"),
    'History marks it in red as not gone through, with no Show again')
  await B.ev('checkNetwork().then(() => (drawWallet(), true))')
  ok(/^1 payment did not go through/.test(await text(B, 'w-twice')) && await balance(B) === vE,
    'B, checking the network, learns its own payment did not go through, and holds what E holds')

  const noNetwork = /net::ERR_INTERNET_DISCONNECTED|CORS request did not succeed\)\. Status code: \(null\)/
  console.log('18 · coins already paid to this wallet are refused; the payer cancels')
  E.offline = true
  const allB = await balance(B)
  await click(B, 'to-wallet'); await click(E, 'to-wallet')
  ok(await balance(E) === allB, `B and E hold the same wallet again, with ${allB} sats`)
  await pay(B, D, allB - 2000)
  const heldD = await balance(D)
  await click(D, 'w-ask'); await put(D, 'ask-amount', String(allB - 3000)); await click(D, 'ask-go'); await waitShown(D, 'ask-2')
  await click(E, 'w-pay'); await put(E, 'pay-address', pw.address()); await put(E, 'pay-amount', String(allB - 3000)); await click(E, 'pay-go')
  await waitShown(E, 'frames')
  await click(D, 'ask-scan')
  await scanInto(D, () => E.ev("document.getElementById('frames-qr').innerHTML"))
  await D.until("/^Not received/.test(document.getElementById('msg').textContent)", 15000, 'the refusal')
  const refusedSaid = await message(D)
  ok(/^Not received\. This payment uses coins that already paid you before.*try again\.$/.test(refusedSaid) && await shown(D, 'ask-2') && (await click(D, 'to-wallet'), await balance(D)) === heldD,
    `E, out of date, pays D the coins B already paid D: D refuses it, says why, keeps its request on screen, and holds what it held: "${refusedSaid}"`)
  const beforeE = await E.ev('open.wallet.balance() + 0')
  ok(await drawn(E, 'frames-cancel'), 'under the moving codes, the payer can say they did not receive it')
  await click(E, 'frames-cancel')
  ok(await shown(E, 'cancel') && (await text(E, 'cancel-what')).endsWith(`to ${pw.address()}`), 'it asks first, naming the payment')
  await click(E, 'cancel-back')
  ok(await shown(E, 'frames') && await drawn(E, 'frames-cancel'), 'No, keep it goes back to the moving codes')
  await click(E, 'frames-cancel'); await click(E, 'cancel-go')
  await waitShown(E, 'wallet')
  ok(/^Cancelled\./.test(await message(E)) && await balance(E) === allB && beforeE < allB, 'Yes, cancel it: its coins count again')
  await click(E, 'w-history')
  ok(await E.ev("[...document.querySelectorAll('#history-list li')].some(li => /cancelled: they did not receive it/.test(li.textContent) && !li.querySelector('button'))"),
    'History says it was cancelled, with nothing to tap')
  since = Date.now()
  await click(B, 'w-backup-now')
  const b4 = await savedFile(B, since, pre)
  await click(E, 'to-wallet')
  E.pick(b4); await click(E, 'w-add-coins')
  await E.until("/^Backup saved/.test(document.getElementById('msg').textContent)", 10000, 'the backup')
  ok(await balance(E) === await balance(B) && !/paid the same coins twice/.test(await text(E, 'w-twice')),
    "E loads B's newest backup and holds what B holds, with no paid-twice warning from the cancelled payment")

  console.log('19 · a fresh phone offers both: make a new wallet, which opens straight away, or open one')
  const F = await phone('F')
  phones.push(F)
  F.offline = true
  ok(await F.ev("document.querySelector('#go-open + p').textContent") === 'Open your wallet, or make a new one.', 'the main menu says the emergency wallet opens a wallet or makes one')
  await click(F, 'go-open')
  await F.until("!document.getElementById('open-new').hidden || !document.getElementById('kept').hidden", 10000, 'the wallets kept, read')
  ok(await drawn(F, 'open-new') && await drawn(F, 'open-or') && !(await drawn(F, 'open-make-2')) && !(await drawn(F, 'kept')) && await drawn(F, 'open-go'),
    'with no wallet kept on the phone, Open my wallet offers Make a new wallet at the top, and opening one with its words below')
  await click(F, 'open-make')
  ok(await F.ev('navigator.onLine') && await shown(F, 'make') && await shown(F, 'make-1') && !(await drawn(F, 'make-online')),
    'it starts the same steps, with no flight-mode warning, though the phone seems online')
  await click(F, 'make-words')
  const fw = await F.ev("[...document.querySelectorAll('#made-words .word b')].map(b => b.textContent)")
  await click(F, 'made-written')
  for (let i = 0; i < 12; i++) await put(F, `cw${i + 1}`, i === 7 ? (fw[7] === 'zoo' ? 'abandon' : 'zoo') : fw[i])
  await click(F, 'check-go')
  ok(/Word 8 does not match/.test(await message(F)) && await shown(F, 'make-3') && !(await shown(F, 'make-4')), 'a wrong word typed back still makes no wallet')
  await put(F, 'cw8', fw[7]); await click(F, 'check-go')
  await waitShown(F, 'make-4')
  const passF = 'field 19'
  await put(F, 'pass-1', passF); await put(F, 'pass-2', passF); await click(F, 'pass-go')
  await waitShown(F, 'wallet')
  const fAddress = P.fromWords(fw.join(' '), passF).signer.address()
  const fSaid = await message(F)
  ok(await bar(F) === `Wallet ${fAddress}` && await balance(F) === 0 && await text(F, 'w-unsettled') === '' && /^Your wallet is made and open, with a passphrase\./.test(fSaid) &&
    await F.ev("[...document.querySelectorAll('#check-words input, #make input')].every(i => i.value === '') && document.getElementById('made-words').textContent === ''"),
    `made, it opens straight away as the wallet for its words and passphrase, with nothing said about sending, and the words gone from the page: "${fSaid}"`)
  await pay(D, F, 1000)
  ok(await balance(F) === 1000, 'with no connection, the new wallet is paid 1,000 sats by QR at once')
  await closeIt(F); await click(F, 'go-open')
  await F.until("document.querySelectorAll('#kept-list button').length > 0", 10000, 'the wallet kept')
  ok((await keptList(F)).some(t => t === `${fAddress}passphrase`) && !(await drawn(F, 'open-new')) && !(await drawn(F, 'open-or')) && await drawn(F, 'open-make-2'),
    'closed, it is kept on the phone under its passphrase; Open lists it, and Make a new wallet moves to the bottom')
  await F.ev(`document.querySelector('#kept-list button[data-address=${q(fAddress)}]').click(), true`)
  await put(F, 'kept-pass-input', passF); await click(F, 'kept-pass-go')
  await waitShown(F, 'wallet')
  ok(await balance(F) === 1000, 'opened again from the list, it holds the 1,000 sats')
  F.offline = false
  holdBlocks = true
  const toF = await F.ev("open.wallet.log.filter(l => l.dir === 'in').at(-1).txid")
  await click(F, 'w-settle')
  await F.until("/Done\\./.test(document.getElementById('settle-log').textContent)", 30000, 'settling')
  const settledF = await F.ev("[...document.querySelectorAll('#settle-log li')].map(li => li.textContent)")
  const after = 'accepted by the network. Its proof follows once it is in a block, usually within about 10 minutes.'
  const earlier = settledF.filter(t => t.includes(after) && !t.startsWith(`✓ ${toF.slice(0, 12)}`))
  ok(settledF.includes(`✓ ${toF.slice(0, 12)}… ${after} PrepSV fetches it by itself while the wallet is open.`) && earlier.length > 0 &&
    earlier.every(t => t.endsWith(`${after} The next online settlement fetches it.`)) && !settledF.some(t => /not in a block yet/.test(t)),
    `Settle, before a block: the payment to F is accepted, its proof fetched by itself; an earlier one its coins came through, by the next Settle (${earlier.length})`)
  holdBlocks = false
  mine(relayed.map(r => P.fromHex(r)).filter(r => !chain.has(P.idOf(r))), ++nextHeight)
  await F.ev('(checking ?? Promise.resolve()).then(() => checkNetwork()).then(() => true)')
  ok(await F.ev(`!!open.wallet.store.txs.get(${q(toF)}).bump && rechecking !== null`) && await F.ev('open.wallet.unproven().length') === earlier.length,
    "once it is in a block, the open wallet's own network check fetches its proof; the earlier ones wait for Settle")
  await click(F, 'w-settle')
  await F.until("/Done\\./.test(document.getElementById('settle-log').textContent)", 30000, 'settling')
  ok(await F.ev('open.wallet.unproven().length') === 0 && (await text(F, 'settle-log')).includes(`is in block ${(nextHeight).toLocaleString('en-US')}`), 'the next Settle fetches them')
  F.offline = true
  await click(F, 'to-wallet')
  await closeIt(F); await click(F, 'go-open')
  await F.until("document.querySelectorAll('#kept-list button').length > 0", 10000, 'the wallet kept')
  await click(F, 'open-make-2')
  ok(await shown(F, 'make') && await shown(F, 'make-1') && !(await drawn(F, 'make-online')), 'Make a new wallet at the bottom starts the same steps')
  await click(F, 'to-menu')

  const refusal = /the server responded with a status of 400/
  ok(E.problems.filter(t => refusal.test(t)).length === 2, "E's browser logged the network's refusal once from each of the two relays")
  for (const c of phones) {
    const real = c.problems.filter(t => !noNetwork.test(t) && !(c === E && refusal.test(t)))
    ok(real.length === 0, `${c.name}: no script, policy or page errors, a request made with no network aside (${real.slice(0, 3).join(' | ')})`)
  }
} catch (e) { ok(false, 'stopped: ' + e.message) }
for (const c of phones) { await c.close(); await rm(c.downloads, { recursive: true, force: true }) }
done()
