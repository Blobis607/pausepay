import test from "node:test";
import assert from "node:assert/strict";
import { assessPayment, REASONS, SUGGESTED_WINDOW } from "../src/scamcheck.js";

test("every reason has a label, a level and an explanation", () => {
  for (const r of REASONS) {
    assert.ok(r.id && r.label && r.why, r.id);
    assert.ok(["high", "medium", "low"].includes(r.level), r.id);
  }
});

test("a job fee is high risk and suggests a 24-hour window", () => {
  const a = assessPayment({ reasonId: "job-fee" });
  assert.equal(a.level, "high");
  assert.equal(a.suggestedWindowSeconds, SUGGESTED_WINDOW.high);
});

test("paying someone you know stays low risk with a calm note", () => {
  const a = assessPayment({ reasonId: "known-person", note: "for the rice I bought" });
  assert.equal(a.level, "low");
  assert.deepEqual(a.pressureWords, []);
});

test("pressure words raise the level one step", () => {
  assert.equal(assessPayment({ reasonId: "known-person", note: "pay URGENTLY today" }).level, "medium");
  assert.equal(assessPayment({ reasonId: "new-number", note: "send the fee now" }).level, "high");
});

test("pressure words match whole words only", () => {
  // "nowhere" and "coffee" must not count as "now" and "fee".
  assert.deepEqual(assessPayment({ reasonId: "known-person", note: "nowhere coffee" }).pressureWords, []);
});

test("a 'move your money to a safe account' call is high risk, with pressure words spotted", () => {
  const a = assessPayment({ reasonId: "bank-or-official", note: "Bank fraud team: move it to a safe account now" });
  assert.equal(a.level, "high");
  assert.deepEqual(a.pressureWords.sort(), ["now", "safe"]);
});

test("every high-risk reason suggests the 24-hour window", () => {
  for (const r of REASONS.filter((x) => x.level === "high")) {
    assert.equal(assessPayment({ reasonId: r.id }).suggestedWindowSeconds, SUGGESTED_WINDOW.high, r.id);
  }
});

test("an unknown reason is refused", () => {
  assert.throws(() => assessPayment({ reasonId: "nope" }), /Pick a reason/);
});
