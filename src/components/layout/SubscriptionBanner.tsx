import Link from "next/link";
import { AlertTriangle, Clock3 } from "lucide-react";
import { BUSINESS_TIMEZONE } from "@/lib/timezone";
import { isBlocked, type SubscriptionState } from "@/lib/subscription-state";

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("pt-MZ", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: BUSINESS_TIMEZONE,
  });
}

/**
 * Faixa visível em todas as páginas quando o plano terminou (ou está quase a
 * terminar). Diz o que acontece e leva directamente à renovação.
 */
export function SubscriptionBanner({ state }: { state: SubscriptionState }) {
  if (state.kind === "active") return null;

  const blocked = isBlocked(state);
  const plan = state.planName ? `Plano ${state.planName}` : "O seu plano";

  const title =
    state.kind === "none"
      ? "Este negócio não tem um plano activo"
      : blocked
        ? "O seu plano expirou. Os seus dados continuam guardados."
        : `${plan} termina ${state.daysLeft === 1 ? "amanhã" : `em ${state.daysLeft} dias`}`;

  const description = blocked
    ? (state.kind === "none" ? "Escolha um plano para registar vendas, produtos e clientes. Pode consultar os dados existentes e receber pagamentos de dívidas." : "Renove para voltar a registar vendas, produtos e clientes. Continua a poder consultar os seus dados e receber pagamentos de dívidas.")
    : `Renove até ${formatDate(state.periodEnd)} para não ficar sem poder vender.`;

  const Icon = blocked ? AlertTriangle : Clock3;

  return (
    <div className="px-4 pt-3 sm:px-6">
      <div
        role={blocked ? "alert" : "status"}
        className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${
          blocked ? "border-warning/35 bg-warning/[0.08]" : "border-warning/30 bg-warning/[0.08]"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className={"text-warning"}>
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-dark-text">{title}</p>
            <p className="mt-0.5 text-dark-muted">{description}</p>
          </div>
        </div>
        <Link
          href="/dashboard/planos"
          prefetch={false}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-onbrand shadow-lg shadow-brand/20 transition-colors hover:bg-brand/90"
        >
          {state.kind === "none" ? "Escolher plano" : "Renovar plano"}
        </Link>
      </div>
    </div>
  );
}
