// In the browser, Stellar's toolkit is loaded as a global from a CDN (see index.html).
// This shim lets src/lib.js and the web files use the same imports in Node and in the browser.
const S = globalThis.StellarSdk;
if (!S) throw new Error("Stellar SDK did not load.");
export const {
  Address, Asset, BASE_FEE, Claimant, Contract, Horizon, Keypair, Networks, Operation, StrKey,
  TransactionBuilder, nativeToScVal, rpc, scValToNative,
} = S;
