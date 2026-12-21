import { createHash } from "node:crypto";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const NONCE_RE = /^0x[0-9a-fA-F]{64}$/;
const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/;

export class PaymentValidationError extends Error {
  constructor(reason) {
    super(reason);
    this.name = "PaymentValidationError";
    this.reason = reason;
  }
}

function fail(reason) {
  throw new PaymentValidationError(reason);
}

export function decodePaymentHeader(header) {
  if (typeof header !== "string" || !header.trim()) fail("missing_payment_signature");
  try {
    return JSON.parse(Buffer.from(header.trim(), "base64url").toString("utf8"));
  } catch {
    fail("malformed_payment_signature");
  }
}

export function validatePaymentPayload(payload, expected, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!payload || typeof payload !== "object") fail("malformed_payment_payload");
  if (payload.x402Version !== 2) fail("unsupported_x402_version");

  const accepted = payload.accepted || {};
  if (accepted.scheme !== "exact") fail("unsupported_scheme");
  if (accepted.network !== expected.network) fail("wrong_network");
  if (String(accepted.amount) !== String(expected.amountAtomic)) fail("wrong_amount");
  if (!ADDRESS_RE.test(accepted.payTo || "") ||
      accepted.payTo.toLowerCase() !== expected.payTo.toLowerCase()) fail("wrong_payee");
  if (!expected.asset || !ADDRESS_RE.test(accepted.asset || "") ||
      accepted.asset.toLowerCase() !== expected.asset.toLowerCase()) fail("wrong_asset");
  if (accepted.extra?.name !== "USDC" || String(accepted.extra?.version) !== "2") fail("wrong_asset_domain");

  const authorization = payload.payload?.authorization || {};
  const signature = payload.payload?.signature || "";
  if (!ADDRESS_RE.test(authorization.from || "")) fail("invalid_payer");
  if (!ADDRESS_RE.test(authorization.to || "") ||
      authorization.to.toLowerCase() !== expected.payTo.toLowerCase()) fail("wrong_authorization_payee");
  if (String(authorization.value) !== String(expected.amountAtomic)) fail("wrong_authorization_amount");
  if (!NONCE_RE.test(authorization.nonce || "")) fail("invalid_nonce");
  if (!SIGNATURE_RE.test(signature)) fail("invalid_signature_format");

  const validAfter = Number(authorization.validAfter);
  const validBefore = Number(authorization.validBefore);
  if (!Number.isSafeInteger(validAfter) || !Number.isSafeInteger(validBefore)) fail("invalid_authorization_window");
  if (validAfter > nowSeconds) fail("authorization_not_yet_valid");
  if (validBefore <= nowSeconds) fail("authorization_expired");
  if (validBefore > nowSeconds + 360) fail("authorization_window_too_long");

  const payer = authorization.from.toLowerCase();
  const nonce = authorization.nonce.toLowerCase();
  return { payer, nonce, replayKey: `${payer}:${nonce}` };
}

export function requestFingerprint(body) {
  return createHash("sha256")
    .update(JSON.stringify([body.namespace, body.key, body.value]))
    .digest("hex");
}

export class RequestGuard {
  constructor({
    ttlMs = 24 * 60 * 60 * 1000,
    awaitingTtlMs = 5 * 60 * 1000,
    maxEntries = 10000,
    now = () => Date.now(),
  } = {}) {
    this.ttlMs = ttlMs;
    this.awaitingTtlMs = awaitingTtlMs;
    this.maxEntries = maxEntries;
    this.now = now;
    this.idempotency = new Map();
    this.payments = new Map();
  }

  cleanup() {
    const now = this.now();
    for (const [key, entry] of this.idempotency) {
      if (entry.expiresAt <= now) this.idempotency.delete(key);
    }
    for (const [key, entry] of this.payments) {
      if (entry.expiresAt <= now) this.payments.delete(key);
    }
    while (this.idempotency.size > this.maxEntries) {
      this.idempotency.delete(this.idempotency.keys().next().value);
    }
    while (this.payments.size > this.maxEntries) {
      this.payments.delete(this.payments.keys().next().value);
    }
  }

