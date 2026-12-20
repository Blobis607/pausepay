// Run with:  npm test
// These tests run offline. They prove the RULES are built correctly before any live test.

import test from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair } from "@stellar/stellar-sdk";
import { buildSendTx, buildOpenTx, paymentPhase, validateInput } from "../src/lib.js";

const sender = Keypair.random().publicKey();
const receiver = Keypair.random().publicKey();

// Read the rules back out of a REAL built transaction (what the network will actually see).
function rulesOf(windowSeconds) {
  const { tx } = buildSendTx({ senderAccount: new Account(sender, "100"), receiver, amount: "1", windowSeconds });
  // JSON round-trip turns the SDK's predicate objects into plain, readable rules.
  return tx.operations[0].claimants.map((c) => ({
    destination: c.destination,
    predicate: JSON.parse(JSON.stringify(c.predicate)),
  }));
}

// A tiny evaluator for Stellar claim predicates: "may this person open the envelope t seconds after creation?"
function allowed(pred, t) {
  if ("before_relative_time" in pred) return t < Number(pred.before_relative_time);
  if ("not" in pred) return !allowed(pred.not, t);
  throw new Error("unexpected predicate " + JSON.stringify(pred));
}

test("sender may cancel only inside the window; receiver only after it", () => {
  const [s, r] = rulesOf(600);
  assert.equal(s.destination, sender);
  assert.equal(r.destination, receiver);
  assert.deepEqual(s.predicate, { before_relative_time: "600" });
  assert.deepEqual(r.predicate, { not: { before_relative_time: "600" } });
});

test("exactly one person can open the envelope at every moment (no overlap, no gap)", () => {
  const [s, r] = rulesOf(120);
  for (let t = 0; t <= 300; t++) {
    const a = allowed(s.predicate, t);
    const b = allowed(r.predicate, t);
    assert.notEqual(a, b, `at t=${t}s both or neither could open it`);
  }
});

test("send transaction has one claimable-balance operation and a balance id", () => {
  const account = new Account(sender, "100");
  const { tx, balanceId } = buildSendTx({ senderAccount: account, receiver, amount: "5.5", windowSeconds: 600 });
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].type, "createClaimableBalance");
  assert.equal(tx.operations[0].amount, "5.5000000");
  assert.match(balanceId, /^[0-9a-f]{72}$/);
});

test("open transaction (cancel or claim) claims the given balance", () => {
  const account = new Account(receiver, "7");
  const { balanceId } = buildSendTx({ senderAccount: new Account(sender, "100"), receiver, amount: "1", windowSeconds: 60 });
  const tx = buildOpenTx({ account, balanceId });
  assert.equal(tx.operations[0].type, "claimClaimableBalance");
  assert.equal(tx.operations[0].balanceId, balanceId);
});

test("bad input is refused before any money moves", () => {
  const ok = { sender, receiver, amount: "5", windowSeconds: 600 };
  assert.doesNotThrow(() => validateInput(ok));
  assert.throws(() => validateInput({ ...ok, receiver: "GNOTANADDRESS" }), /Receiver/);
  assert.throws(() => validateInput({ ...ok, sender: "nope" }), /Sender/);
  assert.throws(() => validateInput({ ...ok, receiver: sender }), /different/);
  assert.throws(() => validateInput({ ...ok, amount: "0" }), /above 0/);
  assert.throws(() => validateInput({ ...ok, amount: "-3" }), /above 0/);
  assert.throws(() => validateInput({ ...ok, amount: "1.12345678" }), /7 decimal/);
  assert.throws(() => validateInput({ ...ok, amount: "abc" }), /number/);
  assert.throws(() => validateInput({ ...ok, windowSeconds: 5 }), /Undo window/);
  assert.throws(() => validateInput({ ...ok, windowSeconds: 90.5 }), /Undo window/);
  assert.throws(() => validateInput({ ...ok, windowSeconds: 99999999 }), /Undo window/);
});

test("countdown phases flip exactly at the window end", () => {
  const createdAtMs = 1_000_000;
  const w = 600;
  assert.deepEqual(paymentPhase({ createdAtMs, windowSeconds: w, nowMs: createdAtMs }), {
    phase: "undo-open", secondsLeft: 600, senderCanCancel: true, receiverCanClaim: false,
  });
  assert.equal(paymentPhase({ createdAtMs, windowSeconds: w, nowMs: createdAtMs + 599_000 }).secondsLeft, 1);
  const done = paymentPhase({ createdAtMs, windowSeconds: w, nowMs: createdAtMs + 600_000 });
  assert.equal(done.phase, "claimable");
  assert.equal(done.receiverCanClaim, true);
  assert.equal(done.senderCanCancel, false);
});
