# prepsv.html

The wallet is this one file. It carries no notes, so they are here.

## The three scripts

| Script | What it is |
|---|---|
| `core` | Everything that is not the page: keys, coins, BEEF, payments, the QR transport, sealing. Defines one name, `PrepSV`. `test/load.mjs` runs this text in Node |
| `jsqr` | Phar Lap 2's `jsqr.min.js`, byte for byte. Reads QR codes from camera frames where the browser has no `BarcodeDetector` |
| `screens` | The page: one `<section>` per screen, shown one at a time |

The policy in the page's `<meta>` names the three scripts and the style block by their SHA-256 and lets the page
reach only WhatsOnChain and BananaBlocks. `tools/hash.mjs` writes it, and `prepsv.html.sha256`, on every commit.

## The core: copied from Phar Lap 2

The start of `core` is Phar Lap 2's code, one block per module, in the order of `PARTS` in `tools/pharlap2.mjs`:
noble-hashes, then `impl/js` (bytes, secp256k1, rfc6979, ecdsa, bip32, address, the BIP-39 wordlist, bip39, script,
transaction, coins, signer, chain), then `src/qrcodegen.js`, `src/qr.js` and `src/keystore.js`.

Each block is the module's text with three changes and no others:
- Phar Lap 2's copyright line is dropped (this file is Apache 2.0);
- `import { a, b as c } from './x.mjs'` becomes `const { a, b: c } = $x`;
- `export` is dropped, and the block returns what the module exported.

`test/pin.mjs` rebuilds every block from Phar Lap 2 and fails if the page's differs. To take a change from Phar Lap 2:
`node tools/pharlap2.mjs --write`.

## The core: PrepSV's own

| Part | What it does |
|---|---|
| `Reader`, `rawTxAt` | Reads bytes in order; finds where a raw transaction ends inside a larger structure |
| `readBump`, `writeBump`, `bumpPath`, `pathOnly` | BRC-74 Merkle paths. `bumpPath` walks one txid up to the root, computing any sibling the path leaves out; `pathOnly` cuts a path covering many txids down to one |
| `readHeader`, `hasWork`, `headerFromFields` | The 80-byte block header: its Merkle root at bytes 36 to 67, its target from `bits`. `headerFromFields` rebuilds the bytes from WhatsOnChain's JSON and refuses them unless they hash to the block's ID |
| `readBeef`, `writeBeef` | BEEF V1 (BRC-62) and V2 (BRC-96) read; V1 written, with the Atomic prefix (BRC-95) for a payment. The subject ID is written in wire order and read in either order, since BRC-95 does not fix one |
| `writePayment`, `readPayment` | A payment: `PSV1`, the Atomic BEEF, then the 80-byte headers of its proofs' blocks. A plain Atomic BEEF from another wallet is read as a payment with no headers |
| `checkPayment` | The payee's checks, below |
| `Store` | The transactions a wallet holds, each with its proof once mined, and block headers by Merkle root. `history` lists a transaction's unmined ancestry, parents first; `atomic` writes it as a payment |
| `Wallet` | One seed's wallet: its coins are the outputs to its address that no held transaction spends. `pay` selects coins at 100 sat/KB (`coins.select`), signs (`Signer.signP2PKH`) and returns the payment. `receive` checks and keeps one. `refresh` takes what the network holds for its address, below. `standing` works out what counts when two of its transactions spend the same coin (below). `merge` takes in another copy's records: they only grow (a transaction, then its proof; log entries; settled, disputed, conflicts), so the union loses nothing and is the same from either side |
| `keysFor`, `seal`, `unseal` | Storage, below |
| `lockWif`, `unlockWif`, `isLocked` | A key kept under a passphrase: AES-GCM under PBKDF2-SHA256 of the passphrase (NFKD, as BIP-39 reads it), `PASS_ROUNDS` = 600,000, a fresh 16-byte salt each time. Written `passphrase:` then salt, IV and ciphertext in hex. A wrong passphrase fails the AES-GCM check and says so |
| `loadSecret`, `saveSecret` | Phar Lap 2's `src/keystore.js`: a secret sealed under a non-extractable AES-GCM key kept beside it in IndexedDB, read back after every save |
| `checkFunding`, `fetchProof`, `relayBroadcast` | `checkFunding` reads an address's payments and the chain's height, fetches each payment's proof once it is in a block, and re-checks that block's header until it has `FINAL` = 6 confirmations, so a replaced block is noticed. Its coins file holds every payment in a block, with proofs and headers, and any payment from the address not yet in a block that spends only those; a coin any of them spends is not counted. `relayBroadcast` is Phar Lap 2's: WhatsOnChain and BananaBlocks, the first to accept wins |
| `explorers` | Phar Lap 2's `ChainHttp` (`impl/js/chain.mjs`): every request to WhatsOnChain or BananaBlocks waits its turn in one queue per explorer, 300 ms after the one before (the explorers' limit is 250), and a 429 is asked again up to three times. Every network call in PrepSV goes through it |
| `addressHistory`, `fetchSpv` | An address's transactions, in a block or not, read as Phar Lap 2's `getFullAddressHistory` reads them: every page of the confirmed history, then the unconfirmed. `fetchSpv` takes a transaction's BEEF, or its hex where WhatsOnChain gives no BEEF, and keeps fetching until every transaction not in a block has its parents, stopping at 50; each proof must match its block's header |
| `AgEncoder`, `AgDecoder`, `crc32`, `blocksForPart` | BRC-141, from its specification. The decoder follows §7 and §8: it locks onto one session, switches only after three parts of another in a row, pins the block size, peels coded parts, bounds what it buffers, and emits nothing until the CRC-32 of the whole matches |
| `readRequest`, `requestText`, `satsOf` | The request QR: `bitcoin:<address>?amount=<BSV>`, Phar Lap 2's `bsvPaymentUri`. Amounts become sats by their digits, never by floating point |

