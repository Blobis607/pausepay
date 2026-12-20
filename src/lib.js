// PausePay core: an "undo window" for Stellar payments.
//
// Analogy: you post a cheque in a sealed envelope that the NETWORK holds.
//   - For the first N seconds only YOU can take it back (cancel).
//   - After N seconds only the RECEIVER can collect it (claim).
// Stellar calls this envelope a "claimable balance". The two rules above are
// "predicates" (conditions) attached to the people allowed to open it.
// No Rust or custom smart contract is needed for this.

import {
  Asset,
  BASE_FEE,
  Claimant,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const TESTNET = {
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
};

export const MIN_WINDOW_SECONDS = 30; // keep the demo clock sensible
export const MAX_WINDOW_SECONDS = 7 * 24 * 60 * 60; // one week

/** Throw a clear error for bad input, so nobody sends money by mistake. */
export function validateInput({ sender, receiver, amount, windowSeconds }) {
  if (!StrKey.isValidEd25519PublicKey(sender)) throw new Error("Sender is not a valid Stellar address.");
  if (!StrKey.isValidEd25519PublicKey(receiver)) throw new Error("Receiver is not a valid Stellar address.");
  if (sender === receiver) throw new Error("Sender and receiver must be different.");
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) throw new Error("Amount must be a number above 0.");
  if (!/^\d+(\.\d{1,7})?$/.test(String(amount))) throw new Error("Amount can have at most 7 decimal places.");
  if (!Number.isInteger(windowSeconds) || windowSeconds < MIN_WINDOW_SECONDS || windowSeconds > MAX_WINDOW_SECONDS) {
    throw new Error(`Undo window must be a whole number of seconds between ${MIN_WINDOW_SECONDS} and ${MAX_WINDOW_SECONDS}.`);
  }
}

/**
 * The two rules. This is the heart of PausePay.
 *  - sender:   can open the envelope BEFORE the window ends (cancel)
 *  - receiver: can open it only AT/AFTER the window ends (claim)
 * They never overlap, so there is no moment when both can take the money.
 */
export function buildClaimants({ sender, receiver, windowSeconds }) {
  const w = String(windowSeconds);
  return [
    new Claimant(sender, Claimant.predicateBeforeRelativeTime(w)),
    new Claimant(receiver, Claimant.predicateNot(Claimant.predicateBeforeRelativeTime(w))),
  ];
}

/** Build (but do not sign) the "send with undo window" transaction. */
export function buildSendTx({ senderAccount, receiver, amount, windowSeconds, asset = Asset.native(), passphrase = TESTNET.passphrase }) {
  const sender = senderAccount.accountId();
  validateInput({ sender, receiver, amount, windowSeconds });
  const tx = new TransactionBuilder(senderAccount, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(
      Operation.createClaimableBalance({
        asset,
        amount: String(amount),
        claimants: buildClaimants({ sender, receiver, windowSeconds }),
      }),
    )
    .setTimeout(60)
    .build();
  return { tx, balanceId: tx.getClaimableBalanceId(0) };
}

/** Build the transaction that opens the envelope. Used for BOTH cancel and claim:
 *  the network decides who is allowed, based on the rules above and the clock. */
export function buildOpenTx({ account, balanceId, passphrase = TESTNET.passphrase }) {
  return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(Operation.claimClaimableBalance({ balanceId }))
    .setTimeout(60)
    .build();
}

/**
 * What can happen right now? Used by the countdown on screen.
 * Note: Stellar measures time from the ledger (block) that created the payment,
 * so the real boundary can differ from your wall clock by a few seconds.
 * The network is always the final judge.
 */
export function paymentPhase({ createdAtMs, windowSeconds, nowMs = Date.now() }) {
  const elapsed = Math.floor((nowMs - createdAtMs) / 1000);
  const left = windowSeconds - elapsed;
  if (left > 0) return { phase: "undo-open", secondsLeft: left, senderCanCancel: true, receiverCanClaim: false };
  return { phase: "claimable", secondsLeft: 0, senderCanCancel: false, receiverCanClaim: true };
}
