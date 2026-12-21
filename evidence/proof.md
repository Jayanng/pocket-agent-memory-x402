# S2-HI-01 x402 Integration Evidence

All testnet, zero real money.

## Setup

- Pocket service: `agent-memory-store-v1` on Pocket Beta TestNet
- Pocket transport: SAGE gateway relay with `Target-Service-Id: agent-memory-store-v1`
- Pocket proof: https://github.com/Jayanng/pocket-agent-memory-store/blob/main/evidence/proof.md
- Payment network: Base Sepolia, `eip155:84532`
- Token: test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- Price: 0.01 USDC per paid call, 10000 atomic units
- Facilitator: https://facilitator.payai.network
- Buyer: `0x5A54FE70f9f70055A934e6AeF22EDA3F451C373B`
- Seller payee: `0x61aAFc67221f7193E334aAA6Da2044b58a3997FD`

## Final demonstration, Dec 21, 2026

Command:

```bash
npm run demo -- --evidence evidence/final-demo.json
```

Machine-readable evidence: `evidence/final-demo.json`.

### Unpaid and invalid payments

- Unpaid `POST /paid/memory` returned HTTP 402 with x402 version 2 terms: exact scheme, network `eip155:84532`, amount `10000`, asset test USDC above, seller payee above, `maxTimeoutSeconds` 300, extra name USDC version 2.
- Tampered amount `9999` returned HTTP 402, `invalid_payment`, reason `wrong_amount`, before the memory handler.
- Bad signature returned HTTP 402, `invalid_exact_evm_signature`, before the memory handler.
- Seller test USDC balance stayed at 20000 atomic units through both invalid attempts.

### Successful payment through Pocket

Namespace: `x402-demo-1797814538779`

```text
status 200
body {"paid":true,"service_id":"agent-memory-store-v1","namespace":"x402-demo-1797814538779","key":"probe","value":"paid-exact-probe-1797814538779","version":1,"pocket":{"transport":"sage-relay","service_id":"agent-memory-store-v1","operations":[{"operation":"identity","status":200,"via":"pocket-relay"},{"operation":"namespace","status":201,"via":"pocket-relay"},{"operation":"write","status":201,"via":"pocket-relay"},{"operation":"read","status":200,"via":"pocket-relay"}]}}
receipt {"success":true,"payer":"0x5a54fe70f9f70055a934e6aef22eda3f451c373b","transaction":"0x2b9778bb482aa67b792bea67b630b30b27406247fc4cf53feb36584754ef9900","network":"eip155:84532"}
```

The identity, namespace creation, write, and read operations each travelled through the SAGE gateway as Pocket relays for `agent-memory-store-v1`. The read returned the written value exact at version 1.

Seller balance moved from 20000 to 30000 atomic test USDC, exactly one 0.01 USDC payment.

### Idempotent retry and duplicate rejection

- Exact retry with the same `Idempotency-Key`, body, and payment returned HTTP 200 with the same body and same `PAYMENT-RESPONSE` receipt. Seller balance stayed at 30000 atomic units.
- Reusing the settled authorization under a new idempotency key and a different namespace returned HTTP 409, `duplicate_payment`, before the memory handler. Seller balance stayed at 30000 atomic units.
- Reusing the original idempotency key with a different value returned HTTP 409, `idempotency_conflict`. Seller balance stayed at 30000 atomic units.

Authorization nonce: `0xce2e7a77ffcadc41549f8cfececfb9340f48bfb85aa69a5852d62f7680e0bb62`

### Independent settlement verification

Settlement transaction: https://sepolia.basescan.org/tx/0x2b9778bb482aa67b792bea67b630b30b27406247fc4cf53feb36584754ef9900

The demo queried Base Sepolia RPC directly and verified:

- transaction receipt status success at block 74463370
- USDC Transfer log from buyer `0x5A54FE70f9f70055A934e6AeF22EDA3F451C373B` to seller `0x61aAFc67221f7193E334aAA6Da2044b58a3997FD`
- transfer amount 10000 atomic units from token `0x036CbD53842c5426634e7929541eC2318f3dCF7e`
- `authorizationState(payer, nonce)` returned true, so the EIP-3009 authorization nonce is marked used on chain

## First settled run, Dec 17, 2026

The first end-to-end paid call settled through the PayAI facilitator and wrote and read `paid-exact-probe` exact at version 1.

Settlement transaction: https://sepolia.basescan.org/tx/0x0a1b6c837488603f9d407fc259cc8f771bbdb0ba99419d7bf80961c760248f2a

## Tests

`npm test`: 9 of 9 pass.

Coverage includes buyer policy checks, seller payment validation, tampered amount, wrong payee, expired authorization, Pocket relay transport, unpaid rejection, bad signature rejection, successful settlement flow, idempotent replay with no second memory call, duplicate authorization rejection, and idempotency conflict rejection.

## Security

Private keys live only in local `.env`, gitignored, file mode 600. No keys, payment signatures, namespace tokens, or credentials appear in this repo or evidence.

Seller validation checks scheme, network, asset, amount, payee, authorization payee, authorization amount, payer, nonce, signature format, and authorization window before the handler. The facilitator verifies the signature before the handler and settles after handler success. Replay protection combines the seller nonce registry, the EIP-3009 nonce, and the 300 second authorization window. Idempotency records bind each key to a request fingerprint and store the settled body and receipt for exact retries.
