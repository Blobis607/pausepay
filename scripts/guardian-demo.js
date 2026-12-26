// PausePay Guardian: deploy the contract to Stellar TESTNET and act out the story.
//
//   node scripts/guardian-demo.js path/to/pausepay_guardian.wasm
//   CONTRACT_ID=C... node scripts/guardian-demo.js          (reuse an existing deployment)
//
// It makes 3 free testnet accounts (Gran = sender, Stranger = receiver, Daughter = guardian),
// deploys the contract, then runs three stories and saves every transaction link to
// proof/guardian-testnet.md and proof/guardian-testnet.json.
// Testnet coins are free and worth nothing. No secrets are saved.

import fs from "node:fs";
import {
  Asset, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder,
  nativeToScVal, scValToNative, rpc, Address,
} from "@stellar/stellar-sdk";

const RPC_URL = process.env.RPC_URL || "https://soroban-testnet.stellar.org";
const FRIENDBOT = "https://friendbot.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const XLM = Asset.native().contractId(PASSPHRASE); // the XLM token contract on testnet
const server = new rpc.Server(RPC_URL);
const log = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const txLink = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const stroops = (xlm) => BigInt(Math.round(xlm * 1e7)); // XLM has 7 decimals

function note(step, detail, hash = null) {
  log.push({ step, detail, hash, link: hash ? txLink(hash) : null, at: new Date().toISOString() });
  console.log(`${hash ? "OK  " : "--  "}${step}: ${detail}${hash ? `\n    ${txLink(hash)}` : ""}`);
}

async function fund(kp) {
  const r = await fetch(`${FRIENDBOT}?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`Friendbot failed (${r.status}) for ${kp.publicKey()}`);
}

// Build, simulate, sign and send one operation; wait for the result.
async function submit(kp, op) {
  const account = await server.getAccount(kp.publicKey());
  let tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(op).setTimeout(60).build();
  tx = await server.prepareTransaction(tx); // simulates; throws if the contract would refuse
  tx.sign(kp);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`transaction ${sent.hash} ended as ${res.status}`);
  return { hash: sent.hash, value: res.returnValue ? scValToNative(res.returnValue) : null };
}

// Ask the contract without sending anything (used to show refusals and read state).
async function ask(kp, contractId, method, args) {
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) return { refused: true, error: sim.error };
  return { refused: false, value: sim.result?.retval ? scValToNative(sim.result.retval) : null };
}

const addr = (kp) => new Address(kp.publicKey()).toScVal();
const u64 = (n) => nativeToScVal(n, { type: "u64" });
const call = (contractId, method, ...args) => new Contract(contractId).call(method, ...args);
const errCode = (e) => (String(e).match(/Error\(Contract, #(\d+)\)/) || [])[1];
const ERRORS = { 6: "NotWaiting", 7: "WindowOver", 8: "StillInWindow", 10: "NotFrozen", 12: "AlreadyFinished" };

async function sendPayment(contractId, gran, stranger, daughter, xlm, window) {
  const r = await submit(gran, call(contractId, "send",
    addr(gran), addr(stranger), new Address(XLM).toScVal(),
    nativeToScVal(stroops(xlm), { type: "i128" }), u64(window),
    daughter ? addr(daughter) : nativeToScVal(null)));
  return r;
}

async function claimWhenOpen(contractId, stranger, id, label) {
  for (let i = 0; i < 12; i++) {
    const check = await ask(stranger, contractId, "claim", [u64(id)]);
    if (!check.refused) {
      const r = await submit(stranger, call(contractId, "claim", u64(id)));
      note(label, `receiver collected payment #${id}`, r.hash);
      return;
    }
    await sleep(5000); // the ledger clock has not reached the unlock time yet
  }
  throw new Error(`payment #${id} never became claimable`);
}

