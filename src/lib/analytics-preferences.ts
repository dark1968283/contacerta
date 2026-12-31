import { createHmac, randomBytes } from "node:crypto";

export const ANALYTICS_COOKIES = { choice: "cc_analytics_choice", visitor: "cc_analytics_visitor", session: "cc_analytics_session", account: "cc_analytics_account" } as const;
export type Choice = "yes" | "no";
export type PublicPage = "/" | "/signup" | "/login" | "/verificar-email";
export function isPublicPage(value: string): value is PublicPage {
  return ["/", "/signup", "/login", "/verificar-email"].includes(value);
}
export function analyticsEnabled(): boolean {
  return process.env.POSTHOG_ENABLED === "true" &&
    (process.env.POSTHOG_HASH_SECRET?.length ?? 0) >= 32 &&
    !!process.env.POSTHOG_PROJECT_TOKEN?.startsWith("phc_") &&
    process.env.POSTHOG_HOST === "https://eu.i.posthog.com";
}
export function accountChoice(value: string | undefined, userId: string, secret: string): Choice | null {
  if (!secret || !userId) return null;
  for (const choice of ["yes", "no"] as const) {
    if (value === accountCookie(userId, choice, secret)) return choice;
  }
  return null;
}
export function accountCookie(userId: string, choice: Choice, secret: string): string {
  return choice + "." + createHmac("sha256", secret).update("consent:" + userId + ":" + choice).digest("hex");
}
export function validVisitId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
// UUIDv7 session ID: timestamp first, plus random bits. Rotate after inactivity or 24h.
export function marketingSession(previous: string | undefined, now = Date.now()): string {
  const parts = previous?.split(".");
  if (parts?.length === 2 && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(parts[0]!)) {
    const start = parseInt(parts[0]!.replace(/-/g, "").slice(0, 12), 16);
    const last = Number(parts[1]);
    if (Number.isFinite(last) && start <= last && last <= now &&
        now-last < 30*60*1000 && now-start < 24*60*60*1000) return parts[0] + "." + now;
  }
  const hex = now.toString(16).padStart(12, "0") + randomBytes(10).toString("hex");
  const id = [hex.slice(0,8),hex.slice(8,12),"7"+hex.slice(13,16),"8"+hex.slice(17,20),hex.slice(20,32)].join("-");
  return id + "." + now;
}