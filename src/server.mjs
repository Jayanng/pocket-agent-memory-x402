import express from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { BACKEND_URL, FACILITATOR_URL, NETWORK, PORT, PRICE, requireAddress } from "./config.mjs";

const payTo = requireAddress("PAY_TO");
const app = express();
app.use(express.json({ limit: "64kb" }));

const seen = new Map();
function idempotent(req, res, next) {
  const key = req.get("Idempotency-Key");
  if (!key) return next();
  if (seen.has(key)) return res.status(200).json(seen.get(key));
  const send = res.json.bind(res);
  res.json = (body) => { seen.set(key, body); return send(body); };
  next();
}

const facilitator = new HTTPFacilitatorClient({ url: FACILITATOR_URL });
const server = new x402ResourceServer(facilitator).register(NETWORK, new ExactEvmScheme());

app.use(paymentMiddleware({
  "POST /paid/memory": {
    accepts: [{ scheme: "exact", price: PRICE, network: NETWORK, payTo }],
    description: "Agent Memory Store paid memory write and read, Pocket service agent-memory-store-v1",
    mimeType: "application/json",
  },
}, server));

app.get("/health", (_req, res) => res.json({ status: "ok", service: "agent-memory-store-x402", network: NETWORK }));
app.get("/identity", (_req, res) => res.json({ service_id: "agent-memory-store-v1", payment: "x402", network: NETWORK, price: PRICE }));

app.post("/paid/memory", idempotent, async (req, res) => {
  const { namespace, key, value } = req.body || {};
  if (!namespace || !key || typeof value !== "string") {
    return res.status(400).json({ error: "namespace, key, and string value are required" });
  }
  const nsRes = await fetch(`${BACKEND_URL}/v1/namespaces`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ namespace }),
  });
  const ns = await nsRes.json();
  if (!ns.token) return res.status(502).json({ error: "backend namespace failed", detail: ns });
  const writeRes = await fetch(`${BACKEND_URL}/v1/memory/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`, {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: ns.token, value }),
  });
  const written = await writeRes.json();
  const readRes = await fetch(`${BACKEND_URL}/v1/memory/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}?token=${encodeURIComponent(ns.token)}`);
  const read = await readRes.json();
  if (read.value !== value) return res.status(502).json({ error: "read back mismatch", written, read });
  res.json({ paid: true, service_id: "agent-memory-store-v1", namespace, key, value: read.value, version: read.version });
});

app.listen(PORT, () => console.log(`x402 seller listening on ${PORT}, network ${NETWORK}, price ${PRICE}`));
