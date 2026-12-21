# Agent Memory Store x402 Paywall

An x402 payment-enabled workflow for Agent Memory Store, the registered Pocket Network Beta service `agent-memory-store-v1`. An agent calls one paid endpoint, receives HTTP 402 with x402 v2 terms, signs a USDC authorization, retries, and receives its memory result after facilitator settlement. The paid memory operations travel through a SAGE gateway as Pocket relays.

Everything runs on testnet by default: Pocket Beta TestNet for the service, Base Sepolia (`eip155:84532`) for payment, test USDC from a faucet, and the free PayAI facilitator paying gas. No real money moves.

## How it works

1. Buyer calls `POST /paid/memory` with a namespace, key, value, and `Idempotency-Key`.
2. Seller answers `402 Payment Required` with a `PAYMENT-REQUIRED` header: exact scheme, 10000 atomic units (0.01 USDC), Base Sepolia test USDC, seller payee, 300 second authorization window.
3. Buyer checks the terms against its own policy: scheme, network, exact amount, and payee must match, or it refuses to sign.
4. Buyer signs an EIP-3009 authorization and retries with `PAYMENT-SIGNATURE`.
5. Seller validates the accepted terms and authorization before the handler: scheme, network, asset, amount, payee, authorization window, payer, and nonce. Tampered terms return `402 invalid_payment`.
6. The facilitator verifies the signature. A bad signature returns 402 before any memory operation.
7. After verification, the seller sends identity, namespace creation, write, and read through SAGE with `Target-Service-Id: agent-memory-store-v1`. The response records each Pocket relay operation and status.
8. The facilitator settles after the handler succeeds. The response carries a `PAYMENT-RESPONSE` receipt with the settlement transaction.
9. An exact retry with the same `Idempotency-Key`, body, and payment returns the stored body and receipt without another charge or memory write. The same key with a different body returns `409 idempotency_conflict`.
10. Reusing a settled authorization nonce under another idempotency key returns `409 duplicate_payment` before the handler. The EIP-3009 nonce and authorization window also bind replay protection at the token contract.

## Final demonstration

The demo starts the seller in Pocket transport mode and proves the full sequence in one run:

- unpaid request returns 402 with exact terms
- tampered amount returns 402
- bad signature returns 402
- valid payment settles and writes and reads through Pocket relays
- exact idempotent retry returns the same body and receipt with no balance change
- duplicate authorization under a new key returns 409 with no balance change
- same idempotency key with a different body returns 409
- Base Sepolia RPC independently verifies the receipt, USDC Transfer log, and used authorization nonce

Run it with a SAGE gateway serving `agent-memory-store-v1` on `POCKET_GATEWAY_URL` and a buyer funded with Base Sepolia test USDC:

```bash
npm install
npm run wallet   # creates test buyer and seller wallets in .env, prints both addresses
npm run demo -- --evidence evidence/final-demo.json
npm test
```

The recorded Dec 21, 2026 run is in `evidence/final-demo.json`, with the readable summary in `evidence/proof.md`. Settlement: https://sepolia.basescan.org/tx/0x2b9778bb482aa67b792bea67b630b30b27406247fc4cf53feb36584754ef9900

Pocket service proof, including registration, supplier stake, gateway, application, delegation, and relay evidence: https://github.com/Jayanng/pocket-agent-memory-store/blob/main/evidence/proof.md

## Run the seller and buyer

```bash
npm start        # seller on port 8402, Pocket transport by default
npm run buy      # buyer pays 0.01 test USDC and prints the result and receipt
```

Fund the buyer address with Base Sepolia test USDC from the Circle faucet, https://faucet.circle.com, selecting Base Sepolia.

Unpaid check, no wallet needed:

```bash
curl -i -X POST http://127.0.0.1:8402/paid/memory \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-1" \
  -d '{"namespace":"demo","key":"probe","value":"hello"}'
```

Expect HTTP 402 and a `PAYMENT-REQUIRED` header.

For a direct backend check without the Pocket relay path, set `MEMORY_TRANSPORT=direct`. The final demonstration uses Pocket transport.

## Configuration

All values live in `.env`, created by `npm run wallet`. Keys never leave that file and it is gitignored.

| Variable | Default | Meaning |
|---|---|---|
| `BUYER_PRIVATE_KEY` | generated | Test buyer wallet key |
| `PAY_TO` | generated | Seller receiving address |
| `X402_NETWORK` | `eip155:84532` | Base Sepolia |
| `X402_ASSET` | Base Sepolia test USDC | Payment token contract |
| `FACILITATOR_URL` | `https://facilitator.payai.network` | Testnet facilitator, x402.org also works |
| `X402_PRICE` | `$0.01` | Price per paid call |
| `MEMORY_TRANSPORT` | `pocket` | `pocket` for SAGE relays, `direct` for backend API |
| `POCKET_GATEWAY_URL` | `http://127.0.0.1:3069/v1` | SAGE gateway base URL |
| `POCKET_SERVICE_ID` | `agent-memory-store-v1` | Pocket service ID |
| `BACKEND_URL` | `https://pocket-agent-memory-store.vercel.app` | Agent Memory Store API for direct mode |
| `BASE_SEPOLIA_RPC_URL` | `https://sepolia.base.org` | RPC for demo balance and settlement checks |
| `PORT` | `8402` | Seller port |

## Going to mainnet

Change the network, asset, and facilitator values together: `X402_NETWORK` to `eip155:8453`, `X402_ASSET` to the Base USDC contract, `FACILITATOR_URL` to a mainnet facilitator, and fund the buyer with real USDC on Base. The seller validation, replay guard, idempotency guard, buyer policy, and Pocket service stay the same.

## Evidence

Sanitized test evidence lives in `evidence/`. No private keys, payment signatures, namespace tokens, or credentials appear there.
