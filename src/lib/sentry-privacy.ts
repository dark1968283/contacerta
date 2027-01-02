import type { ErrorEvent, ExhaustiveDataCollection } from "@sentry/nextjs";

// No merchant, request, banking, session or AI content leaves ContaCerta.
export const dataCollection = {
  userInfo: false, cookies: false, httpHeaders: { request: false, response: false },
  httpBodies: [], urlQueryParams: false, graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false }, mcp: { inputs: false, outputs: false },
  databaseQueryData: false, queues: false, stackFrameVariables: false, frameContextLines: 0,
} satisfies ExhaustiveDataCollection;

const errorTypes = new Set(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError"]);
function safeFile(value?: string): string | undefined {
  if (!value) return undefined;
  const path = value.split(/[?#]/, 1)[0]?.replace(/\\/g, "/") ?? "";
  // Keep framework build/source filenames, not arbitrary request paths.
  const match = path.match(/(?:^|\/)((?:_next\/static\/chunks|\.next\/server|src\/app|src\/lib|src\/components|node_modules)\/[A-Za-z0-9_.\/()\[\]@+-]+\.(?:js|mjs|cjs|jsx|tsx?|map))/);
  const filename = match?.[1];
  if (!filename || /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|(?:^|[\/._-])\d{7,}(?:[\/._-]|$)|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(filename)) return undefined;
  return filename;
}
export function sanitizeError(event: ErrorEvent): ErrorEvent | null {
  const values = event.exception?.values;
  if (!values?.length) return null;
  return {
    type: undefined, event_id: /^[a-f0-9]{32}$/i.test(event.event_id ?? "") ? event.event_id : undefined, timestamp: typeof event.timestamp === "number" && Number.isFinite(event.timestamp) ? event.timestamp : undefined,
    platform: "javascript", level: "error", environment: /^(production|preview|development|test|staging)$/.test(event.environment ?? "") ? event.environment : undefined,
    release: /^[a-f0-9]{7,64}$/i.test(event.release ?? "") ? event.release : undefined,
    exception: { values: values.map(value => ({
      type: value.type && errorTypes.has(value.type) ? value.type : "Error",
      value: "ContaCerta: erro de aplicação (detalhes sensíveis omitidos)",
      stacktrace: { frames: value.stacktrace?.frames?.map(frame => ({
        filename: safeFile(frame.filename), lineno: Number.isSafeInteger(frame.lineno) ? frame.lineno : undefined, colno: Number.isSafeInteger(frame.colno) ? frame.colno : undefined,
        in_app: typeof frame.in_app === "boolean" ? frame.in_app : undefined,
      })) },
    })) },
  };
}
export function sentryOptions(dsn: string | undefined, enabled: string | undefined) {
  return {
    dsn: enabled === "true" && dsn?.match(/^https:\/\/[a-z0-9]+@o\d+\.ingest\.de\.sentry\.io\/\d+$/i) ? dsn : undefined,
    // Sentry 11 uses exhaustive dataCollection (sendDefaultPii was removed).
    // Preserve false as an explicit compatibility guard; dataCollection and beforeSend enforce privacy.
    sendDefaultPii: false, dataCollection, beforeSend: sanitizeError, tracesSampleRate: 0,
    maxBreadcrumbs: 0, sendClientReports: false, beforeSendLog: () => null, beforeSendMetric: () => null, tracePropagationTargets: [],
    replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0,
  };
}


/** ContaCerta diagnostics is private, Node-only, opt-in and bound to its EU project. */
export function serverSentryOptions(runtime: string | undefined, dsn: string | undefined, enabled: string | undefined) {
  const allowed = runtime === "nodejs" && enabled === "true" && dsn?.endsWith("/4512680274690128");
  return sentryOptions(dsn, allowed ? "true" : undefined);
}
