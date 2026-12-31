// Server-only callers. Optional, fail-open product analytics. No browser SDK,
// session recordings, commercial values, customer data, emails or raw IDs.
import { createHmac } from "node:crypto";
import { analyticsEnabled, isPublicPage, type PublicPage } from "./analytics-preferences";

export type ProductEvent = "onboarding_opened" | "business_created" | "dashboard_opened" | "product_created" | "sale_completed";

export type AnalyticsInput = {
  event: ProductEvent;
  userId: string;
  businessId?: string;
  entityId: string;
  occurredAt?: string;
  source?: "online" | "offline_sync";
};

function pseudonym(secret: string, kind: string, value: string): string {
  return createHmac("sha256", secret).update(kind + ":" + value).digest("hex");
}

function eventUuid(secret: string, key: string): string {
  const hex = pseudonym(secret, "event", key);
  return [hex.slice(0,8), hex.slice(8,12), "4"+hex.slice(13,16), "8"+hex.slice(17,20), hex.slice(20,32)].join("-");
}

/** No calls or payload construction unless explicitly enabled with valid config. */
export async function captureProductEvent(input: AnalyticsInput): Promise<void> {
  const secret = process.env.POSTHOG_HASH_SECRET;
  const token = process.env.POSTHOG_PROJECT_TOKEN;
  const host = process.env.POSTHOG_HOST;
  if (process.env.POSTHOG_ENABLED !== "true" || !secret || secret.length < 32 ||
      !token?.startsWith("phc_") || !host ||
      host !== "https://eu.i.posthog.com") return;
  if (!input.userId || !input.entityId) return;
  try {
    const timestamp = input.occurredAt ? new Date(input.occurredAt).toISOString() : new Date().toISOString();
    const distinctId = pseudonym(secret,"user",input.userId);
    await fetch(host + "/i/v0/e/", {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(500),
      body: JSON.stringify({
        api_key: token,
        event: input.event,
        distinct_id: distinctId,
        uuid: eventUuid(secret,input.event+":"+distinctId+":"+input.entityId),
        timestamp,
        properties: {
          $process_person_profile: false,
          $geoip_disable: true,
          ...(input.businessId ? {business_key:pseudonym(secret,"business",input.businessId)} : {}),
          ...(input.source ? {source:input.source} : {}),
        },
      }),
    });
  } catch {
    // Never block or roll back the merchant's successful transaction.
  }
}

// Africa/Maputo is UTC+02:00 year-round.
export function maputoDay(): string {
  return new Date(Date.now()+2*60*60*1000).toISOString().slice(0,10);
}

// Public route analytics: no user ID, email, URL query, referring URL or session replay.
export async function captureMarketingPage(page: PublicPage, visitor: string, session: string, visitId: string): Promise<void> {
  if (!analyticsEnabled() || !isPublicPage(page)) return;
  const secret = process.env.POSTHOG_HASH_SECRET!;
  const distinctId = pseudonym(secret, "visitor", visitor);
  try {
    await fetch(process.env.POSTHOG_HOST! + "/i/v0/e/", {
      method: "POST", headers: {"Content-Type": "application/json"},
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(500),
      body: JSON.stringify({
        api_key: process.env.POSTHOG_PROJECT_TOKEN!,
        event: "$pageview", distinct_id: distinctId,
        uuid: eventUuid(secret, "public-page:" + distinctId + ":" + page + ":" + visitId),
        timestamp: new Date().toISOString(),
        properties: {
          $process_person_profile: false, $geoip_disable: true,
          $current_url: "https://contacertamz.site" + page,
          $pathname: page, $session_id: session,
        },
      }),
    });
  } catch { /* never block navigation */ }
}