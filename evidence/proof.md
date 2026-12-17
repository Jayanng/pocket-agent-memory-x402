# S2-HI-01 x402 Integration Evidence

Date: 2026-12-17. All testnet, zero real money.

## Setup

- Pocket service: `agent-memory-store-v1` on Pocket Beta TestNet, backend https://pocket-agent-memory-store.vercel.app
- Payment network: Base Sepolia, `eip155:84532`
- Token: test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- Price: 0.01 USDC per paid call, 10000 atomic units
- Facilitator: https://facilitator.payai.network
- Buyer: `0x5A54FE70f9f70055A934e6AeF22EDA3F451C373B`
- Seller payee: `0x61aAFc67221f7193E334aAA6Da2044b58a3997FD`

## Unpaid request

`POST /paid/memory` without payment returns HTTP 402 with a `PAYMENT-REQUIRED` header carrying x402 version 2 terms: exact scheme, network `eip155:84532`, amount `10000`, asset test USDC above, payee seller above, `maxTimeoutSeconds` 300, extra name USDC version 2.

## Paid request, settled

Buyer policy check passed on scheme, network, exact amount, and payee, then signed and retried.

```text
status 200
body {"paid":true,"service_id":"agent-memory-store-v1","namespace":"x402-1797498929340","key":"probe","value":"paid-exact-probe","version":1}
receipt {"success":true,"payer":"0x5a54fe70f9f70055a934e6aef22eda3f451c373b","transaction":"0x0a1b6c837488603f9d407fc259cc8f771bbdb0ba99419d7bf80961c760248f2a","network":"eip155:84532"}
```

Settlement transaction: https://sepolia.basescan.org/tx/0x0a1b6c837488603f9d407fc259cc8f771bbdb0ba99419d7bf80961c760248f2a

The paid call wrote `paid-exact-probe` to Agent Memory Store and read it back exact, version 1, after settlement.

## Tests

`npm test`: 5 of 5 pass. Buyer policy accepts exact expected terms and rejects wrong amount, wrong payee, wrong network, and duplicate matching terms.

## Security

Private keys live only in local `.env`, gitignored, file mode 600. No keys, tokens, or credentials in this repo or evidence. Replay protection comes from the EIP-3009 nonce and 300 second authorization window, enforced by the facilitator and token contract. Idempotency-Key retries return the first result without a second charge or write.
