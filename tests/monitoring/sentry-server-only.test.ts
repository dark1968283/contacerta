import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { serverSentryOptions } from "../../src/lib/sentry-privacy";

const dsn = "https://abc123@o123.ingest.de.sentry.io/4512680274690128";

test("server monitoring requires explicit private opt-in, Node.js and exact EU project", () => {
  assert.equal(serverSentryOptions("nodejs", dsn, undefined).dsn, undefined);
  assert.equal(serverSentryOptions("nodejs", dsn, "false").dsn, undefined);
  assert.equal(serverSentryOptions("nodejs", dsn, "TRUE").dsn, undefined);
  assert.equal(serverSentryOptions("edge", dsn, "true").dsn, undefined);
  assert.equal(serverSentryOptions(undefined, dsn, "true").dsn, undefined);
  assert.equal(serverSentryOptions("nodejs", dsn.replace("4512680274690128","99"), "true").dsn, undefined);
  assert.equal(serverSentryOptions("nodejs", dsn.replace("ingest.de","ingest.us"), "true").dsn, undefined);
  assert.equal(serverSentryOptions("nodejs", dsn, "true").dsn, dsn);
});

test("no browser or Edge initialization, no public Sentry configuration or error-boundary capture", () => {
  for (const path of ["src/instrumentation-client.ts", "src/sentry.edge.config.ts", "src/lib/sentry-browser.ts"]) {
    assert.equal(existsSync(path), false);
  }
  const init = readFileSync("src/instrumentation.ts","utf8");
  const server = readFileSync("src/sentry.server.config.ts","utf8");
  const dashboard = readFileSync("src/app/(dashboard)/error.tsx","utf8");
  assert.ok(init.includes('NEXT_RUNTIME === "nodejs"'));
  assert.ok(init.includes('SENTRY_SERVER_ENABLED === "true"'));
  assert.ok(server.includes("process.env.SENTRY_DSN"));
  assert.ok(![init,server,dashboard].join("\n").includes("NEXT_PUBLIC_SENTRY"));
  assert.ok(!dashboard.includes("captureBrowserException"));
  assert.match(readFileSync("next.config.js","utf8"), /tunnelRoute:\s*false/);
  assert.equal(existsSync("src/app/sentry-tunnel"), false);
});

test("actual Node instrumentation only sends sanitized error via private, mocked transport", async () => {
  const fetchBefore = globalThis.fetch;
  const env = { ...process.env };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const sdk = await import("@sentry/nextjs");
  const { register } = await import("../../src/instrumentation");
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return new Response("", { status: 200 }); };
  try {
    process.env.NEXT_RUNTIME = "edge";
    process.env.SENTRY_SERVER_ENABLED = "true";
    process.env.SENTRY_DSN = dsn;
    await register();
    assert.equal(sdk.getClient(), undefined);
    process.env.NEXT_RUNTIME = "nodejs";
    process.env.SENTRY_SERVER_ENABLED = "false";
    await register();
    assert.equal(sdk.getClient(), undefined);
    process.env.SENTRY_SERVER_ENABLED = "true";
    await register();
    assert.ok(sdk.getClient());
    sdk.withScope(scope => {
      scope.setUser({email:"PRIVATE@EXAMPLE.TEST", ip_address:"198.51.100.42"});
      scope.setTag("merchant", "PRIVATE_MERCHANT");
      sdk.captureException(new RangeError("PRIVATE_MERCHANT_ERROR"));
    });
    await sdk.flush(3000);
    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.url.startsWith("https://o123.ingest.de.sentry.io/api/4512680274690128/envelope/"));
    assert.equal(calls[0]!.init?.credentials, "omit");
    assert.equal(calls[0]!.init?.headers, undefined);
    const serialized = String(calls[0]!.init?.body);
    assert.ok(!serialized.includes("PRIVATE"));
    assert.ok(!serialized.includes("198.51.100.42"));
    assert.ok(serialized.includes("RangeError"));
  } finally {
    await sdk.close(1000);
    globalThis.fetch = fetchBefore;
    for (const key of ["NEXT_RUNTIME", "SENTRY_SERVER_ENABLED", "SENTRY_DSN"] as const) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  }
});