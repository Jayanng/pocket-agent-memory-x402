import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.mjs";
import { RequestGuard, decodePaymentHeader, validatePaymentPayload } from "../src/guards.mjs";
import { createMemoryClient } from "../src/memory.mjs";

const payTo = "0x61aAFc67221f7193E334aAA6Da2044b58a3997FD";
const payer = "0x5A54FE70f9f70055A934e6AeF22EDA3F451C373B";
const asset = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const network = "eip155:84532";
const validSignature = `0x${"11".repeat(65)}`;
const expectedPayment = { network, payTo, amountAtomic: 10000n, asset };

function paymentPayload(overrides = {}) {
  const payload = {
    x402Version: 2,
    accepted: {
      scheme: "exact",
      network,
      amount: "10000",
      asset,
      payTo,
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    },
    payload: {
      signature: validSignature,
      authorization: {
        from: payer,
        to: payTo,
        value: "10000",
        validAfter: "0",
        validBefore: String(Math.floor(Date.now() / 1000) + 300),
        nonce: `0x${"ab".repeat(32)}`,
      },
    },
  };
  return { ...payload, ...overrides };
}

function encode(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

test("payment validation accepts exact terms and rejects tampering", () => {
  const valid = validatePaymentPayload(paymentPayload(), expectedPayment);
  assert.equal(valid.payer, payer.toLowerCase());

  const tamperedAmount = paymentPayload();
  tamperedAmount.accepted.amount = "9999";
  tamperedAmount.payload.authorization.value = "9999";
  assert.throws(
    () => validatePaymentPayload(tamperedAmount, expectedPayment),
    /wrong_amount/,
  );

  const wrongPayee = paymentPayload();
  wrongPayee.accepted.payTo = "0x2222222222222222222222222222222222222222";
  wrongPayee.payload.authorization.to = wrongPayee.accepted.payTo;
  assert.throws(
    () => validatePaymentPayload(wrongPayee, expectedPayment),
    /wrong_payee/,
  );

  const expired = paymentPayload();
  expired.payload.authorization.validBefore = "1";
  assert.throws(
    () => validatePaymentPayload(expired, expectedPayment),
    /authorization_expired/,
  );
  assert.throws(() => decodePaymentHeader("not-json"), /malformed_payment_signature/);
});

test("Pocket memory client relays identity, namespace, write, and read", async () => {
  const calls = [];
  const responses = [
    { status: 500, body: { error: "relay send failed" } },
    { status: 200, body: { service_id: "agent-memory-store-v1" } },
    { status: 201, body: { namespace: "demo", token: "secret-token" } },
    { status: 201, body: { namespace: "demo", key: "probe", value: "hello", version: 1 } },
    { status: 200, body: { namespace: "demo", key: "probe", value: "hello", version: 1 } },
  ];
  const client = createMemoryClient({
    transport: "pocket",
    gatewayUrl: "http://127.0.0.1:3069/v1",
    serviceId: "agent-memory-store-v1",
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      const next = responses.shift();
      return { ok: next.status < 300, status: next.status, text: async () => JSON.stringify(next.body) };
    },
  });

  const result = await client.writeAndRead({ namespace: "demo", key: "probe", value: "hello" });
  assert.equal(result.value, "hello");
  assert.equal(result.pocket.transport, "sage-relay");
  assert.deepEqual(result.pocket.operations.map((item) => item.operation), ["identity", "namespace", "write", "read"]);
  assert.ok(calls.every((call) => call.options.headers["Target-Service-Id"] === "agent-memory-store-v1"));
  assert.ok(calls.every((call) => call.url.startsWith("http://127.0.0.1:3069/v1/v1/")));
  assert.equal(JSON.stringify(result).includes("secret-token"), false);
});

