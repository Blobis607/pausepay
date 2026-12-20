// In the browser, Stellar's toolkit is loaded as a global from a CDN (see docs/index.html).
// This shim lets src/lib.js use the same imports in Node and in the browser.
const S = globalThis.StellarSdk;
if (!S) throw new Error("Stellar SDK did not load.");
export const { Asset, BASE_FEE, Claimant, Networks, Operation, StrKey, TransactionBuilder, Horizon, Keypair } = S;
