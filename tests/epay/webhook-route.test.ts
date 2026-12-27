import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { POST } from "../../src/app/api/webhooks/epay/route";

const ENV_KEYS = ["EPAY_SECRET_KEY", "EPAY_WEBHOOK_SECRET", "EPAY_API_URL", "EPAY_HTTP_TIMEOUT_MS"] as const;
type EnvSnapshot = Partial<Record<(typeof ENV_KEYS)[number], string>>;

function setTestEnv(values: Record<string, string | undefined>): EnvSnapshot {
  const snapshot: EnvSnapshot = {};
  for (const key of ENV_KEYS) {
    snapshot[key] = process.env[key];
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return snapshot;
}

function restoreEnv(snapshot: EnvSnapshot): void {
  for (const key of ENV_KEYS) {
    const value = snapshot[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function signature(body: string): string {
  return createHmac("sha256", process.env.EPAY_SECRET_KEY!).update(body, "utf8").digest("hex");
}

function request(body: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost:3000/api/webhooks/epay", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

test("rota webhook: sem configuração responde 503 antes de interpretar o corpo", async () => {
  const snapshot = setTestEnv({
    EPAY_SECRET_KEY: undefined,
    EPAY_WEBHOOK_SECRET: undefined,
    EPAY_API_URL: undefined,
    EPAY_HTTP_TIMEOUT_MS: undefined,
  });
  try {
    const response = await POST(request("{}"));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "epay_not_configured" });
  } finally {
    restoreEnv(snapshot);
  }
});

test("rota webhook: recusa corpo acima de 256 KiB sem chamar ePay nem BD", async () => {
  const snapshot = setTestEnv({
    EPAY_SECRET_KEY: "sk_test_route_unit_secret",
    EPAY_WEBHOOK_SECRET: "whsec_route_unit_secret",
    EPAY_API_URL: "https://epay.test/api/v1",
    EPAY_HTTP_TIMEOUT_MS: "1000",
  });
  try {
    const response = await POST(
      request("{}", { "content-length": String(256 * 1024 + 1) })
    );
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "payload_too_large" });
  } finally {
    restoreEnv(snapshot);
  }
});

test("rota webhook: assinatura inválida responde 401 e não consulta pagamento remoto", async () => {
  const snapshot = setTestEnv({
    EPAY_SECRET_KEY: "sk_test_route_unit_secret",
    EPAY_WEBHOOK_SECRET: "whsec_route_unit_secret",
    EPAY_API_URL: "https://epay.test/api/v1",
    EPAY_HTTP_TIMEOUT_MS: "1000",
  });
  try {
    const body = JSON.stringify({ id: "pay_route_test", status: "paid" });
    const response = await POST(
      request(body, { "x-educavelpay-signature": "0".repeat(64) })
    );
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "invalid_signature" });
  } finally {
    restoreEnv(snapshot);
  }
});

test("rota webhook: assinatura callback válida sobre JSON malformado responde 400", async () => {
  const snapshot = setTestEnv({
    EPAY_SECRET_KEY: "sk_test_route_unit_secret",
    EPAY_WEBHOOK_SECRET: "whsec_route_unit_secret",
    EPAY_API_URL: "https://epay.test/api/v1",
    EPAY_HTTP_TIMEOUT_MS: "1000",
  });
  try {
    const body = "{corpo inválido";
    const response = await POST(
      request(body, { "x-educavelpay-signature": signature(body) })
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_json" });
  } finally {
    restoreEnv(snapshot);
  }
});
