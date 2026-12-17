import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { writeFileSync, existsSync } from "node:fs";

if (existsSync(".env")) { console.error(".env already exists, not overwriting"); process.exit(1); }
const buyerKey = generatePrivateKey();
const sellerKey = generatePrivateKey();
const buyer = privateKeyToAccount(buyerKey);
const seller = privateKeyToAccount(sellerKey);
writeFileSync(".env", [
  `BUYER_PRIVATE_KEY=${buyerKey}`,
  `PAY_TO=${seller.address}`,
  "X402_NETWORK=eip155:84532",
  "FACILITATOR_URL=https://facilitator.payai.network",
  "X402_PRICE=$0.01",
  "BACKEND_URL=https://pocket-agent-memory-store.vercel.app",
  "PORT=8402",
  "",
].join("\n"), { mode: 0o600 });
console.log("buyer address (fund this with Base Sepolia test USDC):", buyer.address);
console.log("seller payTo address:", seller.address);
console.log("keys written to .env, never commit it");
