import { test } from "node:test";
import assert from "node:assert/strict";
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "../../src/lib/sentry-privacy";
import { errorsOnlyTransport } from "../../src/lib/sentry-transport";

test("SDK transports sanitized synthetic error only to a mocked transport", async () => {
  const envelopes: unknown[] = [];
  Sentry.init({ ...sentryOptions("https://abcdef@o123.ingest.de.sentry.io/456", "true"),
    transport: () => errorsOnlyTransport({send: async (envelope: unknown) => { envelopes.push(envelope); return {statusCode: 200}; }, flush: async () => true}),
  });
  Sentry.captureException(new Error("PRIVATE-SAMPLE-9184"));
  await Sentry.flush(2000);
  const payload = JSON.stringify(envelopes);
  assert.ok(envelopes.length > 0);
  assert.ok(payload.includes("detalhes sensíveis omitidos"));
  assert.ok(!payload.includes("PRIVATE-SAMPLE-9184"));
  await Sentry.close(1000);
});
