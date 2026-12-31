import { cookies } from "next/headers";
import { captureProductEvent, type AnalyticsInput } from "./product-analytics";
import { accountChoice, ANALYTICS_COOKIES, analyticsEnabled } from "./analytics-preferences";

export async function captureConsentedProductEvent(input: AnalyticsInput): Promise<void> {
  if (!analyticsEnabled()) return;
  try {
    if (accountChoice(cookies().get(ANALYTICS_COOKIES.account)?.value, input.userId, process.env.POSTHOG_HASH_SECRET ?? "") !== "yes") return;
    await captureProductEvent(input);
  } catch { /* optional analytics must never interrupt a transaction */ }
}