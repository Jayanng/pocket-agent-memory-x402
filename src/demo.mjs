import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { x402Client, x402HTTPClient, decodePaymentResponseHeader } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import { decodeEventLog, encodeFunctionData, keccak256, parseAbi, toHex } from "viem";
import {
  ASSET_ADDRESS,
  BASE_SEPOLIA_RPC_URL,
  NETWORK,
  PRICE_ATOMIC,
  checkTerms,
  requireAddress,
} from "./config.mjs";

const port = Number(process.env.DEMO_PORT || 8403);
const base = `http://127.0.0.1:${port}`;
const runId = Date.now();
const namespace = `x402-demo-${runId}`;
const idempotencyKey = `x402-demo-${runId}`;
const value = `paid-exact-probe-${runId}`;
const body = { namespace, key: "probe", value };
const steps = [];

function record(name, result) {
  steps.push({ name, ...result });
  console.log(name, JSON.stringify(result));
}

async function request({ path = "/paid/memory", method = "POST", requestBody = body, key = idempotencyKey, paymentHeader } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (key) headers["Idempotency-Key"] = key;
  if (paymentHeader) headers["PAYMENT-SIGNATURE"] = paymentHeader;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: method === "GET" ? undefined : JSON.stringify(requestBody),
    signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  let parsed = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text.slice(0, 200) };
  }
  return { status: response.status, headers: response.headers, body: parsed };
}

function decodeHeader(header) {
  assert.ok(header, "missing encoded header");
  return JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
}

async function rpc(method, params) {
  const response = await fetch(BASE_SEPOLIA_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json();
  if (payload.error) throw new Error(`Base Sepolia RPC ${method} failed: ${payload.error.message}`);
  return payload.result;
}

const erc20Abi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

async function tokenBalance(address) {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [address] });
  const result = await rpc("eth_call", [{ to: ASSET_ADDRESS, data }, "latest"]);
  return BigInt(result);
}

async function waitForSellerBalance(address, expected) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const balance = await tokenBalance(address);
    if (balance === expected) return balance;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return tokenBalance(address);
}

async function verifySettlement({ transaction, payer, payTo, nonce }) {
  let receipt = null;
  for (let attempt = 0; attempt < 30 && !receipt; attempt += 1) {
    receipt = await rpc("eth_getTransactionReceipt", [transaction]);
    if (!receipt) await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.ok(receipt, "settlement receipt not found");
  assert.equal(receipt.status, "0x1", "settlement transaction failed");

  const transferTopic = keccak256(toHex("Transfer(address,address,uint256)"));
  const transfer = receipt.logs
    .filter((log) => log.address.toLowerCase() === ASSET_ADDRESS.toLowerCase() && log.topics[0] === transferTopic)
    .map((log) => decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics }))
    .find((log) =>
      log.args.from.toLowerCase() === payer.toLowerCase() &&
      log.args.to.toLowerCase() === payTo.toLowerCase() &&
      log.args.value === PRICE_ATOMIC);
  assert.ok(transfer, "matching USDC Transfer log not found");

  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: "authorizationState",
    args: [payer, nonce],
  });
  const used = await rpc("eth_call", [{ to: ASSET_ADDRESS, data }, "latest"]);
  assert.equal(BigInt(used), 1n, "authorization nonce is not marked used");

  return {
    transaction,
    explorer: `https://sepolia.basescan.org/tx/${transaction}`,
    block_number: Number(BigInt(receipt.blockNumber)),
    receipt_status: "success",
    transfer: {
      token: ASSET_ADDRESS,
      from: transfer.args.from,
      to: transfer.args.to,
      amount_atomic: transfer.args.value.toString(),
    },
    authorization_nonce: nonce,
    authorization_used: true,
  };
}

const buyerKey = (process.env.BUYER_PRIVATE_KEY || "").trim();
if (!/^0x[0-9a-fA-F]{64}$/.test(buyerKey)) throw new Error("BUYER_PRIVATE_KEY must be set in .env");
const payTo = requireAddress("PAY_TO");
const account = privateKeyToAccount(buyerKey);

const seller = spawn(process.execPath, ["src/server.mjs"], {
  cwd: new URL("..", import.meta.url),
  env: { ...process.env, PORT: String(port), MEMORY_TRANSPORT: "pocket" },
  stdio: ["ignore", "pipe", "pipe"],
});
let sellerLog = "";
seller.stdout.on("data", (chunk) => { sellerLog += chunk; });
seller.stderr.on("data", (chunk) => { sellerLog += chunk; });