## What the payee checks

The payee holds nothing in advance, so everything comes from the payment:
- every transaction is carried whole, none is 64 bytes, none appears twice;
- the subject is there, every transaction is in its history, and parents come before children;
- a mined transaction's proof hashes to the Merkle root of a block header the payment carries, and that header has
  its proof of work;
- an unmined transaction has no lock time and final sequences; each input spends a plain-address coin the payment
  carries, signed `SIGHASH_ALL | FORKID` by the key that coin pays, and checked with `Signer.verifyInput`; it pays
  out no more than it takes in;
- the subject pays this wallet's address at least the amount asked;
- no coin it spends is spent by a different transaction this wallet already holds, in a block or not. A payment that
  fails this is refused and nothing from it is kept: it is most likely a payer's out-of-date copy, and the message says
  so and asks them to try again. Wallets that kept such a payment as evidence before this rule still show it.

What no offline check can show: that a coin was not also paid to someone else, or that a proof's block is in the
longest chain. Settling, once online, finds both.

## Storage

Every page opened from a file shares one storage: another HTML file opened later, from any folder, reads PrepSV's
(measured, desktop Chromium and Firefox 160). So:
- a wallet's records are sealed: AES-GCM under a key derived from the wallet's private key
  (`HMAC-SHA256(key, "prepsv storage key <address>")`), filed under `HMAC-SHA256(key, "prepsv wallet id <address>")`,
  so the 12 words and the key (WIF) open the same record. Another page can delete the record but cannot read or
  change it, and the backup file is the same sealed record;
- every wallet opened is kept, so it opens again without the words: its key (never the words) under `kept:<address>`
  in Phar Lap 2's keystore. A wallet opened with a passphrase is kept under that passphrase (`lockWif`), so another
  page cannot read its key; one without is kept as Phar Lap 2 keeps its own, which another page opened from a file
  can unseal. A wallet opened from its key alone keeps a passphrase seal it already has;
- in PrepSV's own store, `kept` lists the kept wallets (address, and whether a passphrase seals it) and `open` names
  the one open now, or none. Neither holds a key. Nothing kept is ever deleted: closing a wallet only clears `open`;
