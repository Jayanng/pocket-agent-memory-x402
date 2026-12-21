export const NETWORK = process.env.X402_NETWORK || "eip155:84532";
export const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://facilitator.payai.network";
export const PRICE = process.env.X402_PRICE || "$0.01";
export const BACKEND_URL = process.env.BACKEND_URL || "https://pocket-agent-memory-store.vercel.app";
export const PORT = Number(process.env.PORT || 8402);
export const MEMORY_TRANSPORT = process.env.MEMORY_TRANSPORT || "pocket";
export const POCKET_GATEWAY_URL = process.env.POCKET_GATEWAY_URL || "http://127.0.0.1:3069/v1";
export const POCKET_SERVICE_ID = process.env.POCKET_SERVICE_ID || "agent-memory-store-v1";
export const BASE_SEPOLIA_RPC_URL = process.env.BASE_SEPOLIA_RPC_URL || "https://sepolia.base.org";
export const ASSET_ADDRESS = process.env.X402_ASSET ||
  (NETWORK === "eip155:84532" ? "0x036CbD53842c5426634e7929541eC2318f3dCF7e" : "");

export function parsePriceAtomic(price) {
  const match = /^\$?(\d+)(?:\.(\d{1,6}))?$/.exec(String(price).trim());
  if (!match) throw new Error(`X402_PRICE must be a USDC amount with at most 6 decimals: ${price}`);
  const whole = BigInt(match[1]) * 1_000_000n;
  const fraction = BigInt((match[2] || "").padEnd(6, "0") || "0");
  const atomic = whole + fraction;
  if (atomic <= 0n) throw new Error("X402_PRICE must be greater than zero");
  return atomic;
}

export const PRICE_ATOMIC = parsePriceAtomic(PRICE);

export function requireAddress(name) {
  const value = (process.env[name] || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error(`${name} must be set to a 0x address in .env`);
  }
  return value;
}

export function checkTerms(requirements, payTo) {
  const ok = requirements.filter((r) =>
    r.scheme === "exact" &&
    r.network === NETWORK &&
    BigInt(r.amount) === PRICE_ATOMIC &&
    r.asset?.toLowerCase() === ASSET_ADDRESS.toLowerCase() &&
    r.extra?.name === "USDC" &&
    String(r.extra?.version) === "2" &&
    r.payTo.toLowerCase() === payTo.toLowerCase());
  if (ok.length !== 1) {
    throw new Error("payment terms do not match the expected price, network, and payee");
  }
  return ok;
}
