import type { BaseTransportOptions, Envelope, ErrorEvent, Transport } from "@sentry/core";
import { sanitizeError } from "./sentry-privacy";

// SDK hooks do not cover every envelope category (sessions, logs, metrics, etc.).
// Keep only a sanitized error event at the very last network boundary.
export function errorsOnlyTransport(base: Transport): Transport {
  return {
    send(envelope: Envelope) {
      const item = envelope[1].find(([header]) => header.type === "event");
      const payload: unknown = item?.[1];
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return Promise.resolve({ statusCode: 200 });
      }
      const safe = sanitizeError(payload as ErrorEvent);
      if (!safe?.event_id) return Promise.resolve({ statusCode: 200 });
      return base.send([
        { event_id: safe.event_id, sent_at: new Date().toISOString() },
        [[{ type: "event" }, safe]],
      ]);
    },
    flush(timeout) { return base.flush(timeout); },
  };
}

// Use the SDK's buffering and rate-limit transport with fetch, which exists in
// browser/Edge/Node. No referrer, cookies, extra headers or retry of app data.
export function makePrivateTransport(
  createTransport: typeof import("@sentry/core").createTransport,
): (options: BaseTransportOptions) => Transport {
  return options => errorsOnlyTransport(createTransport(options, async request => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(options.url, {
        method: "POST", body: typeof request.body === "string" ? request.body : new Uint8Array(request.body),
        credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal,
      });
      return {
        statusCode: response.status,
        headers: {
          "x-sentry-rate-limits": response.headers.get("x-sentry-rate-limits"),
          "retry-after": response.headers.get("retry-after"),
        },
      };
    } finally { clearTimeout(timeout); }
  }));
}