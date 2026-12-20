# PausePay

**An undo window for Stellar payments.** You send money, and it waits in a sealed envelope held by the network. For the first few minutes only YOU can take it back. After that, only the RECEIVER can collect it.

## Who it is for
People who send money fast and sometimes regret it: someone who paid a "registration fee" for a fake job, or sent money because a message said "send it now". A short pause gives them time to ask a friend and cancel.

## How it works
Before sending, PausePay asks **why are you paying?** Risky reasons (a job fee, "sent by mistake", a fee to unlock a prize) get a warning and a longer suggested window, so there is time to ask someone.

PausePay uses Stellar's built-in **claimable balance**. Two rules are attached to it:

| Person | Rule | Meaning |
|---|---|---|
| Sender | `before_relative_time(N)` | can take the money back during the first N seconds |
| Receiver | `not(before_relative_time(N))` | can collect only once N seconds have passed |

At every moment exactly one of them can open it (a test proves this). No custom smart contract is used in this first version.

## Status (honest)
- Done and tested offline: the rules, input checks, countdown logic (`npm test`, 12 tests in total).
- Done and run live on Stellar testnet (20 Dec 2026): the command line (`src/cli.js`) sent, cancelled and claimed payments. Proof below.
- Done and run live on Stellar testnet (20 Dec 2026): the web page (`index.html`, `web/app.js`) with the "why are you paying?" pause check (`src/scamcheck.js`, 6 tests). Proof below.
- Not built yet: connecting a real wallet (Varial, formerly Freighter). The web page runs in **demo mode**: it makes two free testnet wallets in your browser so one person can play sender and receiver.
- Testnet only. Do not use real money or real secret keys.

## How to run
**Web demo (easiest):** visit https://blobis607.github.io/pausepay/ , or run it yourself: `npm install` then `npm start`, and open the address it prints. (Opening `index.html` by double-click does not work, because browsers block JavaScript modules from files.)

1. Click **Create demo wallets**.
2. Pick a reason (try "A fee to get a job") and read the pause check.
3. Choose **1 minute (quick demo)** and press **Send with undo window**.
4. Press **Claim (receiver)** at once: the network refuses. Press **Cancel (sender)**: the money comes back.
5. Send again, wait for the timer, then **Claim (receiver)** works. Every step has a "see proof" link.

No build step: the page loads `web/app.js`, which uses the same `src/lib.js` and `src/scamcheck.js` as the tests and the command line.

**Command line:**
```
npm install
npm test
npm run pausepay -- setup            # makes 2 free testnet wallets
npm run pausepay -- send 5 120       # send 5 XLM with a 120-second undo window
npm run pausepay -- status
npm run pausepay -- cancel           # sender, inside the window
npm run pausepay -- claim            # receiver, after the window
```
Requires Node 22.12 or newer (the Stellar SDK needs it).

## Proof on Stellar testnet
Run on 20 Dec 2026 (times UTC). Each link opens the record on stellar.expert, which also prints the rule in plain words.

| Step | Time | What it shows | Transaction |
|---|---|---|---|
| 1. Send, 2-minute window | 08:34:31 | 5 XLM "claimable by sender before 2 minutes, by receiver after 2 minutes" | [6b08d29c...b09a01](https://stellar.expert/explorer/testnet/tx/6b08d29c43bf5b8d09112189d9406c658e397c7da9bd73338133a55543b09a01) |
| 2. Cancel by sender | 08:35:11 | Sender took the money back 40 seconds in, inside the window | [e34da311...5b81e](https://stellar.expert/explorer/testnet/tx/e34da31121825ba203638cb6795c0f195709732be36d74e0eb7336b025f5b81e) |
| 3. Send, 1-minute window | 08:37:11 | 5 XLM "claimable by sender before 1 minute, by receiver after 1 minute" | [1ccd3135...4e41b](https://stellar.expert/explorer/testnet/tx/1ccd313575bc7dc24d5cf00a563b7c4abb340bd7ac4f5b8c6013048dbde4e41b) |
| 4. Claim by receiver | 08:42:11 | Receiver collected after the window closed | [4841c885...fe50](https://stellar.expert/explorer/testnet/tx/4841c8856e2aa0ab479b6704fd300b732ebcc45e5758246e36a4f6c7b353fe50) |

Web demo on the live site (https://blobis607.github.io/pausepay/), 20 Dec 2026:

| Step | What it shows | Transaction |
|---|---|---|
| Send, 1-minute window, reason "a fee to get a job" | pause check warned; money held by the network | [5db91aa4...9215](https://stellar.expert/explorer/testnet/tx/5db91aa45dca1f85279e818f4f2b63eb4a6b6b231768f0a0c11abf61cd6d9215) |
| Early claim by receiver | refused by the network (no hash) | - |
| Cancel by sender | money back to the sender | [5fe02d2c...8ac0](https://stellar.expert/explorer/testnet/tx/5fe02d2c0b704cef4a1784b44f897e8b0b28c9f7834a33b5350c6d34b0c08ac0) |

Also observed in the terminal (no hash, because the network refused it): when the receiver tried to claim inside the 1-minute window, Stellar answered `op_cannot_claim`.

## Limits
- The pause check is advice, not proof. It cannot tell for sure whether a payment is a scam.
- Demo mode keeps test keys in the browser's storage. That is fine for free test coins and never acceptable for real money; a real version must use the person's own wallet.
- It protects the sender only if they notice in time, and it delays the receiver.
- Stellar measures time from the ledger that created the payment, so the exact boundary can differ from a wall clock by a few seconds.

## License
Apache-2.0. See LICENSE.
