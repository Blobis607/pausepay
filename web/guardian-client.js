// Talks to the PausePay Guardian contract on Stellar testnet from the browser.
// Same steps as scripts/guardian-demo.js: build, simulate, sign, send, wait.

import {
  Address, Asset, BASE_FEE, Contract, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative,
} from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT = "https://friendbot.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const XLM_TOKEN = Asset.native().contractId(PASSPHRASE);
export const server = new rpc.Server(RPC_URL);

const u64 = (n) => nativeToScVal(n, { type: "u64" });
const who = (pub) => new Address(pub).toScVal();

// Plain-language names for the contract's error numbers (see contracts/guardian/src/lib.rs).
export const ERROR_TEXT = {
  1: "The amount must be more than 0.",
  2: "The undo window must be between 30 seconds and 7 days.",
  3: "You can't send money to yourself.",
  4: "The guardian must be someone other than the sender and the receiver.",
  5: "That payment doesn't exist.",
  6: "Not allowed: this payment is frozen or already finished.",
  7: "Too late: the undo window is over.",
  8: "Not yet: the undo window is still open.",
  9: "This payment has no guardian.",
  10: "This payment isn't frozen.",
  11: "The 7-day hold isn't over yet.",
  12: "This payment is already finished.",
};

export function explainError(err) {
  const m = String(err?.message || err).match(/Error\(Contract, #(\d+)\)/);
  if (m) return `The contract refused: ${ERROR_TEXT[m[1]] || "error " + m[1]}`;
  return String(err?.message || err);
}

export async function fund(pub) {
  const r = await fetch(`${FRIENDBOT}?addr=${encodeURIComponent(pub)}`);
  if (!r.ok) throw new Error(`Friendbot answered ${r.status}. Try again in a minute.`);
}

async function submit(keypair, contractId, method, args) {
  const account = await server.getAccount(keypair.publicKey());
  let tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  tx = await server.prepareTransaction(tx); // runs a simulation first; throws if the contract would refuse
  tx.sign(keypair);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("The network rejected the transaction.");
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`Transaction ended as ${res.status}.`);
  return { hash: sent.hash, value: res.returnValue ? scValToNative(res.returnValue) : null };
}

export const guardian = {
  send: (kp, contractId, { to, amountStroops, window, guardianPub }) =>
    submit(kp, contractId, "send", [
      who(kp.publicKey()), who(to), new Address(XLM_TOKEN).toScVal(),
      nativeToScVal(BigInt(amountStroops), { type: "i128" }), u64(window),
      guardianPub ? who(guardianPub) : nativeToScVal(null),
    ]),
  cancel: (kp, contractId, id) => submit(kp, contractId, "cancel", [u64(id)]),
  freeze: (kp, contractId, id) => submit(kp, contractId, "freeze", [u64(id)]),
  release: (kp, contractId, id) => submit(kp, contractId, "release", [u64(id)]),
  claim: (kp, contractId, id) => submit(kp, contractId, "claim", [u64(id)]),
};

// Read a payment without sending anything.
export async function readPayment(viewerPub, contractId, id) {
  const account = await server.getAccount(viewerPub);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call("get", u64(id)))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(explainError(sim.error));
  return scValToNative(sim.result.retval);
}

export async function xlmBalance(pub) {
  const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${pub}`);
  if (!r.ok) return "?";
  const a = await r.json();
  const n = a.balances.find((b) => b.asset_type === "native");
  return n ? Number(n.balance).toFixed(2) : "0";
}
