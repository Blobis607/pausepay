// PausePay Guardian web demo (Stellar testnet).
// Demo mode: three free testnet wallets live in this browser (Gran, Daughter, Stranger),
// so one person can play every role. Every action is a real call to the guardian contract.

import { Keypair } from "@stellar/stellar-sdk";
import { CONTRACT_ID } from "./config.js";
import { explainError, fund, guardian, readPayment, xlmBalance } from "./guardian-client.js";
import { REASONS, assessPayment } from "../src/scamcheck.js";

const STORE_KEY = "pausepay-guardian-v1";
const $ = (id) => document.getElementById(id);
const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const txLink = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (sec) => (sec >= 3600
  ? `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`
  : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);

let state = { family: null, payments: [] }; // payments: [{ id, amount, reasonId, guarded, txs: [] }]
const live = new Map(); // payment id -> latest record read from the contract
let ticker = null;

function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage may be blocked */ } }
function load() { try { const s = JSON.parse(localStorage.getItem(STORE_KEY)); if (s?.payments) state = s; } catch { /* ignore */ } }
function say(msg, kind = "info") { const m = $("message"); m.textContent = msg; m.className = `message ${kind}`; }
const kp = (who) => Keypair.fromSecret(state.family[who].secret);
const statusOf = (rec) => (Array.isArray(rec?.status) ? rec.status[0] : rec?.status) || "Loading";

// ---------- family ----------
async function setupFamily() {
  const btn = $("setup-btn");
  btn.disabled = true;
  say("Creating Gran, Daughter and Stranger, and asking Friendbot for free test coins…");
  try {
    const make = () => Keypair.random();
    const fam = { gran: make(), daughter: make(), stranger: make() };
    await Promise.all(Object.values(fam).map((k) => fund(k.publicKey())));
    state = {
      family: Object.fromEntries(Object.entries(fam).map(([k, v]) => [k, { pub: v.publicKey(), secret: v.secret() }])),
      payments: [],
    };
    live.clear();
    save();
    say("The family is ready. Test coins have no real value.", "ok");
    render();
  } catch (e) {
    say(explainError(e), "error");
  } finally {
    btn.disabled = false;
  }
}

async function renderFamily() {
  const has = !!state.family;
  $("family").hidden = !has;
  $("send-card").hidden = !has;
  $("setup-btn").textContent = has ? "Start over with a new family" : "Create the demo family";
  if (!has) return;
  for (const who of ["gran", "daughter", "stranger"]) {
    $(`${who}-addr`).textContent = short(state.family[who].pub);
    $(`${who}-bal`).textContent = "…";
  }
  const bals = await Promise.all(["gran", "daughter", "stranger"].map((w) => xlmBalance(state.family[w].pub)));
  ["gran", "daughter", "stranger"].forEach((w, i) => { $(`${w}-bal`).textContent = `${bals[i]} XLM`; });
}

// ---------- story check ----------
function renderReasons() {
  $("reason").innerHTML = `<option value="">Choose a reason…</option>` +
    REASONS.map((r) => `<option value="${r.id}">${esc(r.label)}</option>`).join("");
}

function updateCheck() {
  const reasonId = $("reason").value;
  const box = $("check");
  if (!reasonId) { box.hidden = true; return; }
  const a = assessPayment({ reasonId, note: $("note").value });
  box.hidden = false;
  box.className = `check ${a.level}`;
  const title = { high: "Stop and check first", medium: "Be careful", low: "Looks normal" }[a.level];
  const advice = a.level === "low" ? "" : " Keep the guardian on: Daughter gets a chance to freeze it.";
  box.innerHTML = `<strong>${title}</strong><ul>${a.flags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
    <p>Suggested undo window: <b>${fmt(a.suggestedWindowSeconds)}</b>.${advice}</p>`;
  if (!$("window").dataset.touched) $("window").value = String(a.suggestedWindowSeconds);
}

// ---------- actions ----------
async function send(ev) {
  ev.preventDefault();
  const reasonId = $("reason").value;
  if (!reasonId) return say("Pick a reason first. That's the story check.", "error");
  const amount = Number($("amount").value);
  const window = Number($("window").value);
  const guarded = $("use-guardian").checked;
  const btn = $("send-btn");
  btn.disabled = true;
  say("Gran is sending. The money goes into the contract, not to the receiver…");
  try {
    const r = await guardian.send(kp("gran"), CONTRACT_ID, {
      to: state.family.stranger.pub,
      amountStroops: Math.round(amount * 1e7),
      window,
      guardianPub: guarded ? state.family.daughter.pub : null,
    });
    const id = Number(r.value);
    state.payments.unshift({ id, amount, reasonId, guarded, txs: [{ label: "Gran sent it", hash: r.hash }] });
    save();
    say(guarded
      ? "Sent. Daughter can freeze it, Gran can undo it, and Stranger has to wait."
      : "Sent. Gran can undo it, and Stranger has to wait.", "ok");
    await refresh(id);
    render();
  } catch (e) {
    say(explainError(e), "error");
  } finally {
    btn.disabled = false;
  }
}

