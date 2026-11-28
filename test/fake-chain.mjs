// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * A made-up chain for the tests, answered the way WhatsOnChain answers: blocks of given transactions, each with a
 * Merkle path and a header with proof of work at the easiest target; a pool of transactions not yet in a block; and
 * the GET paths PrepSV reads (an address's history, a transaction's BEEF or hex, a block's header by height, the
 * chain's height, which `opts.tip` can raise to stand for later blocks).
 */
import { createHash } from 'node:crypto'

const dsha = b => new Uint8Array(createHash('sha256').update(createHash('sha256').update(b).digest()).digest())
const hexr = b => Buffer.from(b).reverse().toString('hex')
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b))

export function fakeChain(P) {
  const chain = new Map(), blocks = new Map(), pool = new Map()
  const opts = { pageSize: 1000, poolBeef: true, onBeef: () => {}, tip: 0 }

  function mine(raws, height) {
    const ids = raws.map(dsha)
    let row = [...ids], levels = []
    while (row.length > 1) {
      if (row.length % 2) row.push(row[row.length - 1])
      levels.push(new Map(row.map((h, i) => [i, { flags: 0, hash: h }])))
      const next = []
      for (let i = 0; i < row.length; i += 2) next.push(dsha(Buffer.concat([row[i], row[i + 1]])))
      row = next
    }
    if (!levels.length) { const sib = dsha(Buffer.from('sibling' + height)); levels.push(new Map([[0, { flags: 0, hash: ids[0] }], [1, { flags: 0, hash: sib }]])); row = [dsha(Buffer.concat([ids[0], sib]))] }
    const bump = { blockHeight: height, treeHeight: levels.length, levels }
    const h = new Uint8Array(80)
    h.set([1, 0, 0, 0], 0); h.set(row[0], 36); h.set([0x00, 0x30, 0x6e, 0x69], 68); h.set([0xff, 0xff, 0x7f, 0x20], 72)
    for (let n = 0; ; n++) { new DataView(h.buffer).setUint32(76, n, true); if (P.hasWork(P.readHeader(h))) break }
    blocks.set(height, h)
    raws.forEach((raw, i) => { const id = P.idOf(raw); chain.set(id, { raw, bump: P.pathOnly(bump, ids[i]) }); pool.delete(id) })
  }

  const fields = (h, height) => {
    const dv = new DataView(h.buffer, h.byteOffset)
    return { hash: hexr(dsha(h)), height, version: dv.getUint32(0, true), previousblockhash: hexr(h.subarray(4, 36)),
      merkleroot: hexr(h.subarray(36, 68)), time: dv.getUint32(68, true), bits: hexr(h.subarray(72, 76)), nonce: dv.getUint32(76, true) }
  }

  const rawOf = id => chain.get(id)?.raw ?? pool.get(id) ?? null
  const involves = (raw, script) => {
    const tx = P.Tx.parse(raw)
    if (tx.outputs.some(o => same(o.script, script))) return true
    return tx.inputs.some(i => { const p = rawOf(hexr(i.txid)); return p && same(P.Tx.parse(p).outputs[i.vout]?.script ?? [], script) })
  }

  function beefOf(id) {
    const bumps = [], txs = [], seen = new Set()
    const add = id => {
      if (seen.has(id)) return
      seen.add(id)
      const e = chain.get(id)
      if (e) { bumps.push(e.bump); txs.push({ raw: e.raw, bump: bumps.length - 1 }); return }
      const raw = pool.get(id)
      if (!raw) return
      for (const i of P.Tx.parse(raw).inputs) add(hexr(i.txid))
      txs.push({ raw, bump: null })
    }
    add(id)
    return P.writeBeef({ bumps, txs })
  }

  function woc(path, query = new URLSearchParams()) {
    const json = body => ({ code: 200, body: JSON.stringify(body) })
    let m
    if ((m = /\/address\/([1-9A-HJ-NP-Za-km-z]+)\/confirmed\/history$/.exec(path))) {
      const script = P.scriptForAddress(m[1])
      const rows = [...chain].filter(([, e]) => involves(e.raw, script)).map(([id, e]) => ({ tx_hash: id, height: e.bump.blockHeight }))
      const from = Number(query.get('token') ?? 0), to = from + opts.pageSize
      return json({ result: rows.slice(from, to), error: '', nextPageToken: to < rows.length ? String(to) : '' })
    }
    if ((m = /\/address\/([1-9A-HJ-NP-Za-km-z]+)\/unconfirmed\/history$/.exec(path))) {
      const script = P.scriptForAddress(m[1])
      return json({ result: [...pool].filter(([, raw]) => involves(raw, script)).map(([id]) => ({ tx_hash: id })), error: '' })
    }
    if ((m = /\/tx\/([0-9a-f]{64})\/beef$/.exec(path))) {
      opts.onBeef(m[1])
      const e = chain.get(m[1])
      if (e) return json(P.toHex(P.writeBeef({ bumps: [e.bump], txs: [{ raw: e.raw, bump: 0 }] })))
      if (pool.has(m[1]) && opts.poolBeef) return json(P.toHex(beefOf(m[1])))
      return { code: 404, body: '"not found"' }
    }
    if ((m = /\/tx\/([0-9a-f]{64})\/hex$/.exec(path))) {
      const raw = rawOf(m[1])
      return raw ? { code: 200, body: P.toHex(raw) } : { code: 404, body: '"not found"' }
    }
    if (/\/chain\/info$/.test(path)) return json({ blocks: Math.max(opts.tip, ...blocks.keys()) })
    if ((m = /\/block\/height\/(\d+)$/.exec(path))) {
      const h = blocks.get(Number(m[1]))
      return h ? json(fields(h, Number(m[1]))) : { code: 404, body: '{}' }
    }
    return { code: 404, body: '"unknown"' }
  }

  return { chain, blocks, pool, opts, mine, fields, woc }
}
