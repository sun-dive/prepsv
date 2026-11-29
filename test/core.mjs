// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * prepsv.html's core, run in Node from the page's own text.
 *
 *   1 · BRC-141: the vectors printed in the BRC, its seed-precision boundaries, its K = 3 stall, and each decoder rule
 *   2 · BEEF and Merkle paths on a real mainnet BEEF and its block's header
 *   3 · wallets: words, keys (WIF), coin files, paying, paying on, sealing
 *   4 · every payment check, each made to fail on purpose
 *   5 · requests and amounts
 *   6 · a wallet checks the network: its address's history, payments not yet in a block, proofs, no connection
 *   7 · every explorer request goes through Phar Lap 2's queue
 *   8 · a cold wallet's coins file: saved once in a block, a replaced block noticed, spent coins left out
 *
 *   node test/core.mjs
 */
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { ROOT, loadCore, tally } from './load.mjs'
import { fakeChain } from './fake-chain.mjs'

const P = loadCore()
const { ok, done } = tally('core · BRC-141, BEEF, wallets, payment checks')
const enc = s => new TextEncoder().encode(s)
const hex = b => Buffer.from(b).toString('hex')
const dsha = b => new Uint8Array(createHash('sha256').update(createHash('sha256').update(b).digest()).digest())
const rand = n => crypto.getRandomValues(new Uint8Array(n))
const throws = (f, re, what) => { try { f(); ok(false, `${what}: did not fail`) } catch (e) { ok(re.test(e.message), `${what}: failed with "${e.message}"`) } }
const SID = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])

