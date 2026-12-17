import { wrapFetchWithPaymentFromConfig, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { NETWORK, checkTerms, requireAddress } from "./config.mjs";

const key = (process.env.BUYER_PRIVATE_KEY || "").trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("BUYER_PRIVATE_KEY must be set in .env");
const payTo = requireAddress("PAY_TO");
const account = privateKeyToAccount(key);
const base = process.env.SELLER_URL || "http://127.0.0.1:8402";

const payFetch = wrapFetchWithPaymentFromConfig(fetch, {
  schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }],
  policies: [(_version, requirements) => checkTerms(requirements, payTo)],
});

const namespace = `x402-${Date.now()}`;
const res = await payFetch(`${base}/paid/memory`, {
  method: "POST",
  headers: { "Content-Type": "application/json", "Idempotency-Key": namespace },
  body: JSON.stringify({ namespace, key: "probe", value: "paid-exact-probe" }),
});
const body = await res.json();
console.log("status", res.status);
console.log("body", JSON.stringify(body));
const receiptHeader = res.headers.get("PAYMENT-RESPONSE") || res.headers.get("payment-response");
if (receiptHeader) console.log("receipt", JSON.stringify(decodePaymentResponseHeader(receiptHeader)));
if (res.status !== 200 || body.value !== "paid-exact-probe") process.exit(1);
