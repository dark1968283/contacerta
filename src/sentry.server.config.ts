import * as Sentry from "@sentry/nextjs";
import { serverSentryOptions } from "./lib/sentry-privacy";
import { makePrivateTransport } from "./lib/sentry-transport";
const options = serverSentryOptions(process.env.NEXT_RUNTIME, process.env.SENTRY_DSN, process.env.SENTRY_SERVER_ENABLED);
if (options.dsn) {
  try { Sentry.init({ ...options, transport: makePrivateTransport(Sentry.createTransport) }); } catch {
    // Diagnostics must never prevent the application from starting.
  }
}