  reject(status, error, extra = {}) {
    return { type: "reject", status, body: { error, ...extra } };
  }

  begin({ idempotencyKey, body, paymentHeader, expectedPayment }) {
    this.cleanup();
    if (typeof idempotencyKey !== "string" || !idempotencyKey.trim() || idempotencyKey.length > 200) {
      return this.reject(400, "idempotency_key_required");
    }

    const key = idempotencyKey.trim();
    const fingerprint = requestFingerprint(body);
    const existing = this.idempotency.get(key);

    if (existing && existing.fingerprint !== fingerprint) {
      return this.reject(409, "idempotency_conflict");
    }

    if (!paymentHeader) {
      if (!existing) {
        this.idempotency.set(key, {
          fingerprint,
          state: "awaiting-payment",
          expiresAt: this.now() + this.awaitingTtlMs,
        });
      }
      return {
        type: "proceed",
        token: { key, fingerprint, payment: null, producedBody: null },
      };
    }

    let payment;
    try {
      payment = validatePaymentPayload(decodePaymentHeader(paymentHeader), expectedPayment);
    } catch (error) {
      if (error instanceof PaymentValidationError) {
        return this.reject(402, "invalid_payment", { reason: error.reason });
      }
      throw error;
    }

    if (existing?.state === "completed") {
      if (existing.payer !== payment.payer || existing.replayKey !== payment.replayKey) {
        return this.reject(409, "idempotency_conflict");
      }
      return { type: "cached", response: structuredClone(existing.response) };
    }
    if (existing?.state === "in-progress") {
      return this.reject(409, "idempotency_in_progress");
    }
    if (existing?.state === "produced" && existing.payer && existing.payer !== payment.payer) {
      return this.reject(409, "idempotency_conflict");
    }

    if (this.payments.has(payment.replayKey)) {
      return this.reject(409, "duplicate_payment", { payer: payment.payer, nonce: payment.nonce });
    }

    const expiresAt = this.now() + this.ttlMs;
    this.payments.set(payment.replayKey, { state: "in-progress", expiresAt });
    this.idempotency.set(key, {
      fingerprint,
      state: "in-progress",
      payer: payment.payer,
      replayKey: payment.replayKey,
      body: existing?.state === "produced" ? existing.body : null,
      expiresAt,
    });

    return {
      type: "proceed",
      token: {
        key,
        fingerprint,
        payment,
        producedBody: existing?.state === "produced" ? existing.body : null,
      },
    };
  }

  produced(token, body) {
    if (!token) return;
    token.producedBody = structuredClone(body);
    const entry = this.idempotency.get(token.key);
    if (entry && entry.fingerprint === token.fingerprint) entry.body = structuredClone(body);
  }

  finish(token, { status, body, receiptHeader, receipt }) {
    if (!token?.payment) return;

    const settled = status >= 200 && status < 300 && receipt?.success === true && Boolean(receipt.transaction);
    if (settled) {
      const expiresAt = this.now() + this.ttlMs;
      this.payments.set(token.payment.replayKey, { state: "completed", expiresAt });
      this.idempotency.set(token.key, {
        fingerprint: token.fingerprint,
        state: "completed",
        payer: token.payment.payer,
        replayKey: token.payment.replayKey,
        response: { status, body: structuredClone(body), receiptHeader, receipt: structuredClone(receipt) },
        expiresAt,
      });
      return;
    }

    this.payments.delete(token.payment.replayKey);
    if (token.producedBody) {
      this.idempotency.set(token.key, {
        fingerprint: token.fingerprint,
        state: "produced",
        payer: token.payment.payer,
        replayKey: token.payment.replayKey,
        body: structuredClone(token.producedBody),
        expiresAt: this.now() + this.ttlMs,
      });
    } else {
      this.idempotency.delete(token.key);
    }
  }
}