try {
  let health = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (seller.exitCode !== null) throw new Error(`seller exited early: ${sellerLog}`);
    try {
      health = await request({ path: "/health", method: "GET", key: null });
      if (health.status === 200) break;
    } catch {
      // Seller is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(health?.status, 200, `seller did not become healthy: ${sellerLog}`);
  assert.equal(health.body.memory_transport, "pocket");
  record("seller_health", health.body);

  const sellerBefore = await tokenBalance(payTo);

  const unpaid = await request();
  assert.equal(unpaid.status, 402);
  const required = decodeHeader(unpaid.headers.get("PAYMENT-REQUIRED"));
  assert.equal(required.x402Version, 2);
  assert.equal(required.accepts.length, 1);
  assert.equal(required.accepts[0].amount, PRICE_ATOMIC.toString());
  assert.equal(required.accepts[0].network, NETWORK);
  assert.equal(required.accepts[0].payTo.toLowerCase(), payTo.toLowerCase());
  record("unpaid_rejected", { status: unpaid.status, terms: required.accepts[0] });

  const client = new x402Client()
    .register(NETWORK, new ExactEvmScheme(account))
    .registerPolicy((_version, requirements) => checkTerms(requirements, payTo));
  const httpClient = new x402HTTPClient(client);
  const payload = await client.createPaymentPayload(required);
  const paymentHeader = httpClient.encodePaymentSignatureHeader(payload)["PAYMENT-SIGNATURE"];
  const nonce = payload.payload.authorization.nonce;

  const tampered = structuredClone(payload);
  tampered.accepted.amount = "9999";
  tampered.payload.authorization.value = "9999";
  const tamperedHeader = httpClient.encodePaymentSignatureHeader(tampered)["PAYMENT-SIGNATURE"];
  const tamperedResult = await request({ paymentHeader: tamperedHeader });
  assert.equal(tamperedResult.status, 402);
  assert.equal(tamperedResult.body.error, "invalid_payment");
  assert.equal(tamperedResult.body.reason, "wrong_amount");
  record("tampered_amount_rejected", { status: tamperedResult.status, body: tamperedResult.body });

  const badSignature = structuredClone(payload);
  const signature = badSignature.payload.signature;
  badSignature.payload.signature = `${signature.slice(0, 12)}${signature[12] === "0" ? "1" : "0"}${signature.slice(13)}`;
  const badSignatureHeader = httpClient.encodePaymentSignatureHeader(badSignature)["PAYMENT-SIGNATURE"];
  const badSignatureResult = await request({ paymentHeader: badSignatureHeader });
  assert.equal(badSignatureResult.status, 402);
  assert.equal(badSignatureResult.headers.get("PAYMENT-RESPONSE"), null);
  record("bad_signature_rejected", { status: badSignatureResult.status, body: badSignatureResult.body });

  assert.equal(await tokenBalance(payTo), sellerBefore, "invalid payments changed seller balance");

  const paid = await request({ paymentHeader });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.paid, true);
  assert.equal(paid.body.service_id, "agent-memory-store-v1");
  assert.equal(paid.body.namespace, namespace);
  assert.equal(paid.body.value, value);
  assert.equal(paid.body.version, 1);
  assert.equal(paid.body.pocket.transport, "sage-relay");
  assert.deepEqual(
    paid.body.pocket.operations.map((operation) => operation.operation),
    ["identity", "namespace", "write", "read"],
  );
  assert.ok(paid.body.pocket.operations.every((operation) => operation.via === "pocket-relay"));

  const receiptHeader = paid.headers.get("PAYMENT-RESPONSE");
  assert.ok(receiptHeader, "missing PAYMENT-RESPONSE receipt");
  const receipt = decodePaymentResponseHeader(receiptHeader);
  assert.equal(receipt.success, true);
  assert.equal(receipt.payer.toLowerCase(), account.address.toLowerCase());
  assert.equal(receipt.network, NETWORK);
  record("valid_payment_settled", { status: paid.status, body: paid.body, receipt });

  const sellerAfter = await waitForSellerBalance(payTo, sellerBefore + PRICE_ATOMIC);
  assert.equal(sellerAfter, sellerBefore + PRICE_ATOMIC);

  const retry = await request({ paymentHeader });
  assert.equal(retry.status, 200);
  assert.equal(retry.headers.get("Idempotency-Replayed"), "true");
  assert.deepEqual(retry.body, paid.body);
  assert.equal(retry.headers.get("PAYMENT-RESPONSE"), receiptHeader);
  assert.equal(await tokenBalance(payTo), sellerAfter, "idempotent retry charged again");
  record("idempotent_retry_replayed", {
    status: retry.status,
    same_body: true,
    same_receipt: true,
    seller_balance_atomic: sellerAfter.toString(),
  });

  const duplicate = await request({
    key: `${idempotencyKey}-duplicate`,
    requestBody: { namespace: `${namespace}-duplicate`, key: "probe", value: "must-not-write" },
    paymentHeader,
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error, "duplicate_payment");
  assert.equal(await tokenBalance(payTo), sellerAfter, "duplicate payment charged again");
  record("duplicate_payment_rejected", { status: duplicate.status, body: duplicate.body });

  const conflict = await request({
    requestBody: { namespace, key: "probe", value: "different-value" },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error, "idempotency_conflict");
  assert.equal(await tokenBalance(payTo), sellerAfter, "idempotency conflict charged");
  record("idempotency_conflict_rejected", { status: conflict.status, body: conflict.body });

  const settlement = await verifySettlement({
    transaction: receipt.transaction,
    payer: account.address,
    payTo,
    nonce,
  });
  record("settlement_verified_independently", settlement);

  const evidence = {
    date: new Date().toISOString(),
    network: NETWORK,
    pocket_service_id: "agent-memory-store-v1",
    pocket_transport: "SAGE gateway relay",
    payer: account.address,
    payee: payTo,
    price_atomic: PRICE_ATOMIC.toString(),
    seller_balance_before_atomic: sellerBefore.toString(),
    seller_balance_after_atomic: sellerAfter.toString(),
    steps,
    pocket_proof: "https://github.com/Jayanng/pocket-agent-memory-store/blob/main/evidence/proof.md",
  };

  const evidenceIndex = process.argv.indexOf("--evidence");
  if (evidenceIndex >= 0) {
    const evidencePath = process.argv[evidenceIndex + 1];
    if (!evidencePath) throw new Error("--evidence requires a path");
    await mkdir(dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log("evidence_written", evidencePath);
  }
  console.log("FINAL_DEMO_OK", JSON.stringify({
    namespace,
    transaction: receipt.transaction,
    explorer: settlement.explorer,
    pocket_operations: paid.body.pocket.operations,
  }));
} finally {
  seller.kill("SIGTERM");
}
