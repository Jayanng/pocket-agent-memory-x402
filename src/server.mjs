import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { createApp } from "./app.mjs";
import { RequestGuard } from "./guards.mjs";
import { createMemoryClient } from "./memory.mjs";
import {
  ASSET_ADDRESS,
  BACKEND_URL,
  FACILITATOR_URL,
  MEMORY_TRANSPORT,
  NETWORK,
  POCKET_GATEWAY_URL,
  POCKET_SERVICE_ID,
  PORT,
  PRICE,
  PRICE_ATOMIC,
  requireAddress,
} from "./config.mjs";

const payTo = requireAddress("PAY_TO");
if (!ASSET_ADDRESS) throw new Error("X402_ASSET must be set for this network");

const facilitator = new HTTPFacilitatorClient({ url: FACILITATOR_URL });
const resourceServer = new x402ResourceServer(facilitator).register(NETWORK, new ExactEvmScheme());
const payment = paymentMiddleware({
  "POST /paid/memory": {
    accepts: [{ scheme: "exact", price: PRICE, network: NETWORK, payTo }],
    description: "Agent Memory Store paid memory write and read through Pocket service agent-memory-store-v1",
    mimeType: "application/json",
  },
}, resourceServer);

const memoryClient = createMemoryClient({
  transport: MEMORY_TRANSPORT,
  backendUrl: BACKEND_URL,
  gatewayUrl: POCKET_GATEWAY_URL,
  serviceId: POCKET_SERVICE_ID,
});

const app = createApp({
  payment,
  memoryClient,
  guard: new RequestGuard(),
  expectedPayment: { network: NETWORK, payTo, amountAtomic: PRICE_ATOMIC, asset: ASSET_ADDRESS },
  network: NETWORK,
  price: PRICE,
  serviceId: POCKET_SERVICE_ID,
});

app.listen(PORT, () => console.log(
  `x402 seller listening on ${PORT}, network ${NETWORK}, price ${PRICE}, memory transport ${MEMORY_TRANSPORT}`,
));
