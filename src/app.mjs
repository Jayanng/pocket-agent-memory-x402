import express from "express";

function decodeReceipt(header) {
  if (!header) return null;
  try {
    return JSON.parse(Buffer.from(String(header), "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function validBody(body) {
  return body &&
    typeof body.namespace === "string" && /^[a-z0-9_-]{3,64}$/.test(body.namespace) &&
    typeof body.key === "string" && body.key.length >= 1 && body.key.length <= 256 &&
    typeof body.value === "string" && body.value.length <= 65536;
}

export function createApp({ payment, memoryClient, guard, expectedPayment, network, price, serviceId }) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) => res.json({
    status: "ok",
    service: "agent-memory-store-x402",
    service_id: serviceId,
    memory_transport: memoryClient.transport,
    network,
  }));
  app.get("/identity", (_req, res) => res.json({
    service_id: serviceId,
    payment: "x402",
    memory_transport: memoryClient.transport,
    network,
    price,
  }));

  function guardMiddleware(req, res, next) {
    if (!validBody(req.body)) {
      return res.status(400).json({ error: "namespace, key, and string value are required" });
    }

    const result = guard.begin({
      idempotencyKey: req.get("Idempotency-Key"),
      body: req.body,
      paymentHeader: req.get("PAYMENT-SIGNATURE") || req.get("X-PAYMENT"),
      expectedPayment,
    });

    if (result.type === "reject") {
      res.setHeader("Cache-Control", "no-store");
      return res.status(result.status).json(result.body);
    }
    if (result.type === "cached") {
      const { status, body, receiptHeader } = result.response;
      if (receiptHeader) res.setHeader("PAYMENT-RESPONSE", receiptHeader);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Idempotency-Replayed", "true");
      return res.status(status).json(body);
    }

    req.guardToken = result.token;
    req.guardCachedBody = result.token.producedBody;

    const chunks = [];
    const originalWrite = res.write.bind(res);
    const originalEnd = res.end.bind(res);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
      const receiptHeader = res.getHeader("PAYMENT-RESPONSE") || res.getHeader("X-PAYMENT-RESPONSE") || null;
      guard.finish(result.token, {
        status: res.statusCode,
        body,
        receiptHeader: receiptHeader ? String(receiptHeader) : null,
        receipt: decodeReceipt(receiptHeader),
      });
    };

    res.write = (chunk, ...args) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return originalWrite(chunk, ...args);
    };
    res.end = (chunk, ...args) => {
      if (chunk && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      finish();
      return originalEnd(chunk, ...args);
    };
    res.on("close", finish);
    return next();
  }

  app.post("/paid/memory", guardMiddleware, payment, async (req, res) => {
    try {
      const result = req.guardCachedBody || await memoryClient.writeAndRead(req.body);
      const body = { paid: true, service_id: serviceId, ...result };
      guard.produced(req.guardToken, body);
      return res.json(body);
    } catch (error) {
      return res.status(502).json({
        error: "memory_backend_failed",
        detail: String(error.message || error).slice(0, 200),
      });
    }
  });

  app.use((error, _req, res, _next) => {
    if (error?.type === "entity.parse.failed" || error instanceof SyntaxError) {
      return res.status(400).json({ error: "invalid_json" });
    }
    return res.status(500).json({ error: "internal_error" });
  });

  return app;
}
