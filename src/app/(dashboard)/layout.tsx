import { LogOut } from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { signOut } from "../(auth)/actions";
import { getBusinessContext } from "@/lib/supabase/business";
import { createClient } from "@/lib/supabase/server";
import { loadNotices } from "@/lib/notifications";
import { getSubscriptionState } from "@/lib/supabase/subscription";
import { reactivationConsentEnabled } from "@/lib/reactivation-consent";
import { getReactivationPreference } from "./dashboard/configuracoes/reactivation-actions";
import { ReactivationActivity } from "@/components/retention/ReactivationActivity";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { businessId, businessName } = await getBusinessContext();
  const supabase = createClient();

  const [
    { data: isPlatformAdmin },
    { data: { user } },
    subscription,
    notices,
    reactivationPreference,
  ] = await Promise.all([
    supabase.rpc("is_platform_admin"),
    supabase.auth.getUser(),
    getSubscriptionState(businessId),
    loadNotices(),
    reactivationConsentEnabled() ? getReactivationPreference() : Promise.resolve(null),
  ]);

  // O sino conta só os alertas urgentes e de atenção (não os informativos).
  const noticeIds = [...notices.stock, ...notices.debts, ...notices.subscription, ...notices.payments]
    .filter((n) => n.tone !== "info")
    .map((n) => n.id);

  const userLabel =
    (typeof user?.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "") ||
    user?.email?.split("@")[0] ||
    "Utilizador";

  const avatarUrl =
    typeof user?.user_metadata?.avatar_url === "string"
      ? user.user_metadata.avatar_url
      : "";

  // "active" na base de dados não chega: o período também tem de estar dentro do prazo.
  const planName = subscription.planName || "Free";

  return (
    <AppShell
      businessName={businessName}
      isPlatformAdmin={!!isPlatformAdmin}
      userLabel={userLabel}
      planName={planName}
      subscription={subscription}
      avatarUrl={avatarUrl}
      noticeIds={noticeIds}
      businessId={businessId}
      actions={
        <form action={signOut}>
          <button
            type="submit"
            className="flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium text-dark-muted transition-colors hover:bg-white/5 hover:text-dark-text"
          >
            <LogOut className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Sair</span>
          </button>
        </form>
      }
    >
      {reactivationPreference?.enabled && reactivationPreference.valid && reactivationPreference.canEnable && <ReactivationActivity />}
      {children}
    </AppShell>
  );
}
