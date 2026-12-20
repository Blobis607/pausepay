// The "why are you paying?" pause check.
// Before money leaves, the sender picks a reason (and can add a note).
// Risky reasons get a warning and a longer suggested undo window,
// so there is time to ask someone before the receiver can collect.
// Information only: it cannot prove a payment is safe or a scam.

export const REASONS = [
  {
    id: "job-fee",
    label: "A fee to get a job, training or registration",
    level: "high",
    why: "Real employers pay you. They do not charge you to start work.",
  },
  {
    id: "sent-by-mistake",
    label: "Someone says they sent me money by mistake",
    level: "high",
    why: "A common trick: the first 'payment' is often fake or reversed, then you send real money back.",
  },
  {
    id: "investment",
    label: "An investment that promises big or fast returns",
    level: "high",
    why: "Nobody can promise to double your money quickly. Guaranteed big returns are a warning sign.",
  },
  {
    id: "unlock-fee",
    label: "A fee to unlock a loan, prize, grant or parcel",
    level: "high",
    why: "Real prizes and loans do not ask you to pay first to release them.",
  },
  {
    id: "new-number",
    label: "A friend or family member messaging from a new number",
    level: "medium",
    why: "Call their old number or ask a question only they would know before paying.",
  },
  {
    id: "online-seller",
    label: "Buying from a seller I have not met",
    level: "medium",
    why: "Check reviews and pay only through a method that protects you.",
  },
  {
    id: "known-person",
    label: "Paying someone I know, for something I received",
    level: "low",
    why: "Looks normal. A short undo window still protects you from typos.",
  },
];

// Words that often appear in scam messages. Matched on whole words only.
const PRESSURE_WORDS = [
  "urgent", "urgently", "now", "today", "immediately", "hurry", "deadline",
  "fee", "registration", "unlock", "activate", "processing",
  "mistake", "refund", "double", "guaranteed", "profit",
  "pin", "bvn", "otp", "password", "secret",
];

export const SUGGESTED_WINDOW = { high: 24 * 60 * 60, medium: 60 * 60, low: 10 * 60 };

/** Look at the chosen reason and optional note. Returns a level, reasons and a suggested window (seconds). */
export function assessPayment({ reasonId, note = "" }) {
  const reason = REASONS.find((r) => r.id === reasonId);
  if (!reason) throw new Error("Pick a reason for this payment.");
  const words = String(note).toLowerCase().match(/[a-z]+/g) || [];
  const found = [...new Set(words.filter((w) => PRESSURE_WORDS.includes(w)))];

  let level = reason.level;
  // Pressure words push a low or medium reason up one step.
  if (found.length > 0 && level === "low") level = "medium";
  else if (found.length > 0 && level === "medium") level = "high";

  const flags = [reason.why];
  if (found.length) flags.push(`Your note mentions: ${found.join(", ")}. Scammers use words like these to rush you.`);

  return { level, flags, suggestedWindowSeconds: SUGGESTED_WINDOW[level], pressureWords: found };
}
