export async function register() {
  // Only the Node.js server can initialise diagnostics. Browser and Edge stay off.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.SENTRY_SERVER_ENABLED === "true") {
    try { await import("./sentry.server.config"); } catch {
      // Monitoring must never prevent the application from starting.
    }
  }
}
