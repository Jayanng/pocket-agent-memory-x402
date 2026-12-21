export function createMemoryClient({
  transport = "pocket",
  backendUrl,
  gatewayUrl,
  serviceId = "agent-memory-store-v1",
  fetchImpl = fetch,
  timeoutMs = 30000,
} = {}) {
  if (!["pocket", "direct"].includes(transport)) {
    throw new Error(`MEMORY_TRANSPORT must be pocket or direct: ${transport}`);
  }
  const baseUrl = (transport === "pocket" ? gatewayUrl : backendUrl || "").replace(/\/$/, "");
  if (!baseUrl) throw new Error(transport === "pocket" ? "POCKET_GATEWAY_URL is required" : "BACKEND_URL is required");
  const via = transport === "pocket" ? "pocket-relay" : "direct-backend";

  async function request(method, path, body) {
    const headers = { "Content-Type": "application/json" };
    if (transport === "pocket") headers["Target-Service-Id"] = serviceId;
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let parsed = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text.slice(0, 200) };
    }
    if (!response.ok) {
      const detail = parsed?.error?.code || parsed?.error || parsed?.raw || response.statusText;
      const error = new Error(`memory ${method} ${path} failed ${response.status}: ${String(detail).slice(0, 200)}`);
      error.status = response.status;
      throw error;
    }
    return { status: response.status, body: parsed };
  }

  async function identity(operations) {
    try {
      const result = await request("GET", "/v1/identity");
      operations.push({ operation: "identity", status: result.status, via });
      return result.body;
    } catch (error) {
      if (transport !== "pocket" || !(error.status >= 500)) throw error;
      const result = await request("GET", "/v1/identity");
      operations.push({ operation: "identity", status: result.status, via, retry: true });
      return result.body;
    }
  }

  return {
    transport,
    serviceId,
    async writeAndRead({ namespace, key, value }) {
      const operations = [];
      const service = await identity(operations);
      if (service.service_id !== serviceId) {
        throw new Error(`memory identity mismatch: expected ${serviceId}, got ${service.service_id || "none"}`);
      }

      const created = await request("POST", "/v1/namespaces", { namespace });
      operations.push({ operation: "namespace", status: created.status, via });
      const token = created.body.token;
      if (!token) throw new Error("memory namespace response did not include a token");

      const written = await request(
        "PUT",
        `/v1/memory/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`,
        { token, value },
      );
      operations.push({ operation: "write", status: written.status, via });

      const read = await request(
        "GET",
        `/v1/memory/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}?token=${encodeURIComponent(token)}`,
      );
      operations.push({ operation: "read", status: read.status, via });
      if (JSON.stringify(read.body.value) !== JSON.stringify(value)) {
        throw new Error("memory read back mismatch");
      }

      return {
        namespace,
        key,
        value: read.body.value,
        version: read.body.version,
        pocket: {
          transport: transport === "pocket" ? "sage-relay" : "direct-backend",
          service_id: serviceId,
          operations,
        },
      };
    },
  };
}
