import { DashboardContent } from "@/components/dashboard/DashboardContent";
import { getBusinessContext } from "@/lib/supabase/business";
import { createClient } from "@/lib/supabase/server";
import { getSubscriptionState } from "@/lib/supabase/subscription";
import { isBlocked } from "@/lib/subscription-state";

export default async function DashboardPage({ searchParams }: { searchParams: { periodo?: string; senha?: string } }) {
  const { userId, businessId } = await getBusinessContext();
  const subscription = await getSubscriptionState(businessId);
  return <DashboardContent blocked={isBlocked(subscription)} searchParams={searchParams} userId={userId} businessId={businessId} supabase={createClient()} />;
}
