# PrepSV

Cash for when the network is down.

**Development in progress.** Tested in desktop Chromium and Firefox; not yet on real phones.

PrepSV is a BSV wallet in one HTML file. It runs only on your device, opened from its storage, with no website and
no account. Its coins wait on a USB-C drive until you need them, and in an emergency you pay face to face: the
payer's phone shows the payment as moving QR codes, the payee's camera reads it and checks it on the spot, and either
side sends it to the network once the network is back.

## Get it, and check it

Download `prepsv.html` and `prepsv.html.sha256`. The fingerprint in the `.sha256` file must match the file's
SHA-256. PrepSV can check a copy itself: **Check a copy of PrepSV** shows any file's fingerprint. Never type your
words into a copy you have not checked.

## How it works

| | |
|---|---|
| **Make a wallet** | Under **Set up PrepSV cold storage wallet**, on a device in flight mode. PrepSV shows 12 words; you write them down and type them back. No wallet exists until all 12 match. A passphrase is optional, and strongly advised |
| **Fund it** | Send coins to its address from any wallet. On an online device, give the address to **Make coins spendable offline**: as soon as the payment is in a block, it saves the coins with their proof to a file, and keeps counting to 6 confirmations. Copy it to the drive |
| **In an emergency** | Copy PrepSV and the coins' file to your phone, open your wallet with its 12 words, and tap **Load offline coins** |
| **A new emergency wallet** | On a phone with no wallet kept, **OPEN EMERGENCY WALLET** offers **Make a new wallet** as well as opening one. The same 12 words, typed back, and the passphrase; then it opens straight away, ready to be paid |
| **Backups** | After every payment, sent or received, PrepSV asks you to save a backup. **Load offline coins** takes the newest backup as well as a coins file, and says if a backup is older than the wallet. If the same coins were paid from two copies of a wallet, PrepSV says so and counts the smaller balance until the network takes one. A payment that uses coins already paid to you is refused, and the payer can mark it **They did not receive it** |
| **Kept** | A wallet you open stays on the device: after a refresh, in another tab, or with the phone switched off and on, it opens again by itself, with what it holds. One with a passphrase asks for the passphrase instead of the words. **Close the wallet** keeps it, and **Open** lists the wallets kept |
| **Pay** | The payee asks for an amount and shows a QR code. You scan it, or type or paste their address and the amount, and show the payment. The payee scans it and sees ✓ Received. Where the browser will not give PrepSV the camera, the phone's camera app films the codes instead |
| **Settle** | When the network is back, **Settle** sends every payment, oldest first, and fetches their proofs |
| **Online** | An open wallet with a connection shows what the network holds for its address, payments not yet in a block included, and fetches their proofs |

Every payment carries its coins' history back to coins that are in a block, with their Merkle proofs and block
headers, so a payee needs nothing in advance. No offline check can show that a coin was not also paid to someone
else: trust stays with the people, as with an IOU, and a coin paid twice leaves the payer's own signatures as
evidence.

PrepSV's wallets are standard BIP-39 wallets at `m/44'/236'/0'/0/0`, so any wallet using that path can open one from
its 12 words. **Save my key** writes its key (WIF) to a file, which PrepSV, or any wallet that takes a WIF, opens
too.

## The code

`prepsv.html` is the source: the file in this repository is the file that runs. Its notes are in `notes/prepsv.md`.

```
git config core.hooksPath tools/hooks    once per clone: each commit then refreshes the file's policy and fingerprint
node test/run.mjs                        every test (Chromium and Firefox for the browser test)
node tools/pharlap2.mjs --write          copy the code PrepSV shares with Phar Lap 2 again
```

`phone-check.html` shows what a phone lets a page opened from its storage do: the camera, storage, files, network.

## Licence

Apache License 2.0. Third-party parts and their licences are listed in `NOTICE`.