- on load, PrepSV opens the `open` wallet by itself, or asks for its passphrase;
- every tab of the browser reads the same storage, so the wallet opens in each. Every change runs under one lock per
  wallet (`navigator.locks`, measured on file pages in both browsers): read what is stored, merge it in, change,
  write. So a tab pays only from coins no other tab has paid, and no tab's write drops another's. A tab coming back
  into view merges too.

## The network check

- An open wallet checks the network as it opens, every `CHECK_MS` = 3 minutes while it is open, and whenever the browser
  says it is back online; Settle checks too. So a coin spent elsewhere drops out before it can be paid offline.
  It reads the address's history and takes each transaction it does not hold, with its parents back to ones in a
  block, as an SPV wallet does: it counts at once, before it is in a block. The network has accepted it, so the
  payee's signature checks are not run on it; a payee runs them when it is paid on offline.
- Settle says a payment not yet in a block is accepted, since the network served it. Its proof comes by this check if
  it pays or spends the wallet's address, which is all the history holds; an earlier payment the coins came through
  waits for the next Settle, and is not needed once the wallet's own payment is in a block.
- A transaction it holds that is still not in a block is not fetched again until the history puts it in one; then its
  proof is added and it is counted once.
- What it finds goes into History, as received or paid (a coin spent by another copy of the wallet), and is marked as
  sent, since the network has it. No connection: the wallet says so and keeps what it holds.
- An address the network has no history for, in a wallet holding nothing, is named in red with a pointer to the
  passphrase: the same words without it, or with a mistyped one, open a different, empty wallet and no error.

## The screens

- The main menu has two parts: **OPEN EMERGENCY WALLET**, and **Set up PrepSV cold storage wallet**, whose screen lists
  its three steps in order: make the wallet, fund it, make coins spendable offline.
- Make coins spendable offline takes only the address. It checks at once, then every `WATCH_MS` = 60 s up to 6
  confirmations and every `CHECK_MS` = 3 minutes after, while the page is open, on any screen, with a line at the top
  of every other screen. The coins file is saved by itself as soon as a payment is in a block, and again only if what it
  holds changes: another payment, a replaced block, or a coin spent. A spent coin is said in red, with the new file to
  put on the drive. **Save the coins file again** is there for a browser that refused the first save.
- **Wallet Menu** and **Main Menu** sit in the header beside PrepSV. Main Menu is on every screen but home, made, pay,
  frames and scan, and always goes to the main menu; an open wallet stays open. Wallet Menu is there while a wallet is
  open, on every screen but the wallet itself and a payment or scan under way. Below 380 px the header is set a size
  smaller, so all three fit on one line from 340 px. The version is in the footer. `[hidden]` is `display: none !important`: without it, the
  page's own `button { display: block }` draws a hidden button anyway.
- The active wallet is named by its address under the header, on every screen: the open wallet ("Wallet"), or else
  the wallet last made in this page ("New wallet", its address only, never kept). With a wallet open, OPEN EMERGENCY
  WALLET goes back to it. Opening a wallet replaces a made one; making a wallet closes an open one, after a red box on
  Make a new wallet says so and offers a backup.
- **Close the wallet** sets it aside: it stays kept. The Open screen lists the wallets kept on this device, latest
  first; one tap opens one, or asks for its passphrase first.
- **OPEN EMERGENCY WALLET** on a device with no wallet kept shows **Make a new wallet** above the words; with wallets
  kept, it moves under Open from a key file. It runs the cold setup's steps (`startMake(true)`), without the
  flight-mode line, and ends in the open wallet, kept like any wallet opened (`openWith`), not on the address screen.
- **Pay** has a box for the payee's address, typed or pasted, and **Scan their request**, which fills it and the
  amount; a pasted payment link (`bitcoin:…?amount=…`) fills both too. The box starts empty: it is the payee's address,
  not the wallet's. An address carries a checksum, checked before anything is signed, so a mistyped one is refused:
  `test/core.mjs` changes each of its characters to every other and finds none accepted. Paying a typed address opens
  no camera, so a device without one can pay.