const ACTIONS = {
  cancel: { who: "gran", run: guardian.cancel, busy: "Gran is taking the money back…", done: "Undone. The money is back with Gran.", label: "Gran undid it" },
  freeze: { who: "daughter", run: guardian.freeze, busy: "Daughter is freezing the payment…", done: "Frozen. Stranger can't collect. Gran can now take it back.", label: "Daughter froze it" },
  release: { who: "daughter", run: guardian.release, busy: "Daughter is releasing the payment…", done: "Released. Stranger can collect once the window ends.", label: "Daughter released it" },
  claim: { who: "stranger", run: guardian.claim, busy: "Stranger is trying to collect…", done: "Collected. Stranger has the money.", label: "Stranger collected it" },
};

async function act(action, id) {
  const a = ACTIONS[action];
  const p = state.payments.find((x) => x.id === id);
  say(a.busy);
  try {
    const r = await a.run(kp(a.who), CONTRACT_ID, id);
    p.txs.push({ label: a.label, hash: r.hash });
    say(a.done, "ok");
  } catch (e) {
    p.txs.push({ label: `${a.label.split(" ")[0]} was refused by the contract`, hash: null });
    say(explainError(e), "error");
  }
  save();
  await refresh(id);
  render();
}

async function refresh(id) {
  try { live.set(id, await readPayment(state.family.gran.pub, CONTRACT_ID, id)); } catch { /* keep the last known state */ }
}

// ---------- payments ----------
function renderPayments() {
  $("payments-card").hidden = state.payments.length === 0;
  const now = Math.floor(Date.now() / 1000);
  $("payments").innerHTML = state.payments.map((p) => {
    const rec = live.get(p.id);
    const status = statusOf(rec);
    const left = rec ? Math.max(0, Number(rec.unlock_at) - now) : null;
    const open = status === "Waiting" || status === "Frozen";
    const reason = REASONS.find((r) => r.id === p.reasonId)?.label || "";
    const badge = { Waiting: left > 0 ? "undo window open" : "ready to collect", Frozen: "frozen by guardian", Cancelled: "returned to Gran", Claimed: "collected by Stranger", Loading: "loading" }[status] || status;
    const css = status === "Waiting" ? (left > 0 ? "undo" : "ready") : status.toLowerCase();
    const clock = status === "Waiting"
      ? (left > 0 ? `Undo window: <b>${fmt(left)}</b> left` : "Window over. Stranger can collect.")
      : status === "Frozen" ? "Frozen. Only Gran (undo) or Daughter (release) can move it." : "";
    return `<li class="payment ${css}">
      <div class="row"><b>${esc(p.amount)} XLM to Stranger</b><span class="badge">${esc(badge)}</span></div>
      <div class="muted">${esc(reason)}${p.guarded ? " · guardian: Daughter" : " · no guardian"}</div>
      ${clock ? `<div class="clock">${clock}</div>` : ""}
      ${open ? `<div class="roles">
        <div class="role-box"><b>Gran</b><button class="secondary" data-act="cancel" data-id="${p.id}">Undo</button></div>
        ${p.guarded ? `<div class="role-box"><b>Daughter</b>${status === "Frozen"
          ? `<button class="release" data-act="release" data-id="${p.id}">Release</button>`
          : `<button class="freeze" data-act="freeze" data-id="${p.id}">Freeze</button>`}</div>` : ""}
        <div class="role-box"><b>Stranger</b><button data-act="claim" data-id="${p.id}">Collect</button></div>
      </div>` : ""}
      <ol class="proof">${p.txs.map((t) => `<li>${esc(t.label)}${t.hash ? ` · <a href="${txLink(t.hash)}" target="_blank" rel="noopener">see proof</a>` : ""}</li>`).join("")}</ol>
    </li>`;
  }).join("");
}

function render() {
  renderFamily();
  renderPayments();
  clearInterval(ticker);
  if (state.payments.length) ticker = setInterval(renderPayments, 1000);
}

// ---------- start ----------
async function start() {
  $("contract-id").textContent = CONTRACT_ID || "not deployed yet";
  $("contract-link").href = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`;
  load();
  renderReasons();
  $("setup-btn").addEventListener("click", setupFamily);
  $("send-form").addEventListener("submit", send);
  $("reason").addEventListener("change", updateCheck);
  $("note").addEventListener("input", updateCheck);
  $("window").addEventListener("change", () => { $("window").dataset.touched = "1"; });
  $("payments").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) { b.disabled = true; act(b.dataset.act, Number(b.dataset.id)); }
  });
  render();
  if (state.family) await Promise.all(state.payments.map((p) => refresh(p.id)));
  renderPayments();
}
start();
