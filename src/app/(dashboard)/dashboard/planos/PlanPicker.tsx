"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Check,
  CreditCard,
  ShieldCheck,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { startEpayPayment } from "./epay-actions";

type Plan = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  monthly_price: number;
  yearly_price: number;
  currency: string;
  limits: Record<string, unknown>;
  features: string[];
};

type Cycle = "monthly" | "yearly";

function formatPrice(amount: number, currency: string) {
  if (amount === 0) return "Grátis";

  return `${amount.toLocaleString("pt-MZ", { maximumFractionDigits: 2 })} ${currency === "MZN" ? "MT" : currency}`;
}

/** Limites mostrados em cada plano (os mesmos que a app aplica). */
const LIMIT_ROWS: { key: string; label: string }[] = [
  { key: "products", label: "Produtos" },
  { key: "sales_per_month", label: "Vendas por mês" },
  { key: "invoices_per_month", label: "Facturas por mês" },
  { key: "clients", label: "Clientes" },
  { key: "users", label: "Quem pode usar" },
];

function limitText(key: string, raw: unknown) {
  const n = raw === undefined || raw === null ? -1 : Number(raw);
  if (!Number.isFinite(n) || n < 0) return "Sem limite";
  if (key === "users") return n <= 1 ? "Só você" : `Você + ${n - 1} funcionários`;
  return `Até ${n.toLocaleString("pt-MZ")}`;
}

