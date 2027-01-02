import { test } from "node:test";
import assert from "node:assert/strict";
import type { Envelope } from "@sentry/core";
import { errorsOnlyTransport, makePrivateTransport } from "../../src/lib/sentry-transport";

test("last network boundary drops sessions, traces, logs, metrics and attachments", async () => {
  const envelopes: Envelope[] = [];
  const safeTransport = errorsOnlyTransport({
    send: async envelope => { envelopes.push(envelope); return { statusCode: 200 }; },
    flush: async () => true,
  });
  for (const type of ["session", "transaction", "log", "metric", "trace_metric", "span", "profile", "replay_event", "attachment", "client_report"]) {
    await safeTransport.send([{ trace: { transaction: "SECRET" } }, [[{ type }, { message: "PRIVATE" }]]] as unknown as Envelope);
  }
  assert.equal(envelopes.length, 0);
  const eventId = "f".repeat(32);
  await safeTransport.send([
    { event_id: eventId, trace: { transaction: "PRIVATE" }, sent_at: "PRIVATE" },
    [
      [{type: "event"}, {
        event_id: eventId, platform: "javascript", message: "PRIVATE", environment: "PRIVATE",
        extra: { merchant: "PRIVATE" },
        request: { url: "https://secret.example/PRIVATE" },
        exception: { values: [{ type: "TypeError", value: "PRIVATE", stacktrace: { frames: [{ filename: "/src/app/example.ts?token=PRIVATE", lineno: 9 }] } }] },
      }],
      [{ type: "attachment", length: 7, filename: "PRIVATE" }, "PRIVATE"],
    ],
  ] as unknown as Envelope);
  assert.equal(envelopes.length, 1);
  const payload = JSON.stringify(envelopes);
  assert.equal(payload.includes("PRIVATE"), false);
  assert.equal(payload.includes("SECRET"), false);
  assert.equal(payload.includes("trace"), true); // sanitized stacktrace, not dynamic sampling context
  assert.equal("trace" in envelopes[0]![0], false);
  assert.equal(envelopes[0]![1].length, 1);
  assert.equal(envelopes[0]![1][0]![0].type, "event");
  assert.match(payload, /src\/app\/example\.ts/);
});

test("the SDK transport network function omits referrer, credentials and unexpected headers", async () => {
  const oldFetch = globalThis.fetch;
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url: String(url), init});
    return new Response("", { status: 202, headers: {"x-sentry-rate-limits": "5:error", "retry-after": "10"} });
  };
  try {
    const fakeCreate = (_options: unknown, request: (payload: { body: string }) => Promise<unknown>) => ({
      send: async (envelope: Envelope) => request({ body: JSON.stringify(envelope) }),
      flush: async () => true,
    });
    const transport = makePrivateTransport(fakeCreate as unknown as typeof import("@sentry/core").createTransport)({
      url: "https://example.invalid/synthetic", recordDroppedEvent: () => {},
    });
    await transport.send([{sent_at: "PRIVATE"}, [[{type: "session"}, {message: "PRIVATE"}]]] as unknown as Envelope);
    assert.equal(calls.length, 0);
    await transport.send([{event_id: "a".repeat(32)}, [[{type: "event"}, { event_id: "a".repeat(32), exception: { values: [{ value: "PRIVATE", type:"Error" }] } }]]] as unknown as Envelope);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://example.invalid/synthetic");
    assert.equal(calls[0]?.init?.credentials, "omit");
    assert.equal(calls[0]?.init?.referrerPolicy, "no-referrer");
    assert.equal(calls[0]?.init?.headers, undefined);
    assert.equal(String(calls[0]?.init?.body).includes("PRIVATE"), false);
  } finally { globalThis.fetch = oldFetch; }
});