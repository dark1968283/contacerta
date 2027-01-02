import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeError, sentryOptions } from "../../src/lib/sentry-privacy";
import type { ErrorEvent } from "@sentry/nextjs";

test("Sentry disabled until opted into a verified EU DSN", () => {
  const dsn = "https://abcdef@o123.ingest.de.sentry.io/456";
  assert.equal(sentryOptions(dsn, "false").dsn, undefined);
  assert.equal(sentryOptions(dsn, "true").dsn, dsn);
  const options=sentryOptions(dsn,"true");
  assert.equal(options.sendDefaultPii,false);
  assert.equal(options.dataCollection.userInfo,false);
  assert.equal(options.dataCollection.urlQueryParams,false);
  assert.equal(options.replaysSessionSampleRate,0);
  assert.equal(options.replaysOnErrorSampleRate,0);
  assert.equal(sentryOptions("https://abc@o123.ingest.us.sentry.io/456", "true").dsn, undefined);
  assert.equal(sentryOptions("https://evil.example/456", "true").dsn, undefined);
});

test("sanitize all request/merchant fields and preserve safe stack location", () => {
  const secret = "PRIVATE-MERCHANT-9827";
  const event: ErrorEvent = { type: undefined, event_id: "123", user: {email: secret},
    message: secret, request: {url:`https://test.example/?token=${secret}`, data: secret},
    extra:{secret}, breadcrumbs: [{message: secret}], contexts:{custom:{secret}}, tags:{merchant:secret},
    exception:{values:[{type:"TypeError",value:secret,stacktrace:{frames:[{filename:`https://test.example/_next/static/chunks/app.js?token=${secret}`,lineno:20,colno:3,vars:{secret},context_line:secret,function:secret,abs_path:secret},{filename:`https://test.example/dashboard/${secret}`}]}}]}};
  const sanitized = sanitizeError(event)!;
  assert.equal(JSON.stringify(sanitized).includes(secret), false);
  assert.equal(sanitized.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename, "_next/static/chunks/app.js");
  assert.equal(sanitized.exception?.values?.[0]?.stacktrace?.frames?.[0]?.lineno,20);
  assert.equal(sanitized.exception?.values?.[0]?.type,"TypeError");
  assert.equal(sanitizeError({type:undefined,message:secret}),null);
});

test("reject potential personal identifiers even inside plausible source paths", () => {
  const filenames = ["src/app/client@example.invalid.ts", "src/app/12345678.ts", "src/app/123e4567-e89b-12d3-a456-426614174000.ts"];
  const event: ErrorEvent = { type: undefined, exception: { values: [{ stacktrace: { frames: filenames.map(filename => ({ filename })) } }] } };
  const safe = sanitizeError(event)!;
  assert.deepEqual(safe.exception?.values?.[0]?.stacktrace?.frames?.map(frame => frame.filename), [undefined, undefined, undefined]);
});
