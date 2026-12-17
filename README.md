# Agent Memory Store x402 Paywall

An x402 payment-enabled workflow for Agent Memory Store, the registered Pocket Network Beta service `agent-memory-store-v1`. An agent calls one paid endpoint, receives HTTP 402 with x402 v2 terms, signs a USDC authorization, retries, and gets its memory write and read result after facilitator settlement.

Everything runs on testnet by default: Pocket Beta TestNet for the service, Base Sepolia (`eip155:84532`) for payment, test USDC from a faucet, and the free PayAI facilitator paying gas. No real money moves.

## How it works

1. Buyer calls `POST /paid/memory` with a namespace, key, and value.
2. Seller answers `402 Payment Required` with a `PAYMENT-REQUIRED` header: exact scheme, 10000 atomic units (0.01 USDC), Base Sepolia test USDC, seller payee, 300 second authorization window.
3. Buyer checks the terms against its own policy: scheme, network, exact amount, and payee must match, or it refuses to sign.
4. Buyer signs an EIP-3009 authorization and retries with `PAYMENT-SIGNATURE`.
5. Seller verifies and settles through the facilitator, writes the value to Agent Memory Store, reads it back, and returns it with a `PAYMENT-RESPONSE` receipt header.
6. Retries with the same `Idempotency-Key` return the first result without charging or writing again.

## Run it

Requires Node 20 or newer.

```bash
npm install
npm run wallet   # creates test buyer and seller wallets in .env, prints both addresses
```

Fund the buyer address with Base Sepolia test USDC from the Circle faucet, https://faucet.circle.com, selecting Base Sepolia. Then:

```bash
npm start        # seller on port 8402
npm run buy      # buyer pays 0.01 test USDC and prints the result and receipt
npm test         # buyer policy checks: amount, payee, network, duplicates
```

Unpaid check, no wallet needed:

```bash
curl -i -X POST http://127.0.0.1:8402/paid/memory \
  -H "Content-Type: application/json" \
  -d '{"namespace":"demo","key":"probe","value":"hello"}'
```

Expect HTTP 402 and a `PAYMENT-REQUIRED` header.

## Configuration

All values live in `.env`, created by `npm run wallet`. Keys never leave that file and it is gitignored.

| Variable | Default | Meaning |
|---|---|---|
| `BUYER_PRIVATE_KEY` | generated | Test buyer wallet key |
| `PAY_TO` | generated | Seller receiving address |
| `X402_NETWORK` | `eip155:84532` | Base Sepolia |
| `FACILITATOR_URL` | `https://facilitator.payai.network` | Testnet facilitator, x402.org also works |
| `X402_PRICE` | `$0.01` | Price per paid call |
| `BACKEND_URL` | `https://pocket-agent-memory-store.vercel.app` | Agent Memory Store API |
| `PORT` | `8402` | Seller port |

## Going to mainnet

Change three values: `X402_NETWORK` to `eip155:8453`, `FACILITATOR_URL` to a mainnet facilitator, and fund the buyer with real USDC on Base. The seller, buyer policy, and Pocket service stay the same.

## Evidence

Sanitized test evidence lives in `evidence/`. No private keys, tokens, or credentials appear there.