async function withApp(run) {
  let memoryCalls = 0;
  let paymentCalls = 0;
  const memoryClient = {
    transport: "pocket",
    async writeAndRead(body) {
      memoryCalls += 1;
      return {
        ...body,
        version: 1,
        pocket: {
          transport: "sage-relay",
          service_id: "agent-memory-store-v1",
          operations: [
            { operation: "identity", status: 200, via: "pocket-relay" },
            { operation: "namespace", status: 201, via: "pocket-relay" },
            { operation: "write", status: 201, via: "pocket-relay" },
            { operation: "read", status: 200, via: "pocket-relay" },
          ],
        },
      };
    },
  };
  const payment = (req, res, next) => {
    paymentCalls += 1;
    const header = req.get("PAYMENT-SIGNATURE");
    if (!header) return res.status(402).json({ error: "Payment required" });
    const payload = decodePaymentHeader(header);
    if (payload.payload.signature !== validSignature) {
      return res.status(402).json({ error: "invalid_signature" });
    }
    res.setHeader("PAYMENT-RESPONSE", Buffer.from(JSON.stringify({
      success: true,
      payer,
      transaction: `0x${"cd".repeat(32)}`,
      network,
    })).toString("base64url"));
    return next();
  };
  const app = createApp({
    payment,
    memoryClient,
    guard: new RequestGuard(),
    expectedPayment,
    network,
    price: "$0.01",
    serviceId: "agent-memory-store-v1",
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, counts: () => ({ memoryCalls, paymentCalls }) });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(base, { key = "demo-key", body, paymentHeader } = {}) {
  const headers = { "Content-Type": "application/json", "Idempotency-Key": key };
  if (paymentHeader) headers["PAYMENT-SIGNATURE"] = paymentHeader;
  const response = await fetch(`${base}/paid/memory`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, body: await response.json() };
}

test("final flow rejects invalid payments, settles once, replays idempotently, rejects duplicates", async () => {
  await withApp(async ({ base, counts }) => {
    const body = { namespace: "demo-namespace", key: "probe", value: "hello" };
    const validHeader = encode(paymentPayload());

    const unpaid = await post(base, { body });
    assert.equal(unpaid.status, 402);
    assert.deepEqual(counts(), { memoryCalls: 0, paymentCalls: 1 });

    const tampered = paymentPayload();
    tampered.accepted.amount = "9999";
    tampered.payload.authorization.value = "9999";
    const tamperedResult = await post(base, { body, paymentHeader: encode(tampered) });
    assert.equal(tamperedResult.status, 402);
    assert.equal(tamperedResult.body.reason, "wrong_amount");
    assert.deepEqual(counts(), { memoryCalls: 0, paymentCalls: 1 });

    const badSignature = paymentPayload();
    badSignature.payload.signature = `0x${"22".repeat(65)}`;
    const badSignatureResult = await post(base, { body, paymentHeader: encode(badSignature) });
    assert.equal(badSignatureResult.status, 402);
    assert.deepEqual(counts(), { memoryCalls: 0, paymentCalls: 2 });

    const paid = await post(base, { body, paymentHeader: validHeader });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.pocket.transport, "sage-relay");
    assert.ok(paid.headers.get("PAYMENT-RESPONSE"));
    assert.deepEqual(counts(), { memoryCalls: 1, paymentCalls: 3 });

    const unpaidRetry = await post(base, { body });
    assert.equal(unpaidRetry.status, 402);
    assert.deepEqual(counts(), { memoryCalls: 1, paymentCalls: 4 });

    const retry = await post(base, { body, paymentHeader: validHeader });
    assert.equal(retry.status, 200);
    assert.equal(retry.headers.get("Idempotency-Replayed"), "true");
    assert.deepEqual(retry.body, paid.body);
    assert.equal(retry.headers.get("PAYMENT-RESPONSE"), paid.headers.get("PAYMENT-RESPONSE"));
    assert.deepEqual(counts(), { memoryCalls: 1, paymentCalls: 4 });

    const duplicate = await post(base, {
      key: "another-key",
      body: { namespace: "another-namespace", key: "probe", value: "must-not-write" },
      paymentHeader: validHeader,
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error, "duplicate_payment");
    assert.deepEqual(counts(), { memoryCalls: 1, paymentCalls: 4 });

    const conflict = await post(base, {
      body: { ...body, value: "different" },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, "idempotency_conflict");
    assert.deepEqual(counts(), { memoryCalls: 1, paymentCalls: 4 });
  });
});
