"use server";

import { createClient } from "@/lib/supabase/server";
import { maputoDay } from "@/lib/product-analytics";
import { captureConsentedProductEvent } from "@/lib/consented-analytics";

/** Invoked only when the authenticated client screen mounts, not on prefetch. */
export async function trackScreenOpened(screen: "onboarding" | "dashboard"): Promise<void> {
  if (process.env.POSTHOG_ENABLED !== "true") return;
  if (screen !== "onboarding" && screen !== "dashboard") return;
  try {
    const supabase = createClient();
    const {data:{user}} = await supabase.auth.getUser();
    if (!user) return;
    const {data:membership,error} = await supabase.from("business_users")
      .select("business_id").eq("user_id",user.id).maybeSingle();
    if (error || (screen === "dashboard" && !membership) ||
        (screen === "onboarding" && membership)) return;
    await captureConsentedProductEvent({
      event: screen === "dashboard" ? "dashboard_opened" : "onboarding_opened",
      userId:user.id,
      businessId:membership?.business_id,
      entityId: maputoDay() + ":" + (membership?.business_id ?? "onboarding"),
    });
  } catch { /* analytics must not affect navigation */ }
}
