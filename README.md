# PausePay Guardian

**A second pair of eyes for risky payments, on Stellar.**

Scammers rarely hack anyone now. They *persuade* people to send the money themselves: a fake bank "fraud team", a romance, a too-good investment. Once the money is sent, it's gone.

PausePay gives every risky payment an **undo window** and an optional **guardian**: a trusted family member or friend who can **freeze** a suspicious payment before the receiver can collect it. The guardian has a brake pedal, not a steering wheel: they can stop a payment, but they can **never** take the money.

**Try it (testnet):** https://blobis607.github.io/pausepay/
**Demo video (1:36):** https://youtu.be/GzxD2M4AhYM
**Contract (testnet):** [`CAAHZFFY4MVJNQXMUDZCDFFMAZLPXBB35U5S2H4KTJNMT6HORRZFGFAA`](https://stellar.expert/explorer/testnet/contract/CAAHZFFY4MVJNQXMUDZCDFFMAZLPXBB35U5S2H4KTJNMT6HORRZFGFAA)
**Proof of every step:** [proof/guardian-testnet.md](proof/guardian-testnet.md)

## Why it matters
- In the UK, losses to *authorised push payment* scams (where victims are tricked into sending money) rose 22% to £316m in the first half of 2026 (UK Finance, Half Year Fraud Report 2026).
- In the US, crypto-related fraud losses reported to the FBI reached a record $11.4bn in 2025, and people over 60 lost about $4.4bn of it (FBI IC3 2025 report).
- Banks add friction and reimbursements. Most crypto wallets offer nothing once you press Send.

## Who it's for
Families who want to protect an older parent, a teenager or anyone new to digital money, and the people themselves, who want a few minutes to ask someone before a payment becomes final.

## How it works
1. **Story check.** Before sending, the app asks *"Why are you paying?"* Risky reasons (a "safe account" request from your "bank", an investment promising big returns, someone you met online, a fee to unlock a prize or job, "I sent you money by mistake") get a plain-language warning and a longer suggested window. Pressure words like "now", "safe", "gift card" raise the warning.
2. **Send into the contract.** The money is held by the PausePay Guardian smart contract, not by the receiver and not by us.
3. **Undo window.** The sender can cancel. The guardian (if chosen) can **freeze**. The receiver must wait.
4. **Frozen?** Only two things can happen: the sender takes it back, or the guardian releases it. If neither happens within 7 days, anyone can trigger the return, and the money can only go back to the sender. Nothing gets stuck, and the guardian never touches the funds.
5. **After the window**, if nobody stopped it, the receiver collects.

| Action | Who can do it | When |
|---|---|---|
| `send` | sender | any time |
| `cancel` | sender | inside the window, or any time while frozen |
| `freeze` | guardian only | inside the window |
| `release` | guardian only | while frozen |
| `claim` | receiver only | after the window, if not frozen or cancelled |
| `return_frozen` | anyone (money goes to the sender only) | 7 days after a freeze |

## What's in the repo
| Path | What it is |
|---|---|
| `contracts/guardian/` | The Soroban smart contract (Rust) and its 16 tests |
| `scripts/guardian-demo.js` | Deploys the contract to testnet and acts out three stories, saving every transaction link to `proof/` |
| `index.html`, `web/guardian-*.js` | The Guardian web app (sender, guardian and receiver views) |
| `src/scamcheck.js` | The "Why are you paying?" story check, with tests |
| `classic.html`, `src/lib.js`, `src/cli.js` | **Simple undo**: the first version of PausePay, an undo window using Stellar's built-in claimable balances with no contract |
| `.github/workflows/` | Tests on every change; a one-click testnet deploy-and-demo |

## Proof on Stellar testnet
The deploy workflow ran on 26 Dec 2026 and recorded these transactions (full table in [proof/guardian-testnet.md](proof/guardian-testnet.md)):

| Story | Step | Transaction |
|---|---|---|
| 1. Scam stopped | Gran sends 50 XLM, Daughter as guardian | [29cbee87…3f08](https://stellar.expert/explorer/testnet/tx/29cbee8758f07bfe2f7213270e7731a635ca30b64d04d5e4744c7dccd9863f08) |
| | Daughter freezes it | [b83a0e56…0bd4](https://stellar.expert/explorer/testnet/tx/b83a0e5617d98554f0f39771c584bc8023b4b73ff820173353ebbbe1f7670bd4) |
| | Stranger tries to collect | refused by the contract (checked by simulation, nothing sent) |
| | Gran cancels, money back to Gran | [536ba7b3…5553](https://stellar.expert/explorer/testnet/tx/536ba7b3e5208e9036f1f85a5d5770c6d8ce05ccd6b79857103271c438805553) |
| 2. False alarm | Gran sends 20 XLM | [353bc784…f196](https://stellar.expert/explorer/testnet/tx/353bc7845ae6ae37339fe34d266ad8a59197b3eafb4ea60f7d3dee2e43a0f196) |
| | Daughter freezes, then releases | [13cf684f…cd6b](https://stellar.expert/explorer/testnet/tx/13cf684f9c19b13fd327bd38d45b7c2b6a4f4f9dd151369b27d68430ef8ecd6b), [897f8f0c…ff3b](https://stellar.expert/explorer/testnet/tx/897f8f0c26740fd963ac64f0f457370686dcde0df7f8c44bc6ec5b06b5ceff3b) |
| | Receiver collects after the window | [5712c54e…44a7](https://stellar.expert/explorer/testnet/tx/5712c54e8c16a74e9cfecbd49ef14adc7452d79e924af1444f90c29c01e844a7) |
| 3. No guardian | Gran sends 5 XLM; a freeze attempt is refused | [a0c9523f…38a2](https://stellar.expert/explorer/testnet/tx/a0c9523f21892d04ab5ced8ec81df1dd24ee2152de2f01fb06334ef4f68f38a2) |
| | Receiver collects after the window | [755c87cc…c74a](https://stellar.expert/explorer/testnet/tx/755c87cc44df04e7f749ff88d429d471370382d3d917127f66cce28abe5bc74a) |

The **Simple undo** version (claimable balances) was verified on testnet on 20 Dec 2026: send [6b08d29c…9a01](https://stellar.expert/explorer/testnet/tx/6b08d29c43bf5b8d09112189d9406c658e397c7da9bd73338133a55543b09a01), cancel [e34da311…b81e](https://stellar.expert/explorer/testnet/tx/e34da31121825ba203638cb6795c0f195709732be36d74e0eb7336b025f5b81e), send [1ccd3135…e41b](https://stellar.expert/explorer/testnet/tx/1ccd313575bc7dc24d5cf00a563b7c4abb340bd7ac4f5b8c6013048dbde4e41b), claim [4841c885…fe50](https://stellar.expert/explorer/testnet/tx/4841c8856e2aa0ab479b6704fd300b732ebcc45e5758246e36a4f6c7b353fe50).

## How to run
**Easiest:** open https://blobis607.github.io/pausepay/, click **Create the demo family**, pick *"My bank, the police or the government told me to move money"*, choose **1 minute**, send, then press **Freeze** (Daughter), **Collect** (Stranger, refused) and **Undo** (Gran).

**Locally** (Node 22.12+):
```
npm install
npm test          # 14 tests: claimable-balance rules + story check
npm start         # serves the site; open the address it prints
```

**Contract** (Rust + [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli) v30+):
```
cd contracts/guardian
cargo test               # 16 tests
stellar contract build   # builds target/wasm32v1-none/release/pausepay_guardian.wasm
cd ../..
node scripts/guardian-demo.js contracts/guardian/target/wasm32v1-none/release/pausepay_guardian.wasm
```
Or on GitHub: **Actions → guardian-testnet-demo → Run workflow** builds, deploys and records fresh proof.

No environment variables or secrets are needed. Everything uses free testnet accounts from Friendbot.

## Honest limits
- **Demo mode:** the web app creates the three family wallets in your browser so one person can play every role. Keys are kept in browser storage, which is fine for free test coins and never acceptable for real money. A real version needs each person's own wallet.
- **Guardian alerts are not built yet.** In the demo, the guardian acts from the same page. A real product needs a notification (push, SMS or email) to the guardian when a risky payment is sent.
- **Testnet only, not audited.** Do not use with real funds.
- **XLM in the demo.** The contract accepts any Stellar token (for example USDC); the web app currently sends XLM.
- The story check is advice, not proof that a payment is safe or a scam. It also only helps if the sender, or their guardian, acts within the window, and it delays the receiver.
- Stellar measures the window by ledger time, so the on-screen countdown can be a few seconds off.

## What's next
Guardian alerts; each person's own wallet (Varial / passkeys); USDC in the app; guardian rules set once ("hold anything over $200 to a new receiver"); pilots with families and community groups.

## License
Apache-2.0. See LICENSE.

## Credits
Built by Blessing Idolor (solo) during Stellar Hacks: Full Orbit, 20 to 29 Dec 2026, with help from Claude (AI) for code and research.
