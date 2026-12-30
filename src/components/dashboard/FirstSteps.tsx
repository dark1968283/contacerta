"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, ChevronRight, X } from "lucide-react";

type Step = {
  done: boolean;
  title: string;
  hint: string;
  href: string;
  cta: string;
};

const DISMISS_KEY = "contacerta-first-steps-hidden";

/**
 * Guia de primeira utilização: três passos simples com barra de progresso.
 * Desaparece sozinho quando tudo está feito, ou quando o utilizador o esconde.
 */
export function FirstSteps({
  hasProducts,
  hasSales,
  hasCustomers,
}: {
  hasProducts: boolean;
  hasSales: boolean;
  hasCustomers: boolean;
}) {
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    try {
      setHidden(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setHidden(false);
    }
  }, []);

  const steps: Step[] = [
    {
      done: hasProducts,
      title: "Adicione o seu primeiro produto",
      hint: "Nome, preço e quantas unidades tem.",
      href: "/dashboard/produtos/novo",
      cta: "Adicionar",
    },
    {
      done: hasSales,
      title: "Faça a sua primeira venda",
      hint: "Toque no produto e conclua. Leva segundos.",
      href: "/dashboard/vendas/nova",
      cta: "Vender",
    },
    {
      done: hasCustomers,
      title: "Registe um cliente",
      hint: "Para vender a crédito e saber quem lhe deve.",
      href: "/dashboard/clientes/novo",
      cta: "Registar",
    },
  ];

  const doneCount = steps.filter((s) => s.done).length;
  if (hidden || doneCount === steps.length) return null;

  const next = steps.find((s) => !s.done);

  function hide() {
    setHidden(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* ignora */
    }
  }

  return (
    <section
      aria-labelledby="first-steps-title"
      className="rounded-2xl border border-brandGlow/25 bg-gradient-to-br from-brandGlow/[0.10] to-dark-surface p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="first-steps-title" className="text-base font-semibold text-dark-text">
            Primeiros passos
          </h2>
          <p className="mt-0.5 text-sm text-dark-muted">
            {doneCount} de {steps.length} feitos
          </p>
        </div>
        <button
          type="button"
          onClick={hide}
          aria-label="Esconder primeiros passos"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-dark-muted transition hover:bg-white/[0.06] hover:text-dark-text"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className="h-full rounded-full bg-brandGlow transition-all duration-500"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>

      {next && (
        <Link href={next.href} className="mt-3 flex min-h-[58px] items-center gap-3 rounded-xl border border-brandGlow/35 bg-brandGlow/[0.08] px-3 py-3 transition hover:bg-brandGlow/[0.12] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brandGlow">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-brandGlow text-sm font-semibold text-accent">{steps.indexOf(next)+1}</span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-dark-text">{next.title}</span><span className="mt-0.5 block text-xs text-dark-muted">{next.hint}</span></span>
          <ChevronRight className="h-5 w-5 shrink-0 text-accent" aria-hidden />
        </Link>
      )}
      <details className="mt-3 text-sm text-dark-muted">
        <summary className="cursor-pointer py-1 font-medium">Ver os três passos</summary>
        <ol className="mt-2 space-y-2">
          {steps.map((step) => <li key={step.title} className="flex items-center gap-2 py-1">
            {step.done ? <><Check className="h-4 w-4 shrink-0 text-accent" aria-hidden /><span>{step.title}</span></> : <Link href={step.href} className="underline underline-offset-4">{step.title}</Link>}
          </li>)}
        </ol>
      </details>
    </section>
  );
}