- **Backups.** A payment sent or received, made here and not seen on the network, is not backed up until a backup is
  saved after it (`Wallet.notBackedUp`, against `backedUp`, the time of the last backup, kept with the wallet; merging
  keeps the later). The wallet screen then shows a red box with **Save a backup**, and ✓ Received shows one under it.
  The file is `prepsv-backup-<first 8 of the address>-<YYYY-MM-DD-HHMM>.json`, local time; its contents stay sealed.
  **Load offline coins** takes a backup as well as a coins file, and **Restore a backup** does the same: it says when
  the backup was saved and how many payments it added, and in red when this wallet holds payments the backup does not
  (`Wallet.logDiff`). Merging adds and never removes, so an older backup loses nothing; it can only say it is older than
  this copy, not than a copy in another browser.
- **The same coins paid from two copies** (two browsers, or a device and a backup) meet when one copy's backup is
  loaded into the other, or when one copy checks the network. `Wallet.standing` groups transactions that spend the same
  coin. One in a block wins; else the only one the network accepted (Settle, or found by the network check); the rest,
  and everything built on them, did not go through: not counted, not sent again, not asked for a proof, and said in red
  on the wallet and in History. While none has won, the balance counts the choice that leaves the least, Settle sends
  them all and the network takes one, and the wallet says in red that the same coins were paid twice. Paying on from
  either side stays possible: payments go back and forth between wallets for as long as it takes to settle.
- **They did not receive it.** A payment made here, not sent to the network and not paid on from, can be cancelled from
  under its moving codes or in History, after a screen that asks first. A cancelled payment and anything built on it
  count for nothing and are never sent, so its coins count again; if the network shows it after all, it counts again.
- Make coins spendable offline is filled in with the active wallet's address, else the address being checked. The
  payments found for one address are shown only while the box holds that address.
- Making a wallet, the passphrase sits in a highlighted box, strongly advised; it stays optional.
- Every passphrase box has a Show button, and changing screen covers it again. The boxes turn off capitalising,
  correcting and spell-checking, since a phone that capitalises a shown passphrase makes a different wallet. On Open,
  the passphrase has its own bordered box under the words, saying what a missing one does.
- Making a wallet shows 12 words from 16 random bytes and makes no wallet until all 12 are typed back. The words
  leave the page when the address is shown. Those boxes never spread a paste across them: each word is typed.
- Each word box offers only the words starting with what is typed in it ("d" 112, "da" 10, "daw" 1), through the
  browser's own suggestion list, refilled as each letter is typed; an empty box offers none.
- Opening a wallet: pasting several words into a box fills the boxes from there; all 12 fill from box 1, wherever
  they are pasted. List numbers (`1.`, `2)`) and commas are dropped; more than 12 words are refused.
- The key (WIF): **Save my key** writes `prepsv-key-<address>.txt`, a line naming the address, then the WIF. Opening
  takes the first valid WIF in what is pasted or in a picked file, so another wallet's file holding only a WIF opens
  too, compressed or not. The words and a key together are refused, so it is clear which one opened the wallet.
- Scanning: the camera's frames are read with `BarcodeDetector` where the browser has it, otherwise jsQR. A request
  scan ignores codes that are not a request or an address and keeps looking. Frames are read at most `FRAME_MAX` =
  1280 px on the long side.
- When the browser refuses the page a camera, PrepSV offers the phone's camera app instead: a file input asking for
  `video/*` with `capture="environment"`, so the browser asks no permission and only receives the film. The film plays
  in the scan screen through the same reader as the live camera. A film that ends short says how much of the payment it
  held and offers Film again; the parts already read are kept for the next film. Once refused, every scan in that page
  offers the camera app straight away. Measured on Android: Brave opens a file from Downloads as `content://…` and
  refuses that page the camera with no prompt, and does not open `file://` addresses at all.
- A payment is shown as BRC-141 parts of `FRAME_BYTES` = 200 bytes, one every `FRAME_MS` = 250 ms, looping over
  nine times as many parts as it has blocks, so a payee that missed any can always complete.
- A coin file whose funding transaction is over `BIG_COIN` = 2,000 bytes says so: every payment from it carries
  that transaction.
