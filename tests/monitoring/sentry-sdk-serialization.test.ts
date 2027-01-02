import { test } from "node:test";
import assert from "node:assert/strict";
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "../../src/lib/sentry-privacy";
import { makePrivateTransport } from "../../src/lib/sentry-transport";

test("real SDK buffering+serialization sends only an EU error envelope over mocked fetch", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response("", { status: 202 });
  };
  try {
    Sentry.init({
      ...sentryOptions("https://abcdef@o123.ingest.de.sentry.io/456", "true"),
      environment: "test",
      transport: makePrivateTransport(Sentry.createTransport),
    });
    const id = Sentry.captureException(new TypeError("SYNTHETIC_PRIVATE_MARKER"));
    await Sentry.flush(3000);
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /^https:\/\/o123\.ingest\.de\.sentry\.io\/api\/456\/envelope\//);
    assert.equal(calls[0]!.init?.credentials, "omit");
    assert.equal(calls[0]!.init?.referrerPolicy, "no-referrer");
    const body = calls[0]!.init?.body;
    const serialized = typeof body === "string" ? body : Buffer.from(body as Uint8Array).toString("utf8");
    const [rawHeader, rawItemHeader, rawEvent] = serialized.trim().split("\n");
    const header = JSON.parse(rawHeader!);
    const itemHeader = JSON.parse(rawItemHeader!);
    const event = JSON.parse(rawEvent!);
    assert.equal(header.event_id, id);
    assert.equal(itemHeader.type, "event");
    assert.equal(event.event_id, id);
    assert.equal(event.exception.values[0].type, "TypeError");
    assert.equal(event.exception.values[0].value, "ContaCerta: erro de aplicação (detalhes sensíveis omitidos)");
    assert.equal(event.environment, "test");
    assert.equal("trace" in header, false);
    for (const forbidden of ["user", "request", "extra", "breadcrumbs", "contexts", "tags", "message"]) {
      assert.equal(forbidden in event, false);
    }
    assert.equal(serialized.includes("SYNTHETIC_PRIVATE_MARKER"), false);
  } finally {
    await Sentry.close(1000);
    globalThis.fetch = originalFetch;
  }
});