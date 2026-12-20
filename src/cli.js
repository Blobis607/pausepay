// PausePay command line (testnet only).
//
//   node src/cli.js setup                      make 2 test wallets (sender, receiver) and fund them
//   node src/cli.js send <amount> [seconds]    send with an undo window (default 120 seconds)
//   node src/cli.js status                     show the countdown and who can act now
//   node src/cli.js cancel                     SENDER takes the money back (only inside the window)
//   node src/cli.js claim                      RECEIVER collects (only after the window)
//
// Testnet coins are free and worth nothing. Keys are saved in .pausepay-state.json
// (ignored by git). NEVER put a real-money secret key in this tool.

import fs from "node:fs";
import { Horizon, Keypair } from "@stellar/stellar-sdk";
import { TESTNET, buildOpenTx, buildSendTx, paymentPhase } from "./lib.js";

const STATE_FILE = new URL("../.pausepay-state.json", import.meta.url);
const server = new Horizon.Server(TESTNET.horizonUrl);

const load = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : null);
const save = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
const need = (s) => {
  if (!s) throw new Error("Run `node src/cli.js setup` first.");
  return s;
};

async function fund(publicKey) {
  const res = await fetch(`${TESTNET.friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) throw new Error(`Friendbot said ${res.status}`);
}

async function submit(tx, keypair, label) {
  tx.sign(keypair);
  const r = await server.submitTransaction(tx);
  console.log(`${label} OK. Transaction: ${r.hash}`);
  console.log(`See it: https://stellar.expert/explorer/testnet/tx/${r.hash}`);
  return r;
}

const commands = {
  async setup() {
    const sender = Keypair.random();
    const receiver = Keypair.random();
    console.log("Funding two testnet wallets (free test coins)...");
    await fund(sender.publicKey());
    await fund(receiver.publicKey());
    save({ sender: { pub: sender.publicKey(), secret: sender.secret() }, receiver: { pub: receiver.publicKey(), secret: receiver.secret() } });
    console.log("Sender:  ", sender.publicKey());
    console.log("Receiver:", receiver.publicKey());
  },

  async send(amount, seconds = "120") {
    const st = need(load());
    if (!amount) throw new Error("Usage: send <amount> [seconds]");
    const windowSeconds = Number(seconds);
    const kp = Keypair.fromSecret(st.sender.secret);
    const account = await server.loadAccount(kp.publicKey());
    const { tx, balanceId } = buildSendTx({ senderAccount: account, receiver: st.receiver.pub, amount, windowSeconds });
    const r = await submit(tx, kp, "Send");
    save({ ...st, payment: { balanceId, windowSeconds, amount, createdAtMs: Date.now(), sendTx: r.hash } });
    console.log(`Undo window is open for about ${windowSeconds} seconds. Balance id: ${balanceId}`);
  },

  async status() {
    const st = need(load());
    if (!st.payment) return console.log("No payment yet. Run: send <amount> [seconds]");
    const p = paymentPhase(st.payment);
    console.log(p.senderCanCancel ? `UNDO OPEN: about ${p.secondsLeft}s left. Sender can cancel.` : "WINDOW CLOSED: receiver can claim now.");
  },

  async cancel() {
    const st = need(load());
    const kp = Keypair.fromSecret(st.sender.secret);
    const tx = buildOpenTx({ account: await server.loadAccount(kp.publicKey()), balanceId: st.payment.balanceId });
    await submit(tx, kp, "Cancel (money returned to sender)");
  },

  async claim() {
    const st = need(load());
    const kp = Keypair.fromSecret(st.receiver.secret);
    const tx = buildOpenTx({ account: await server.loadAccount(kp.publicKey()), balanceId: st.payment.balanceId });
    await submit(tx, kp, "Claim (money collected by receiver)");
  },
};

const [cmd, ...args] = process.argv.slice(2);
if (!commands[cmd]) {
  console.log("Commands: setup | send <amount> [seconds] | status | cancel | claim");
  process.exit(1);
}
commands[cmd](...args).catch((e) => {
  // Stellar's error body says WHY (for example: the window had already closed).
  const codes = e?.response?.data?.extras?.result_codes;
  console.error("Failed:", codes ? JSON.stringify(codes) : e.message);
  process.exit(1);
});
