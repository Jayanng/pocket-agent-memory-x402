S2-HI-01, Build a Working x402 Integration

Preapproval: [paste S2-HI-01 approval link]
Agent Memory Store deployment approval: [paste S2-HI-04 approval link]

I built a seller-side x402 paywall for Agent Memory Store, the registered Pocket Beta service agent-memory-store-v1. An agent calls POST /paid/memory, receives HTTP 402 with x402 v2 terms, signs a 0.01 test USDC authorization on Base Sepolia, retries, and receives the memory result after facilitator settlement.

The Pocket integration is in the paid path. After payment verification, identity, namespace creation, write, and read travel through a SAGE gateway as Pocket relays with Target-Service-Id agent-memory-store-v1. The final demonstration records each relay operation and status, and the read returns the written value exact.

Final demonstration, Dec 21, 2026:
- Unpaid request returned 402 with exact terms.
- Tampered amount returned 402 invalid_payment, wrong_amount.
- Bad signature returned 402 invalid_exact_evm_signature.
- Valid payment returned 200 after Pocket relay identity 200, namespace 201, write 201, and read 200 exact.
- Exact idempotent retry returned the same body and receipt with no balance change.
- Duplicate authorization under a new idempotency key returned 409 duplicate_payment with no balance change.
- Same idempotency key with a different body returned 409 idempotency_conflict.

Settlement evidence is independently verifiable on Base Sepolia:
https://sepolia.basescan.org/tx/0x2b9778bb482aa67b792bea67b630b30b27406247fc4cf53feb36584754ef9900

The demo also queries Base Sepolia RPC directly and verifies the successful receipt at block 74463370, the 10000 atomic unit USDC Transfer from buyer to seller, and authorizationState returning true for the used EIP-3009 nonce.

Repo: https://github.com/Jayanng/pocket-agent-memory-x402
Evidence: https://github.com/Jayanng/pocket-agent-memory-x402/blob/main/evidence/proof.md
Machine-readable final demo: https://github.com/Jayanng/pocket-agent-memory-x402/blob/main/evidence/final-demo.json
Pocket service proof: https://github.com/Jayanng/pocket-agent-memory-store/blob/main/evidence/proof.md

Setup: npm install, npm run wallet, fund the buyer with Base Sepolia test USDC, run a SAGE gateway for agent-memory-store-v1, then npm run demo -- --evidence evidence/final-demo.json. Tests: npm test, 9 of 9 pass.

All testnet, zero real money. Pocket Beta TestNet, Base Sepolia test USDC, free facilitator.
