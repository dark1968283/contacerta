import { cache } from "react";
import { createClient } from "./server";
import { computeSubscriptionState } from "@/lib/subscription-state";
export const getSubscriptionState = cache(async (businessId: string) => {
  const db = createClient();
  const [active, latest] = await Promise.all([
    db.from("subscriptions").select("status, current_period_end, plans(name)").eq("business_id", businessId).eq("status", "active").order("created_at", { ascending: false }).limit(5),
    db.from("subscriptions").select("status, current_period_end, plans(name)").eq("business_id", businessId).order("created_at", { ascending: false }).limit(1),
  ]);
  if (active.error || latest.error) throw new Error("Não foi possível verificar o plano neste momento.");
  return computeSubscriptionState([...(latest.data ?? []), ...(active.data ?? [])] as unknown as Parameters<typeof computeSubscriptionState>[0]);
});
