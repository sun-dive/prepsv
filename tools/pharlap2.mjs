// © 2026 sun-dive — Apache License 2.0 (see LICENSE).
/**
 * The parts of Phar Lap 2 that prepsv.html carries, and the one rule that turns each ES module into a block of the
 * core script: Phar Lap 2's own copyright line is dropped (this file is under Apache 2.0), every import becomes a
 * lookup of an earlier block, `export` is dropped, and the block returns what the module exported. Nothing else in
 * the text changes, so test/pin.mjs can check each block is Phar Lap 2's.
 *
 *   node tools/pharlap2.mjs --write     replace the copied blocks in prepsv.html with Phar Lap 2's current text
 *   PHARLAP2=…                          Phar Lap 2's folder (default ~/Documents/GitHub/PharLap2)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PHARLAP2 = process.env.PHARLAP2 ?? join(homedir(), 'Documents', 'GitHub', 'PharLap2')
export const PARTS = [
  'vendor/noble-hashes/utils.js', 'vendor/noble-hashes/_u64.js', 'vendor/noble-hashes/_md.js',
  'vendor/noble-hashes/sha2.js', 'vendor/noble-hashes/legacy.js', 'vendor/noble-hashes/hmac.js',
  'vendor/noble-hashes/pbkdf2.js',
  'impl/js/bytes.mjs', 'impl/js/secp256k1.mjs', 'impl/js/rfc6979.mjs', 'impl/js/ecdsa.mjs', 'impl/js/bip32.mjs',
  'impl/js/address.mjs', 'impl/js/data/wordlist-english.mjs', 'impl/js/bip39.mjs', 'impl/js/script.mjs',
  'impl/js/transaction.mjs', 'impl/js/coins.mjs', 'impl/js/signer.mjs', 'impl/js/chain.mjs',
  'src/qrcodegen.js', 'src/qr.js', 'src/keystore.js',
]
export const blockName = path => '$' + basename(path).replace(/\.m?js$/, '').replace(/[^A-Za-z0-9_]/g, '_')

const IMPORT = /^import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"];?\s*$/
const IMPORT_ALL = /^import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"];?\s*$/
const EXPORT_DECL = /^export\s+((?:async\s+)?function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/
const EXPORT_LIST = /^export\s*\{([^}]*)\}\s*;?\s*$/

/** One module's text as a block of the core script. */
export function toBlock(path, text) {
  const exported = []
  const all = text.split('\n')
  if (/^\/\/ © \d{4} sun-dive/.test(all[0])) all.shift()
  const lines = all.map(line => {
    let m
    if ((m = IMPORT.exec(line))) {
      const names = m[1].split(',').map(s => s.trim()).filter(Boolean).map(s => s.replace(/\s+as\s+/, ': '))
      return `const { ${names.join(', ')} } = ${blockName(m[2])}`
    }
    if ((m = IMPORT_ALL.exec(line))) return `const ${m[1]} = ${blockName(m[2])}`
    if ((m = EXPORT_LIST.exec(line))) {
      for (const s of m[1].split(',').map(s => s.trim()).filter(Boolean)) {
        const [from, as] = s.split(/\s+as\s+/)
        exported.push(as ? `${as}: ${from}` : from)
      }
      return null
    }
    if ((m = EXPORT_DECL.exec(line))) { exported.push(m[2]); return line.replace(/^export\s+/, '') }
    if (/^\s*(import|export)\b/.test(line)) throw new Error(`${path}: a form this rule does not handle: ${line}`)
    return line
  }).filter(l => l !== null)
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  return `const ${blockName(path)} = (() => {\n${lines.join('\n')}\nreturn { ${exported.join(', ')} }\n})()\n`
}

export const copied = (root = PHARLAP2) => PARTS.map(p => toBlock(p, readFileSync(join(root, p), 'utf8'))).join('')

export const START = '<script id="core">\n\'use strict\'\nconst PrepSV = (() => {\n'

/** Where the copied blocks lie in the page: from the core's opening to the end of the last block. */
export function region(page) {
  const a = page.indexOf(START)
  const last = page.indexOf(`const ${blockName(PARTS[PARTS.length - 1])} = (() => {`, a)
  const b = last < 0 ? -1 : page.indexOf('\n})()\n', last)
  if (a < 0 || b < 0) throw new Error('prepsv.html has no copied region')
  return [a + START.length, b + '\n})()\n'.length]
}

if (process.argv.includes('--write')) {
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'prepsv.html')
  const page = readFileSync(file, 'utf8')
  const [a, b] = region(page)
  writeFileSync(file, page.slice(0, a) + copied() + page.slice(b))
  console.log('prepsv.html: Phar Lap 2 blocks written')
}