async function main() {
  const wasmPath = process.argv[2];
  let contractId = process.env.CONTRACT_ID;
  const gran = Keypair.random(), stranger = Keypair.random(), daughter = Keypair.random();
  console.log("Funding 3 free testnet accounts (Gran, Stranger, Daughter)...");
  await Promise.all([fund(gran), fund(stranger), fund(daughter)]);
  note("Accounts", `Gran ${gran.publicKey()} · Stranger ${stranger.publicKey()} · Daughter (guardian) ${daughter.publicKey()}`);

  if (!contractId) {
    if (!wasmPath) throw new Error("Give the path to pausepay_guardian.wasm, or set CONTRACT_ID.");
    const wasm = fs.readFileSync(wasmPath);
    const up = await submit(gran, Operation.uploadContractWasm({ wasm }));
    note("Upload contract code", `${wasm.length} bytes`, up.hash);
    const { createHash } = await import("node:crypto");
    const wasmHash = createHash("sha256").update(wasm).digest();
    const made = await submit(gran, Operation.createCustomContract({
      address: new Address(gran.publicKey()), wasmHash, salt: Buffer.from(Keypair.random().rawPublicKey()),
    }));
    contractId = String(made.value); // the new contract's address, e.g. "C..."
    note("Create contract", `contract ${contractId} (wasm sha256 ${wasmHash.toString("hex")})`, made.hash);
  } else {
    note("Reuse contract", contractId);
  }

  // Story 1: the guardian stops a scam.
  console.log("\nStory 1: 'This is your bank, move your savings now.' Daughter freezes it, Gran takes it back.");
  const s1 = await sendPayment(contractId, gran, stranger, daughter, 50, 300);
  note("1. Gran sends 50 XLM, 5-minute undo window, Daughter as guardian", `payment #${s1.value}`, s1.hash);
  const f1 = await submit(daughter, call(contractId, "freeze", u64(s1.value)));
  note("1. Daughter freezes it", `payment #${s1.value} frozen`, f1.hash);
  const early = await ask(stranger, contractId, "claim", [u64(s1.value)]);
  note("1. Stranger tries to collect", early.refused
    ? `refused by the contract (${ERRORS[errCode(early.error)] || "error " + errCode(early.error)}), checked by simulation, nothing sent`
    : "UNEXPECTED: claim would have succeeded");
  if (!early.refused) throw new Error("claim on a frozen payment should be refused");
  const c1 = await submit(gran, call(contractId, "cancel", u64(s1.value)));
  note("1. Gran cancels: money back to Gran", `payment #${s1.value} cancelled`, c1.hash);

  // Story 2: a false alarm. Guardian freezes, checks, releases; receiver collects after the window.
  console.log("\nStory 2: a real payment. Daughter checks, releases it, the receiver collects.");
  const s2 = await sendPayment(contractId, gran, stranger, daughter, 20, 30);
  note("2. Gran sends 20 XLM, 30-second window, Daughter as guardian", `payment #${s2.value}`, s2.hash);
  const f2 = await submit(daughter, call(contractId, "freeze", u64(s2.value)));
  note("2. Daughter freezes it to check", `payment #${s2.value} frozen`, f2.hash);
  const r2 = await submit(daughter, call(contractId, "release", u64(s2.value)));
  note("2. Daughter releases it (it was genuine)", `payment #${s2.value} released`, r2.hash);
  await sleep(31000);
  await claimWhenOpen(contractId, stranger, s2.value, "2. Receiver collects after the window");

  // Story 3: no guardian, plain undo window that nobody used.
  console.log("\nStory 3: no guardian. Nobody cancels, so the receiver collects after the window.");
  const s3 = await sendPayment(contractId, gran, stranger, null, 5, 30);
  note("3. Gran sends 5 XLM, 30-second window, no guardian", `payment #${s3.value}`, s3.hash);
  const g3 = await ask(daughter, contractId, "freeze", [u64(s3.value)]);
  note("3. Someone tries to freeze it", g3.refused ? "refused: this payment has no guardian" : "UNEXPECTED: freeze allowed");
  await sleep(31000);
  await claimWhenOpen(contractId, stranger, s3.value, "3. Receiver collects after the window");

  const out = { network: "testnet", contractId, rpc: RPC_URL, ranAt: new Date().toISOString(), steps: log };
  fs.mkdirSync("proof", { recursive: true });
  fs.writeFileSync("proof/guardian-testnet.json", JSON.stringify(out, null, 2) + "\n");
  const md = [
    "# PausePay Guardian on Stellar testnet",
    "",
    `Contract: \`${contractId}\` ([open on stellar.expert](https://stellar.expert/explorer/testnet/contract/${contractId}))`,
    `Run: ${out.ranAt} (generated by \`scripts/guardian-demo.js\`)`,
    "",
    "| Step | What happened | Proof |",
    "|---|---|---|",
    ...log.map((s) => `| ${s.step} | ${s.detail} | ${s.link ? `[transaction](${s.link})` : "-"} |`),
    "",
  ].join("\n");
  fs.writeFileSync("proof/guardian-testnet.md", md);
  console.log(`\nDone. Contract ${contractId}. Proof saved to proof/guardian-testnet.md`);
}

main().catch((e) => {
  console.error("FAILED:", e?.message || e);
  process.exit(1);
});
