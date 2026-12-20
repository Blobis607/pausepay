// PausePay web demo (Stellar testnet).
// Demo mode: this page makes two free testnet wallets, so one person can play
// both the sender and the receiver. Keys stay in this browser only.

import { Horizon, Keypair } from "@stellar/stellar-sdk";
import { TESTNET, buildOpenTx, buildSendTx } from "../src/lib.js";
import { REASONS, assessPayment } from "../src/scamcheck.js";

const server = new Horizon.Server(TESTNET.horizonUrl);
const STORE_KEY = "pausepay-demo-v1";
const $ = (id) => document.getElementById(id);

let state = { sender: null, receiver: null, payments: [] };
let timer = null;

// ---------- small helpers ----------
const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const txLink = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const fmt = (sec) => {
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* storage can be blocked; the demo still works */ }
}
function load() {
  try { const s = JSON.parse(localStorage.getItem(STORE_KEY)); if (s && s.payments) state = s; } catch { /* ignore */ }
}

function say(msg, kind = "info") {
  const box = $("message");
  box.textContent = msg;
  box.className = `message ${kind}`;
}

// Turn Stellar's error codes into plain words.
function explain(err) {
  const codes = err?.response?.data?.extras?.result_codes;
  const op = codes?.operations?.[0];
  if (op === "op_cannot_claim") return "The network refused: it is not your turn yet (or the payment was already opened).";
  if (op === "op_does_not_exist") return "This payment was already cancelled or claimed.";
  if (op === "op_underfunded") return "Not enough test coins in the sender wallet.";
  if (codes) return `The network refused: ${JSON.stringify(codes)}`;
  return err?.message || String(err);
}

async function submit(tx, secret) {
  tx.sign(Keypair.fromSecret(secret));
  return server.submitTransaction(tx);
}

async function balanceOf(pub) {
  try {
    const acc = await server.loadAccount(pub);
    const native = acc.balances.find((b) => b.asset_type === "native");
    return native ? Number(native.balance).toFixed(2) : "0";
  } catch { return "?"; }
}

// ---------- wallets ----------
async function setupWallets() {
  const btn = $("setup-btn");
  btn.disabled = true;
  say("Making two free testnet wallets and asking Friendbot for test coins…");
  try {
    const sender = Keypair.random();
    const receiver = Keypair.random();
    for (const kp of [sender, receiver]) {
      const r = await fetch(`${TESTNET.friendbotUrl}?addr=${encodeURIComponent(kp.publicKey())}`);
      if (!r.ok) throw new Error(`Friendbot answered ${r.status}. Try again in a minute.`);
    }
    state = { sender: { pub: sender.publicKey(), secret: sender.secret() }, receiver: { pub: receiver.publicKey(), secret: receiver.secret() }, payments: [] };
    save();
    say("Wallets ready. Test coins have no real value.", "ok");
    render();
  } catch (e) {
    say(explain(e), "error");
  } finally {
    btn.disabled = false;
  }
}

async function renderWallets() {
  const has = !!state.sender;
  $("wallets").hidden = !has;
  $("send-card").hidden = !has;
  $("setup-btn").textContent = has ? "Start over with new wallets" : "Create demo wallets";
  if (!has) return;
  $("sender-addr").textContent = short(state.sender.pub);
  $("receiver-addr").textContent = short(state.receiver.pub);
  $("sender-bal").textContent = "…";
  $("receiver-bal").textContent = "…";
  const [a, b] = await Promise.all([balanceOf(state.sender.pub), balanceOf(state.receiver.pub)]);
  $("sender-bal").textContent = `${a} XLM`;
  $("receiver-bal").textContent = `${b} XLM`;
}

// ---------- pause check ----------
function renderReasons() {
  const sel = $("reason");
  sel.innerHTML = `<option value="">Choose a reason…</option>` + REASONS.map((r) => `<option value="${r.id}">${escapeHtml(r.label)}</option>`).join("");
}

function updateCheck() {
  const reasonId = $("reason").value;
  const box = $("check");
  if (!reasonId) { box.hidden = true; return; }
  const a = assessPayment({ reasonId, note: $("note").value });
  box.hidden = false;
  box.className = `check ${a.level}`;
  const title = { high: "Stop and check first", medium: "Be careful", low: "Looks normal" }[a.level];
  box.innerHTML = `<strong>${title}</strong><ul>${a.flags.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
    <p>Suggested undo window: <b>${fmt(a.suggestedWindowSeconds)}</b>. Use that time to ask someone you trust.</p>`;
  // Pre-select the suggested window, unless the user already chose one.
  if (!$("window").dataset.touched) $("window").value = String(a.suggestedWindowSeconds);
}