console.log('── 1 · BRC-141 ──')
ok(P.crc32(enc('123456789')) === 0xcbf43926, 'vector A: CRC-32 check value')
const hello = enc('Hello, air-gap!')
ok(new P.AgEncoder(hello, 64, SID).partAt(0) === 'air-gap:AQECAwQFBgcIAAAAAAABAAAAD4YU_R9IZWxsbywgYWlyLWdhcCEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'vector B: the single part')
const two = new P.AgEncoder(hello, 8, SID)
ok(two.partAt(0) === 'air-gap:AQECAwQFBgcIAAAAAAACAAAAD4YU_R9IZWxsbywgYQ' && two.partAt(1) === 'air-gap:AQECAwQFBgcIAAAAAQACAAAAD4YU_R9pci1nYXAhAA', 'vector C: the two parts')
for (const order of [[0, 1], [1, 0], [1, 1, 0]]) {
  const d = new P.AgDecoder()
  order.forEach(s => d.accept(two.partAt(s)))
  ok(d.message() && hex(d.message()) === hex(hello), `vector C: reassembles in order ${order}`)
}
{ const d = new P.AgDecoder(); d.accept(two.partAt(0)); ok(d.message() === null, 'vector C: one part alone emits nothing') }
ok(P.seedFor(0x7fffffff) === 3788015183, 'the seed at 0x7fffffff is the BRC\'s stated 3,788,015,183')
for (const s of [3393264, 3393265, 0x7fffffff, 0xffffffff])
  ok(P.seedFor(s) === Number((BigInt(s) * 0x9e3779b1n) % (1n << 32n)), `the seed at ${s} is the exact 32-bit product`)
{
  const m = enc('abcdefghijklmnopqrstuvwx'), e = new P.AgEncoder(m, 8, SID), d = new P.AgDecoder()
  for (const s of [4, 27, 38, 56, 63, 72]) d.accept(e.partAt(s))
  ok(Math.abs(d.progress - 1 / 3) < 1e-9 && !d.message(), 'vector D7: parts 4, 27, 38, 56, 63, 72 stall at 1/3')
  for (let s = 73; !d.message() && s < 1000; s++) d.accept(e.partAt(s))
  ok(d.message() && hex(d.message()) === hex(m), 'vector D7: completes from later parts')
}
{
  const d = new P.AgDecoder()
  ok(!d.accept('nope') && !d.accept('air-gap:' + 'A'.repeat(2763)) && d.lock === null, 'D1: wrong prefix and over-long strings are refused untouched')
  const v2 = 'air-gap:' + P.b64u(new Uint8Array([2, ...SID, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 65]))
  ok(!d.accept(v2), 'D1: version 2 is refused')
  const m = rand(5000), e = new P.AgEncoder(m, 200, SID)
  for (let s = 0; s < e.K; s++) d.accept(e.partAt(s))
  ok(d.message() && hex(d.message()) === hex(m), 'D2: completes from the systematic parts alone')
  const d3 = new P.AgDecoder()
  for (let s = 0; !d3.message() && s < e.K * 20; s++) if (s >= e.K || s % 3 !== 0) d3.accept(e.partAt(s))
  ok(d3.message() && hex(d3.message()) === hex(m), 'D3: completes with a third of the systematic parts missing')
  const d4 = new P.AgDecoder(), other = new P.AgEncoder(rand(900), 200, rand(8))
  d4.accept(e.partAt(0))
  d4.accept(other.partAt(0)); d4.accept(e.partAt(1))
  ok(d4.lock.ident.startsWith(hex(SID)), 'D4: one foreign part leaves the session locked')
  d4.accept(other.partAt(1)); d4.accept(other.partAt(2))
  ok(d4.lock.ident.startsWith(hex(SID)), 'D4: two foreign parts in a row still leave it locked')
  d4.accept(other.partAt(3))
  ok(!d4.lock.ident.startsWith(hex(SID)), 'D4: the third foreign part in a row switches the session')
  const d5 = new P.AgDecoder()
  d5.accept(e.partAt(0))
  ok(!d5.accept(new P.AgEncoder(m, 100, SID).partAt(0)), 'D5: a part of another block size is refused')
  const d6 = new P.AgDecoder(), parts = Array.from({ length: e.K }, (_, s) => e.partAt(s))
  const raw = P.unb64u(parts[1].slice(8)); raw[40] ^= 1
  parts[1] = 'air-gap:' + P.b64u(raw)
  parts.forEach(x => d6.accept(x))
  ok(d6.message() === null, 'D6: a flipped body bit is caught by the CRC, and nothing is emitted')
  for (let s = 0; !d6.message() && s < e.K * 3; s++) d6.accept(e.partAt(s))
  ok(d6.message() && hex(d6.message()) === hex(m), 'D6: it keeps accepting and completes from the next pass')
}

console.log('── 2 · BEEF on mainnet data ──')
const F = join(ROOT, 'test', 'fixtures')
const REAL = '0740908caeb2192153157c89157458ba187cbb99519ad8fba0a5db3d97b09810'
const beef = P.readBeef(P.fromHex(readFileSync(join(F, `beef-${REAL}.txt`), 'utf8').trim()))
const header = P.fromHex(readFileSync(join(F, 'header-953955.hex'), 'utf8').trim())
const t = beef.txs.find(t => t.raw && P.idOf(t.raw) === REAL)
ok(t && t.bump !== null && beef.bumps[t.bump].blockHeight === 953955, 'the real BEEF carries the transaction with a proof at block 953,955')
const root = P.bumpRoot(beef.bumps[t.bump], t.id)
ok(root && hex(root) === hex(P.readHeader(header).root), "its proof hashes to block 953,955's Merkle root")
ok(P.hasWork(P.readHeader(header)), 'the header carries its proof of work')
const po = P.pathOnly(beef.bumps[t.bump], t.id)
ok(hex(P.bumpRoot(po, t.id)) === hex(root), 'cut to one path, the proof hashes to the same root')
ok(hex(P.writeBeef(beef)) === hex(P.writeBeef(P.readBeef(P.writeBeef(beef)))), 'a BEEF written and read back is unchanged')
{
  const v1 = P.writeBeef({ bumps: [po], txs: [{ raw: t.raw, bump: 0 }] })
  const v2 = Uint8Array.from([0x02, 0x00, 0xbe, 0xef, ...P.writeBump(po).reduce((a, b) => (a.push(b), a), [1]), 1, 1, 0, ...t.raw])
  const r2 = P.readBeef(v2)
  ok(r2.version === 0xefbe0002 && hex(r2.txs[0].raw) === hex(P.readBeef(v1).txs[0].raw) && r2.txs[0].bump === 0, 'BEEF V2 (BRC-96) reads to the same transaction and proof')
}

console.log('── 3 · wallets ──')
const W = {
  a: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  b: 'legal winner thank year wave sausage worth useful legal winner thank yellow',
  c: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
}
throws(() => P.fromWords('abandon abandon abandon'), /12 words/, 'three words')
throws(() => P.fromWords(W.a.replace('about', 'abandon')), /not a valid seed phrase/, 'a wrong last word')
throws(() => P.fromWords(W.a.replace('about', 'aboot')), /not a valid seed phrase/, 'a word not in the list')
ok(P.fromWords(W.a.toUpperCase()).signer.address() === P.fromWords(W.a).signer.address(), 'capitals and spacing do not change the wallet')
ok(P.fromWords(W.a, 'x').signer.address() !== P.fromWords(W.a).signer.address(), 'a passphrase makes a different wallet')
{
  const pl2 = process.env.PHARLAP2 ?? join(process.env.HOME, 'Documents', 'GitHub', 'PharLap2')
  const { Signer, DEFAULT_PATH } = await import(join(pl2, 'impl/js/signer.mjs'))
  const bip39 = await import(join(pl2, 'impl/js/bip39.mjs'))
  ok(Signer.fromSeed(bip39.toSeed(W.a, ''), DEFAULT_PATH).address() === P.fromWords(W.a).signer.address(), 'Phar Lap 2 opens the same address from the same words')
  ok(P.fromWif(Signer.fromSeed(bip39.toSeed(W.a, ''), DEFAULT_PATH).toWif()).address() === P.fromWords(W.a).signer.address(), "Phar Lap 2's key (WIF) for those words opens the same wallet")
}
{
  const { Signer } = await import(join(process.env.PHARLAP2 ?? join(process.env.HOME, 'Documents', 'GitHub', 'PharLap2'), 'impl/js/signer.mjs'))
  const s = P.fromWords(W.a, 'x').signer
  ok(P.fromWif(s.toWif()).address() === s.address(), "a wallet's key (WIF) opens it without its words or passphrase")
  ok(P.fromWif(P.keyFileText(s)).address() === s.address() && P.keyFileText(s).includes(s.address()), 'a key file names its address and opens its wallet')
  ok((await P.keysFor(P.fromWif(s.toWif()))).id === (await P.keysFor(s)).id, 'the words and the key open the same stored wallet')
  const u = Signer.fromPrivateKey(P.fromHex(s.d.toString(16).padStart(64, '0')), false)
  ok(P.fromWif(u.toWif()).address() === u.address() && u.address() !== s.address(), 'an uncompressed key (WIF) opens its own address')
  ok((await P.keysFor(u)).id !== (await P.keysFor(s)).id, 'and has its own storage')
  throws(() => P.fromWif(s.toWif().slice(0, -1) + (s.toWif().endsWith('1') ? '2' : '1')), /not a valid key/, 'a key with one character changed')
  throws(() => P.fromWif('  '), /paste the key/, 'no key at all')
}

function mine(raws) {
  const ids = raws.map(r => dsha(r))
  const leaves = [...ids]
  if (leaves.length % 2) leaves.push(rand(32))
  const level0 = new Map(leaves.map((h, i) => [i, { flags: i < ids.length ? 2 : 0, hash: h }]))
  let row = leaves, levels = [level0]
  while (row.length > 2) {
    const next = []
    for (let i = 0; i < row.length; i += 2) next.push(dsha(Buffer.concat([row[i], row[i + 1] ?? row[i]])))
    row = next
    levels.push(new Map(row.map((h, i) => [i, { flags: 0, hash: h }])))
  }
  const rootB = dsha(Buffer.concat([row[0], row[1] ?? row[0]]))
  const bump = { blockHeight: 1000, treeHeight: levels.length, levels }
  const h = new Uint8Array(80)
  h.set([1, 0, 0, 0], 0); h.set(rootB, 36); h.set([0, 0, 0, 0], 68); h.set([0xff, 0xff, 0x7f, 0x20], 72)
  for (let n = 0; ; n++) { new DataView(h.buffer).setUint32(76, n, true); if (P.hasWork(P.readHeader(h))) break }
  return { bump, header: h }
}

function fund(to, value) {
  const tx = new P.Tx(1, [{ txid: rand(32), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }], [{ value, script: P.scriptForAddress(to) }], 0)
  const raw = tx.serialize()
  const { bump, header } = mine([raw, rand(100)])
  return { raw, bump, header, text: P.coinFileText(to, P.writeBeef({ bumps: [bump], txs: [{ raw, bump: 0 }] }), [header]) }
}

const A = new P.Wallet(P.fromWords(W.a).signer)
const B = new P.Wallet(P.fromWords(W.b).signer)
const C = new P.Wallet(P.fromWords(W.c).signer)
const coin = fund(A.address, 100000)
ok(A.addCoins(P.readCoinFile(enc(coin.text))) === 100000 && A.balance() === 100000, 'a coin file adds 100,000 sats to its wallet')
throws(() => B.addCoins(P.readCoinFile(enc(coin.text))), /not this wallet/, "another wallet's coin file")
const before = JSON.parse(JSON.stringify(A.toJSON()))
const p1 = A.pay(B.address, 30000)
const size = P.Tx.parse(A.store.txs.get(p1.id).raw).serialize().length
ok(p1.fee >= Math.ceil(size * 100 / 1000) && p1.fee <= Math.ceil(size * 100 / 1000) + 2, `the fee is 100 sat/KB: ${p1.fee} sats for ${size} bytes`)
ok(A.balance() === 100000 - 30000 - p1.fee, 'the payer keeps its change')
const r1 = B.receive(p1.payment, 30000)
ok(r1.paid === 30000 && B.balance() === 30000 && r1.mined.length === 1 && r1.mined[0].header, 'the payee checks it and holds 30,000 sats; the coin\'s block header came with it')
ok(B.receive(p1.payment, 30000).already, 'the same payment twice is known')
const p2 = B.pay(C.address, 10000)
const r2 = C.receive(p2.payment, 10000)
ok(r2.paid === 10000 && r2.txs.length === 3, 'paid on offline: the next payee checks the whole history (3 transactions)')
ok(hex(B.unsettled().join()) === hex([p1.id, p2.id].join()), 'unsettled payments come oldest first')
ok(new P.AgDecoder().accept(new P.AgEncoder(p2.payment, 200).partAt(0)), 'a payment travels as BRC-141 parts')
{
  const e = new P.AgEncoder(p2.payment, 200), d = new P.AgDecoder()
  for (let s = 0; !d.message() && s < e.K * 9; s++) if (s % 4 !== 1) d.accept(e.partAt(s))
  ok(d.message() && hex(d.message()) === hex(p2.payment), `a ${p2.payment.length}-byte payment in ${e.K} parts arrives whole with every fourth part missed`)
}
{
  const { id, key } = await P.keysFor(P.fromWords(W.a).signer)
  const back = new P.Wallet(A.signer, await P.unseal(key, await P.seal(key, A.toJSON())))
  ok(back.balance() === A.balance() && back.log.length === A.log.length, 'a sealed wallet opens with its coins and history')
  const other = await P.keysFor(P.fromWords(W.b).signer)
  ok(other.id !== id, 'another wallet has another storage ID')
  let refused = false
  try { await P.unseal(other.key, await P.seal(key, A.toJSON())) } catch { refused = true }
  ok(refused, "another wallet's key cannot open it")
}

console.log('── 4 · each payment check, failing on purpose ──')
throws(() => B.receive(p1.payment, 40000), /pays 30000 sats, not the 40000 asked/, 'more asked than paid')
throws(() => C.receive(p1.payment, 1), /pays someone else/, "someone else's payment")
function variant(edit) {
  const s = new P.Store()
  const pay = P.readPayment(p2.payment), bf = P.readBeef(pay.beef)
  const txs = bf.txs.map(x => ({ raw: x.raw.slice(), bump: x.bump }))
  const out = edit({ txs, bumps: bf.bumps, headers: pay.headers.map(h => h.slice()) })
  const last = out.txs[out.txs.length - 1].raw
  return P.writePayment({ beef: P.writeBeef({ bumps: out.bumps, txs: out.txs }, out.subject ?? dsha(last)), headers: out.headers })
}
throws(() => P.checkPayment(variant(v => { const tx = P.Tx.parse(v.txs[2].raw); tx.inputs[0].script[10] ^= 1; v.txs[2].raw = tx.serialize(); return v })), /signature is not valid/, 'a changed signature')
throws(() => P.checkPayment(variant(v => { const tx = P.Tx.parse(v.txs[2].raw); tx.outputs[0].value += 1; v.txs[2].raw = tx.serialize(); return v })), /signature is not valid/, 'a changed amount after signing')
throws(() => P.checkPayment(variant(v => { v.headers = [mine([rand(200)]).header]; return v })), /does not match any block header/, 'a header of another block')
throws(() => P.checkPayment(variant(v => { v.headers[0][72] = 1; v.headers[0][75] = 3; return v })), /no proof of work/, 'a header without proof of work')
throws(() => P.checkPayment(variant(v => { v.bumps[0].levels[0].forEach(l => { if (l.flags === 0) l.hash = rand(32) }); return v })), /does not match any block header/, 'a changed Merkle path')
throws(() => P.checkPayment(variant(v => { v.txs.splice(1, 1); return v })), /missing|does not carry/, 'a payment missing a transaction it spends')
throws(() => P.checkPayment(variant(v => { v.txs.unshift({ raw: fund(C.address, 5).raw, bump: null }); return v })), /does not need/, 'an unrelated transaction carried along')
throws(() => P.checkPayment(variant(v => { const tx = P.Tx.parse(v.txs[2].raw); tx.locktime = 5; v.txs[2].raw = tx.serialize(); return v })), /lock time/, 'a lock time')
throws(() => P.checkPayment(variant(v => { v.subject = dsha(v.txs[2].raw); v.txs = [v.txs[0], v.txs[2], v.txs[1]]; return v })), /does not carry before it/, 'a payment carried before the coin it spends')
throws(() => P.checkPayment(variant(v => { v.subject = rand(32); return v })), /does not carry the transaction it names/, 'a subject that is not carried')
{
  const tiny = Uint8Array.from([1, 0, 0, 0, 1, ...rand(36), 0, 255, 255, 255, 255, 1, 1, 0, 0, 0, 0, 0, 0, 0, 4, 0x51, 0x51, 0x51, 0x51, 0, 0, 0, 0])
  ok(tiny.length === 64, 'a 64-byte transaction is built')
  throws(() => P.checkPayment(P.writePayment({ beef: P.writeBeef({ bumps: [], txs: [{ raw: tiny, bump: null }] }, dsha(tiny)), headers: [] })), /64-byte/, 'a 64-byte transaction')
}
{
  const A2 = new P.Wallet(A.signer, before)
  const twice = A2.pay(B.address, 31000)
  ok(twice.id !== p1.id, 'a copy of the payer pays the same coin again, differently')
  const held = B.balance(), kept = B.store.txs.size
  throws(() => B.receive(twice.payment, 31000), /^Not received\. This payment uses coins that already paid you before/, 'a coin already paid to the payee is refused, with a friendly reason')
  ok(B.balance() === held && B.store.txs.size === kept && !B.store.txs.has(twice.id) && B.balance() === 30000 - 10000 - p2.fee, 'nothing from the refused payment is kept')
  const B2 = new P.Wallet(B.signer, JSON.parse(JSON.stringify(B)))
  B2.store.txs.get(p1.id).bump = { blockHeight: 1 }
  throws(() => B2.receive(twice.payment, 31000), /^Not received/, 'refused just the same when the earlier payment is already in a block')
  const was = A2.balance()
  ok(A2.cancellable(twice.id), 'the payer can cancel a payment the payee refused')
  A2.cancel(twice.id)
  ok(A2.balance() === was + 31000 + twice.fee && !A2.unsettled().includes(twice.id) && !A2.unproven().includes(twice.id),
    'cancelled: its coins count again, and it is never sent nor asked for a proof')
  throws(() => A2.cancel(twice.id), /cannot be cancelled/, 'a payment is cancelled once')
  const A3 = new P.Wallet(A.signer)
  A3.merge(A2)
  ok(A3.cancelled.has(twice.id) && A3.balance() === A2.balance(), 'the cancel travels in a backup')
  const A4 = new P.Wallet(A.signer, JSON.parse(JSON.stringify(A)))
  A4.pay(C.address, 1000)
  ok(!A4.cancellable(p1.id) && !B.cancellable(p1.id), 'a payment paid on from, or one received, cannot be cancelled')
  A2.settled.add(twice.id)
  ok(A2.balance() === was && !A2.cancellable(twice.id), 'if the network has it after all, the cancelled payment counts again')
}

console.log('── 5 · requests and amounts ──')
ok(P.readRequest(P.requestText(A.address, 30000))?.amount === 30000, 'a request carries its amount exactly')
ok(P.readRequest(A.address)?.amount === 0, 'a bare address is a request with no amount')
ok(P.readRequest('bitcoin:1BoatSLRHtKNngkdXEeobR76b53LETtpyT?amount=x') === null && P.readRequest('hello') === null, 'junk is not a request')
{
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let changed = 0, passed = 0
  for (let i = 0; i < A.address.length; i++) for (const c of B58) {
    if (c === A.address[i]) continue
    changed++
    if (P.readRequest(A.address.slice(0, i) + c + A.address.slice(i + 1)) !== null) passed++
  }
  ok(changed > 1800 && passed === 0, `every address with one character changed (${changed}) is refused`)
}
ok(P.satsOf('0.00000001') === 1 && P.satsOf('1.5') === 150000000 && P.satsOf('21') === 2100000000 && P.satsOf('0.000000001') === null, 'BSV amounts become exact sats')
console.log('── 6 · a wallet checks the network ──')
{
  const F = fakeChain(P)
  let down = false, calls = [], height = 2000
  const get = async url => {
    if (down) throw new TypeError('Failed to fetch')
    const u = new URL(url)
    calls.push(u.pathname)
    const a = F.woc(u.pathname, u.searchParams)
    return { ok: a.code === 200, status: a.code, json: async () => JSON.parse(a.body), text: async () => a.body }
  }
  const outside = name => ({ txid: dsha(enc(name)), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff })
  const coin = (name, value, address) => new P.Tx(1, [outside(name)], [{ value, script: P.scriptForAddress(address) }], 0).serialize()
  const mined = raw => { F.mine([raw], ++height); return raw }
  const holding = (signer, raw) => {
    const w = new P.Wallet(signer)
    w.addCoins({ beef: P.writeBeef({ bumps: [F.chain.get(P.idOf(raw)).bump], txs: [{ raw, bump: 0 }] }), headers: [F.blocks.get(F.chain.get(P.idOf(raw)).bump.blockHeight)] })
    return w
  }
  const me = P.fromWords(W.b).signer, them = P.fromWords(W.c).signer
  const payer = holding(them, mined(coin('payer', 50000, them.address())))
  mined(coin('old', 3000, me.address())); mined(coin('old2', 1000, me.address()))
  const pend = payer.pay(me.address(), 7000)
  F.pool.set(pend.id, payer.store.txs.get(pend.id).raw)

  F.opts.pageSize = 1
  const w = new P.Wallet(me)
  const none = await new P.Wallet(P.fromWords(W.a, 'none').signer).refresh(get)
  ok(none.history === 0 && none.added.length === 0, 'an address nothing was ever paid to has no history, and says so')
  calls = []
  let r = await w.refresh(get)
  ok(r.history === 3 && calls.filter(c => c.endsWith('/confirmed/history')).length === 2 && w.balance() === 11000 && r.added.length === 3,
    `history over two pages and a payment not yet in a block are all counted (${w.balance()} sats)`)
  ok(w.log.length === 3 && w.log.every(e => e.dir === 'in' && e.network), 'each is in History as received')
  const on = w.pay(them.address(), 10000)
  ok(P.checkPayment(on.payment, { address: them.address(), amount: 10000 }).paid === 10000, 'the coin not yet in a block can be paid on offline, and a payee accepts it')

  const v = new P.Wallet(P.fromWords(W.a, 'v').signer)
  const pend2 = payer.pay(v.address, 2000)
  F.pool.set(pend2.id, payer.store.txs.get(pend2.id).raw)
  F.opts.poolBeef = false
  r = await v.refresh(get)
  ok(v.balance() === 2000 && calls.some(c => c.endsWith(`${pend.id}/hex`)), 'with no BEEF from WhatsOnChain, the payment and its history are read one by one')
  ok(P.checkPayment(v.pay(them.address(), 1500).payment, { address: them.address(), amount: 1500 }).paid === 1500, 'and paid on offline, a payee accepts it')
  F.opts.poolBeef = true

  F.mine([payer.store.txs.get(pend.id).raw], ++height)
  const was = w.balance(), logged = w.log.length
  r = await w.refresh(get)
  ok(r.proven === 1 && r.added.length === 0 && w.balance() === was && w.log.length === logged && w.store.txs.get(pend.id).bump,
    'once it is in a block, the next check adds its proof and counts it once')

  const u = new P.Wallet(P.fromWords(W.a, 'u').signer)
  mined(coin('u', 5000, u.address))
  await u.refresh(get)
  const twin = new P.Wallet(u.signer, JSON.parse(JSON.stringify(u.toJSON())))
  const elsewhere = twin.pay(them.address(), 3000)
  F.pool.set(elsewhere.id, twin.store.txs.get(elsewhere.id).raw)
  r = await u.refresh(get)
  ok(u.balance() === twin.balance() && r.added[0]?.net < 0 && u.log.at(-1).dir === 'out', `a coin spent by another copy of the wallet is no longer counted (${u.balance()} sats left)`)
  calls = []
  await u.refresh(get)
  ok(!calls.some(c => c.includes(elsewhere.id)), 'a payment it already holds, still not in a block, is not fetched again')

  const x = new P.Wallet(P.fromWords(W.a, 'x').signer)
  const bad = mined(coin('bad', 4000, x.address))
  F.blocks.get(F.chain.get(P.idOf(bad)).bump.blockHeight)[40] ^= 1
  r = await x.refresh(get)
  ok(x.balance() === 0 && /does not match its block/.test(r.waiting[0]?.why), 'a proof that does not match its block is not counted')

  const y = new P.Wallet(P.fromWords(W.a, 'y').signer)
  mined(coin('y', 6000, y.address))
  await Promise.all([y.refresh(get), y.refresh(get)])
  ok(y.balance() === 6000 && y.log.length === 1, 'two checks at once count and list a payment once')

  down = true
  const kept = w.balance()
  try { await w.refresh(get); ok(false, 'with no connection the check did not fail') } catch (e) { ok(e.offline === true && w.balance() === kept, 'with no connection the check says so and the wallet keeps what it holds') }
}
console.log('── 7 · every explorer request waits its turn ──')
{
  const sent = [], was = P.explorers.fetchImpl
  let busy = 1
  P.explorers.fetchImpl = async url => {
    sent.push({ host: new URL(url).host, at: performance.now() })
    if (url.includes('/confirmed/') && busy-- > 0) return { ok: false, status: 429, headers: new Headers(), json: async () => ({}), text: async () => '' }
    return { ok: true, status: 200, json: async () => ({ result: [] }), text: async () => '' }
  }
  const lists = await Promise.all([P.addressHistory(P.fromWords(W.a).signer.address()), P.addressHistory(P.fromWords(W.b).signer.address())])
  P.explorers.fetchImpl = was
  const gaps = sent.slice(1).map((r, i) => r.at - sent[i].at)
  ok(sent.length === 5 && sent.every(r => r.host === 'api.whatsonchain.com') && lists.every(l => l.length === 0),
    `two lookups at once go through Phar Lap 2's queue, and a "too many requests" answer is asked again (${sent.length} requests)`)
  ok(Math.min(...gaps) >= 290 && Math.min(...gaps) < 340, `each request waits ${Math.round(Math.min(...gaps))} ms after the one before: the queue's gap is Phar Lap 2's 300 ms`)
}
console.log('── 8 · a cold wallet\'s coins file ──')
{
  const F = fakeChain(P)
  let down = false, calls = []
  const get = async url => {
    if (down) throw new TypeError('Failed to fetch')
    const u = new URL(url)
    calls.push(u.pathname)
    const a = F.woc(u.pathname, u.searchParams)
    return { ok: a.code === 200, status: a.code, json: async () => JSON.parse(a.body), text: async () => a.body }
  }
  const cold = P.fromWords(W.a, 'cold').signer, them = P.fromWords(W.c).signer
  const pay = (name, value, to = cold.address()) => new P.Tx(1, [{ txid: dsha(enc(name)), vout: 0, script: new Uint8Array(0), sequence: 0xffffffff }],
    [{ value, script: P.scriptForAddress(to) }], 0).serialize()
  const known = new Map()
  const fund = pay('fund', 20000)
  F.pool.set(P.idOf(fund), fund)
  let r = await P.checkFunding(cold.address(), known, get)
  ok(r.payments.length === 1 && r.payments[0].height === 0 && r.payments[0].paid === 20000 && r.file === null, 'a payment not yet in a block is listed, and no file is made')
  F.mine([fund], 3000)
  r = await P.checkFunding(cold.address(), known, get)
  const first = r.file
  ok(r.payments[0].confirmations === 1 && first?.value === 20000, 'in a block, the file is made: 1 confirmation, 20,000 sats')
  F.mine([fund, pay('other', 5, them.address())], 3000)
  r = await P.checkFunding(cold.address(), known, get)
  ok(r.file.key !== first.key && r.file.value === 20000 && JSON.parse(r.file.text).headers[0] !== JSON.parse(first.text).headers[0],
    'a block replaced before 6 confirmations is noticed, and the file changes with it')
  F.opts.tip = 3005
  calls = []
  r = await P.checkFunding(cold.address(), known, get)
  ok(r.payments[0].confirmations === 6 && !calls.some(c => c.includes('/block/height/')), 'at 6 confirmations its block is no longer checked')
  const kept = r.file
  F.opts.tip = 3006
  const w = new P.Wallet(cold)
  w.addCoins(P.readCoinFile(enc(kept.text)))
  const spend = w.pay(them.address(), 15000)
  F.pool.set(spend.id, w.store.txs.get(spend.id).raw)
  r = await P.checkFunding(cold.address(), known, get)
  ok(r.file.value === 20000 - 15000 - spend.fee && r.file.key !== kept.key && r.payments.find(x => x.txid === spend.id).net === -(15000 + spend.fee),
    'a coin spent by a payment not yet in a block is left out of the file, and the payment is listed as spent')
  F.mine([w.store.txs.get(spend.id).raw], 3006)
  r = await P.checkFunding(cold.address(), known, get)
  ok(r.file.value === 20000 - 15000 - spend.fee && r.payments.length === 2, `a coin already spent from the address is left out of the file (${r.file.value} sats left)`)
  const v = new P.Wallet(cold)
  v.addCoins(P.readCoinFile(enc(r.file.text)))
  ok(v.balance() === r.file.value, 'the file loads into the wallet with the same balance')
  down = true
  try { await P.checkFunding(cold.address(), known, get); ok(false, 'with no connection the check did not fail') } catch (e) { ok(e.offline === true, 'with no connection the check says so') }

  console.log('── 9 · a wallet kept on the device ──')
  const wif = cold.toWif()
  const locked = await P.lockWif(wif, 'Café crème')
  ok(P.isLocked(locked) && !locked.includes(wif) && !P.isLocked(wif), 'a key kept under a passphrase does not carry the key in the clear')
  ok(await P.unlockWif(locked, 'Cafe\u0301 cre\u0300me') === wif, 'the passphrase unlocks it, typed with either form of its accents')
  try { await P.unlockWif(locked, 'cafe creme'); ok(false, 'a wrong passphrase unlocked the key') }
  catch (e) { ok(/not this wallet's passphrase/.test(e.message), 'a wrong passphrase is refused and says so') }
  ok(P.PASS_ROUNDS >= 600000 && await P.lockWif(wif, 'Café crème') !== locked, `PBKDF2 at ${P.PASS_ROUNDS.toLocaleString('en-US')} rounds, with a fresh salt each time`)
  const one = new P.Wallet(cold), two = new P.Wallet(cold)
  one.addCoins(P.readCoinFile(enc(kept.text))); two.addCoins(P.readCoinFile(enc(kept.text)))
  const paidOne = one.pay(them.address(), 1000)
  two.merge(one)
  const paidTwo = two.pay(them.address(), 1000)
  const ins = id => (one.store.txs.get(id) ?? two.store.txs.get(id)).raw
  const coinsOf = id => P.Tx.parse(ins(id)).inputs.map(i => P.toHex(i.txid) + ':' + i.vout)
  ok(!coinsOf(paidTwo.id).some(c => coinsOf(paidOne.id).includes(c)), "a copy that merges in the other copy's payment never pays the same coin again")
  one.merge(two); one.merge(two)
  ok(one.balance() === two.balance() && one.log.length === two.log.length && one.store.txs.size === two.store.txs.size, 'merging is the same from either side, and merging twice changes nothing')

  const three = new P.Wallet(cold)
  three.addCoins(P.readCoinFile(enc(kept.text)))
  ok(three.notBackedUp().length === 0, 'coins loaded from a file are no payment to back up')
  three.pay(them.address(), 700)
  ok(three.notBackedUp().length === 1, 'a payment made is not backed up until a backup is saved')
  three.backedUp = Date.now() + 1
  const saved = new P.Wallet(cold, JSON.parse(JSON.stringify(three)))
  ok(saved.backedUp === three.backedUp && saved.notBackedUp().length === 0, 'the time of the last backup is kept with the wallet')
  three.pay(them.address(), 800)
  const d1 = three.logDiff(saved), d2 = saved.logDiff(three)
  ok(d1.added.length === 0 && d1.missing.length === 1 && d2.added.length === 1 && d2.missing.length === 0,
    'a copy saved before a payment is found to lack it; the wallet holding it lacks nothing')
  const fresh = new P.Wallet(cold)
  fresh.merge(saved)
  ok(fresh.backedUp === saved.backedUp && new P.Wallet(cold, JSON.parse(JSON.stringify(fresh))).backedUp === saved.backedUp && (saved.merge(fresh), saved.backedUp === three.backedUp),
    'merging keeps the later of the two backup times')

  const copy = () => { const w = new P.Wallet(cold); w.addCoins(P.readCoinFile(enc(kept.text))); return w }
  const c1 = copy(), c2 = copy()
  const p1 = c1.pay(them.address(), 3000), p2 = c2.pay(them.address(), 1000), p2on = c2.pay(them.address(), 5000)
  const v1 = c1.balance(), v2 = c2.balance()
  const both = (first, second) => { const w = copy(); w.merge(first); w.merge(second); return w }
  const m = both(c1, c2), mr = both(c2, c1)
  ok(m.standing().doubt.length === 1 && m.balance() === Math.min(v1, v2) && mr.balance() === Math.min(v1, v2),
    `two copies that paid the same coin, merged either way round, count the smaller balance (${v1} and ${v2}: ${m.balance()}), not both copies' balances added (${v1 + v2})`)
  ok(m.unsettled().includes(p1.id) && m.unsettled().includes(p2.id), 'until the network decides, Settle sends both, and the network takes one')
  m.settled.add(p1.id)
  const s1 = m.standing()
  ok(s1.doubt.length === 0 && s1.beaten.has(p2.id) && s1.beaten.has(p2on.id) && m.balance() === v1 && !m.unsettled().includes(p2.id) && !m.unproven().includes(p2on.id),
    'the network took the first: the other, and the payment built on it, did not go through, are no longer sent, and the balance is the first copy\'s')
  mr.settled.add(p2.id)
  ok(mr.standing().beaten.has(p1.id) && !mr.standing().beaten.has(p2on.id) && mr.balance() === v2, 'the network took the second: the first did not go through, and the payment built on the second stands')
  const mined = both(c1, c2)
  mined.store.txs.get(p1.id).bump = { blockHeight: 1 }
  ok(mined.standing().beaten.has(p2.id) && mined.balance() === v1, 'a payment in a block wins over one only sent')
}
done()
