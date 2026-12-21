import test from "node:test";
import assert from "node:assert/strict";
import { ASSET_ADDRESS, checkTerms, NETWORK, PRICE_ATOMIC } from "../src/config.mjs";

const payTo = "0x1111111111111111111111111111111111111111";
const good = [{
  scheme: "exact",
  network: NETWORK,
  amount: PRICE_ATOMIC.toString(),
  asset: ASSET_ADDRESS,
  extra: { name: "USDC", version: "2" },
  payTo,
}];

test("accepts exact expected terms", () => {
  assert.equal(checkTerms(good, payTo).length, 1);
});
test("rejects wrong amount", () => {
  assert.throws(() => checkTerms([{ ...good[0], amount: "20000" }], payTo));
});
test("rejects wrong payee", () => {
  assert.throws(() => checkTerms([{ ...good[0], payTo: "0x2222222222222222222222222222222222222222" }], payTo));
});
test("rejects wrong network", () => {
  assert.throws(() => checkTerms([{ ...good[0], network: "eip155:8453" }], payTo));
});
test("rejects wrong asset", () => {
  assert.throws(() => checkTerms([{ ...good[0], asset: "0x2222222222222222222222222222222222222222" }], payTo));
});
test("rejects duplicate matching terms", () => {
  assert.throws(() => checkTerms([good[0], good[0]], payTo));
});