// ---------- send / cancel / claim ----------
async function send(ev) {
  ev.preventDefault();
  const btn = $("send-btn");
  const amount = $("amount").value.trim();
  const windowSeconds = Number($("window").value);
  const reasonId = $("reason").value;
  if (!reasonId) return say("Pick a reason first. That is the pause check.", "error");
  btn.disabled = true;
  say("Sending with an undo window…");
  try {
    const account = await server.loadAccount(state.sender.pub);
    const { tx, balanceId } = buildSendTx({ senderAccount: account, receiver: state.receiver.pub, amount, windowSeconds });
    const r = await submit(tx, state.sender.secret);
    // Use the network's own time for the start of the window when we can get it.
    let startMs = Date.now();
    try {
      const cb = await fetch(`${TESTNET.horizonUrl}/claimable_balances/${balanceId}`).then((x) => x.json());
      const t = Date.parse(cb.last_modified_time);
      if (Number.isFinite(t)) startMs = Math.min(t, Date.now()); // never let a clock gap stretch the window
    } catch { /* fall back to this computer's clock */ }
    state.payments.unshift({ balanceId, amount, windowSeconds, startMs, reasonId, status: "waiting", txs: [{ label: "Sent", hash: r.hash }] });
    save();
    say("Sent. The money is waiting in the network's envelope. Only you can take it back until the timer ends.", "ok");
    render();
  } catch (e) {
    say(explain(e), "error");
  } finally {
    btn.disabled = false;
  }
}

async function open(balanceId, who) {
  const p = state.payments.find((x) => x.balanceId === balanceId);
  const wallet = who === "sender" ? state.sender : state.receiver;
  say(who === "sender" ? "Asking the network to cancel…" : "Asking the network to release the money…");
  try {
    const account = await server.loadAccount(wallet.pub);
    const r = await submit(buildOpenTx({ account, balanceId }), wallet.secret);
    p.status = who === "sender" ? "cancelled" : "claimed";
    p.txs.push({ label: who === "sender" ? "Cancelled by sender" : "Claimed by receiver", hash: r.hash });
    save();
    say(who === "sender" ? "Cancelled. The money is back with the sender." : "Claimed. The receiver has the money.", "ok");
  } catch (e) {
    p.txs.push({ label: `${who === "sender" ? "Cancel" : "Claim"} refused by the network`, hash: null });
    save();
    say(explain(e), "error");
  }
  render();
}

function renderPayments() {
  const list = $("payments");
  $("payments-card").hidden = state.payments.length === 0;
  list.innerHTML = state.payments.map((p) => {
    const left = Math.max(0, p.windowSeconds - Math.floor((Date.now() - p.startMs) / 1000));
    const open = p.status === "waiting";
    const badge = !open ? p.status : left > 0 ? "undo open" : "ready to claim";
    const reason = REASONS.find((r) => r.id === p.reasonId)?.label || "";
    return `<li class="payment ${open ? (left > 0 ? "undo" : "ready") : p.status}">
      <div class="row"><b>${escapeHtml(p.amount)} XLM</b><span class="badge">${badge}</span></div>
      <div class="muted">${escapeHtml(reason)}</div>
      ${open ? `<div class="clock" aria-live="polite">${left > 0 ? `Undo window: <b>${fmt(left)}</b> left` : "Window closed. The receiver can collect."}</div>
      <div class="row buttons">
        <button data-act="sender" data-id="${p.balanceId}" class="secondary">Cancel (sender)</button>
        <button data-act="receiver" data-id="${p.balanceId}">Claim (receiver)</button>
      </div>
      <p class="hint">Both buttons always ask the network. It, not this page, decides who may open the payment.</p>` : ""}
      <ol class="proof">${p.txs.map((t) => `<li>${escapeHtml(t.label)}${t.hash ? ` · <a href="${txLink(t.hash)}" target="_blank" rel="noopener">see proof</a>` : ""}</li>`).join("")}</ol>
    </li>`;
  }).join("");
}

function render() {
  renderWallets();
  renderPayments();
  clearInterval(timer);
  if (state.payments.some((p) => p.status === "waiting")) timer = setInterval(renderPayments, 1000);
}

// ---------- start ----------
function start() {
  load();
  renderReasons();
  $("setup-btn").addEventListener("click", setupWallets);
  $("send-form").addEventListener("submit", send);
  $("reason").addEventListener("change", updateCheck);
  $("note").addEventListener("input", updateCheck);
  $("window").addEventListener("change", () => { $("window").dataset.touched = "1"; });
  $("payments").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (b) { b.disabled = true; open(b.dataset.id, b.dataset.act); }
  });
  render();
}
start();