function PlanDetails({ plan, highlighted = false }: { plan: Plan; highlighted?: boolean }) {
  return (
    <>
      <section className={`min-w-0 border-t pt-5 ${highlighted ? "border-onbrand/15" : "border-dark-border"}`}>
        <h4 className={`mb-3 text-xs font-semibold uppercase tracking-[0.12em] ${highlighted ? "text-onbrand/75" : "text-dark-muted"}`}>
          Vantagens
        </h4>
        {plan.features.length > 0 ? (
          <ul className="space-y-3">
            {plan.features.map((feature, index) => (
              <li key={`${index}-${feature}`} className="flex items-start gap-2 text-sm leading-5">
                <Check size={17} aria-hidden className={`mt-0.5 shrink-0 ${highlighted ? "text-[#9FF0C6]" : "text-brandGlow"}`} />
                <span>{feature}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">Consulte os detalhes deste plano.</p>
        )}
      </section>
      <section className={`min-w-0 border-t pt-5 ${highlighted ? "border-onbrand/15" : "border-dark-border"}`}>
        <h4 className={`mb-2 text-xs font-semibold uppercase tracking-[0.12em] ${highlighted ? "text-onbrand/75" : "text-dark-muted"}`}>
          Limites
        </h4>
        <dl className={`divide-y ${highlighted ? "divide-onbrand/10" : "divide-dark-border"}`}>
          {LIMIT_ROWS.map(({ key, label }) => {
            const value = limitText(key, plan.limits[key]);
            return (
              <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 py-2.5 text-xs leading-5 sm:text-sm">
                <dt className={highlighted ? "text-onbrand/75" : "text-dark-muted"}>{label}</dt>
                <dd className={`text-right font-semibold tabular-nums ${value === "Sem limite" ? (highlighted ? "text-[#9FF0C6]" : "text-brandGlow") : ""}`}>{value}</dd>
              </div>
            );
          })}
        </dl>
      </section>
    </>
  );
}

function PaidPlanCard({ plan, cycle, checkoutAvailable }: { plan: Plan; cycle: Cycle; checkoutAvailable: boolean }) {
  const reducedMotion = useReducedMotion();
  const highlighted = plan.slug === "profissional";
  const price = cycle === "monthly" ? plan.monthly_price : plan.yearly_price;
  const yearlySaving = plan.monthly_price * 12 - plan.yearly_price;
  const freeMonths = plan.monthly_price > 0 ? yearlySaving / plan.monthly_price : 0;
  return (
    <article
      className={`relative grid min-w-0 content-start gap-5 rounded-[22px] border p-5 lg:row-span-3 lg:[grid-template-rows:subgrid] xl:p-6 ${highlighted
        ? "border-[#267854] bg-gradient-to-br from-[#103F2E] via-[#15543B] to-[#0C3528] text-onbrand shadow-[0_8px_24px_rgba(17,83,58,0.16)]"
        : "border-dark-border bg-dark-surface text-dark-text"}`}
    >
      <header className="flex min-w-0 flex-col">
        <div className="mb-3 flex min-h-7 items-center">
          {highlighted && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C6F5D9] px-2.5 py-1 text-[11px] font-bold text-[#12432D]">
              <Sparkles size={13} aria-hidden /> Recomendado
            </span>
          )}
        </div>
        <h3 className="text-xl font-bold tracking-tight sm:text-2xl">{plan.name}</h3>
        {plan.description && (
          <p className={`mt-2 text-sm leading-5 lg:min-h-[5rem] ${highlighted ? "text-onbrand/80" : "text-dark-muted"}`}>{plan.description}</p>
        )}

        <div className="mt-5">
          <div aria-live="polite" aria-atomic="true">
            <motion.div
              key={cycle}
              initial={reducedMotion ? false : { opacity: 0.55, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.18 }}
              className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0"
            >
              <span className="text-[clamp(1.8rem,3vw,2.45rem)] font-bold leading-none tracking-[-0.055em] tabular-nums">{formatPrice(price, plan.currency)}</span>
              {price > 0 && <span className={`text-xs font-medium ${highlighted ? "text-onbrand/80" : "text-dark-muted"}`}>/ {cycle === "monthly" ? "mês" : "ano"}</span>}
            </motion.div>
          </div>
          <div className={`mt-2 min-h-[3.25rem] space-y-1 text-xs leading-5 ${highlighted ? "text-onbrand/80" : "text-dark-muted"}`}>
            {cycle === "yearly" && plan.yearly_price > 0 ? (
              <>
                <p>Equivale a {formatPrice(plan.yearly_price / 12, plan.currency)}/mês</p>
                {yearlySaving > 0 && <p className={`font-semibold ${highlighted ? "text-[#9FF0C6]" : "text-brandGlow"}`}>{freeMonths === 2 ? "2 meses grátis" : `Poupe ${Math.round(yearlySaving / (plan.monthly_price * 12) * 100)}% por ano`}</p>}
              </>
            ) : <p>Pagamento mensal</p>}
          </div>
        </div>

        {checkoutAvailable ? (
          <form action={startEpayPayment} className="mt-auto pt-1">
            <input type="hidden" name="plan_id" value={plan.id} />
            <input type="hidden" name="billing_cycle" value={cycle} />
            <SubmitButton className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 py-3 text-sm font-semibold transition-colors disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brandGlow ${highlighted ? "bg-[#C6F5D9] text-[#12432D] hover:bg-[#A8EBC4]" : "border border-brandGlow bg-dark-surface text-brandGlow hover:bg-brandGlow/10"}`}>
              Pagar com ePay <ArrowRight size={16} aria-hidden className="shrink-0" />
            </SubmitButton>
          </form>
        ) : (
          <div className="mt-auto rounded-xl border border-current/20 px-3 py-3 text-center text-sm opacity-80">
            Pagamento online indisponível
          </div>
        )}
      </header>
      <PlanDetails plan={plan} highlighted={highlighted} />
    </article>
  );
}

export function PlanPicker({
  plans,
  error,
  checkoutAvailable,
}: {
  plans: Plan[];
  error?: string;
  checkoutAvailable: boolean;
}) {
  const [cycle, setCycle] = useState<Cycle>("monthly");
  const paidPlans = plans.filter((plan) => plan.slug !== "gratis");
  const freePlans = plans.filter((plan) => plan.slug === "gratis");
  const hasTwoFreeMonths = paidPlans.length > 0 && paidPlans.every((plan) =>
    plan.monthly_price > 0 && plan.yearly_price === plan.monthly_price * 10
  );

  return (
    <div className="space-y-6">
      <section className="mx-auto max-w-2xl text-center">
        <h2 className="text-2xl font-bold tracking-tight text-dark-text sm:text-3xl">Um plano para cada fase do seu negócio</h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-dark-muted">
          Escolha as funcionalidades de que precisa para manter as vendas, o stock e as dívidas sob controlo.
        </p>
        {paidPlans.length > 0 && (
          <div role="group" aria-label="Período de pagamento" className="mx-auto mt-5 inline-flex max-w-full items-center gap-1 rounded-full border border-dark-border bg-dark-surface p-1.5">
            {(["monthly", "yearly"] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setCycle(period)}
                aria-pressed={cycle === period}
                className={`flex min-h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGlow sm:px-4 ${cycle === period ? "bg-brandGlow text-dark-bg" : "text-dark-muted hover:bg-dark-elevated"}`}
              >
                {period === "monthly" ? "Mensal" : "Anual"}
                {period === "yearly" && hasTwoFreeMonths && (
                  <span className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-bold ${cycle === period ? "bg-dark-bg/10" : "bg-brandGlow/10 text-brandGlow"}`}>2 meses grátis</span>
                )}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && <div role="alert" className="rounded-xl border border-alert/20 bg-alert/5 p-4 text-sm text-alert">{error}</div>}
      {!checkoutAvailable && paidPlans.length > 0 && (
        <div role="status" className="rounded-xl border border-warning/20 bg-warning/10 p-4 text-sm text-warning">
          O pagamento automático online não está disponível neste momento. Contacte o suporte para concluir a subscrição.
        </div>
      )}

      {paidPlans.length > 0 && (
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
          {paidPlans.map((plan) => <PaidPlanCard key={plan.id} plan={plan} cycle={cycle} checkoutAvailable={checkoutAvailable} />)}
        </div>
      )}

      {freePlans.map((plan) => (
        <details key={plan.id} className="group rounded-2xl border border-dark-border bg-dark-surface p-5 text-dark-text">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-brandGlow [&::-webkit-details-marker]:hidden">
            <div className="min-w-0 flex-1 basis-[180px]">
              <h3 className="text-lg font-bold">{plan.name}</h3>
              {plan.description && <p className="mt-1 text-sm leading-5 text-dark-muted">{plan.description}</p>}
            </div>
            <span className="flex items-center gap-2 text-sm font-semibold text-brandGlow">
              Sem pagamento · Ver detalhes <ChevronDown size={18} aria-hidden className="shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
            </span>
          </summary>
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            <PlanDetails plan={plan} />
          </div>
        </details>
      ))}

      {plans.length === 0 && (
        <div className="rounded-2xl border border-dashed border-dark-border bg-dark-surface p-8 text-center">
          <CreditCard size={28} aria-hidden className="mx-auto text-dark-text/35" />
          <p className="mt-3 font-medium text-dark-text">Ainda não existem planos disponíveis.</p>
          <p className="mt-1 text-sm text-dark-muted">Volte mais tarde ou contacte o suporte.</p>
        </div>
      )}
      <div className="flex items-start justify-center gap-2 px-2 text-center text-xs leading-5 text-dark-muted">
        <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-brandGlow" />
        <p>Preços em meticais. Pagamento seguro na ePay (M-Pesa, e-Mola ou IZI), com activação automática após confirmação.</p>
      </div>
    </div>
  );
}
