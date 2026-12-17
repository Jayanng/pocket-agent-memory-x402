export const NETWORK = process.env.X402_NETWORK || "eip155:84532";
export const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://facilitator.payai.network";
export const PRICE = process.env.X402_PRICE || "$0.01";
export const PRICE_ATOMIC = 10000n;
export const BACKEND_URL = process.env.BACKEND_URL || "https://pocket-agent-memory-store.vercel.app";
export const PORT = Number(process.env.PORT || 8402);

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
    r.payTo.toLowerCase() === payTo.toLowerCase());
  if (ok.length !== 1) {
    throw new Error("payment terms do not match the expected price, network, and payee");
  }
  return ok;
}
