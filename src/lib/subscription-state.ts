/**
 * Estado da subscrição para a interface (sidebar, aviso no topo).
 *
 * Regra única, igual à da base de dados (has_active_subscription):
 * activa = status "active" E current_period_end no futuro.
 * Um registo com status "active" mas com o período já terminado está EXPIRADO.
 */

export type SubscriptionKind =
  /** Dentro do prazo. */
  | "active"
  /** Dentro do prazo, mas faltam poucos dias. */
  | "expiring"
  /** O prazo terminou. */
  | "expired"
  /** O negócio nunca teve subscrição activa. */
  | "none";

export type SubscriptionState = {
  kind: SubscriptionKind;
  planName: string | null;
  /** Fim do período (ISO) ou null. */
  periodEnd: string | null;
  /** Dias que faltam (arredondado para cima); null se não aplicável. */
  daysLeft: number | null;
};

export const EXPIRING_SOON_DAYS = 3;

const DAY = 24 * 60 * 60 * 1000;

type SubscriptionRow = {
  status: string;
  current_period_end: string | null;
  plans?: { name: string } | { name: string }[] | null;
};

function planNameOf(row: SubscriptionRow) {
  const plan = Array.isArray(row.plans) ? row.plans[0] : row.plans;
  return plan?.name?.trim() || null;
}

/**
 * `rows` são as subscrições com status "active" do negócio (mais recente primeiro).
 * Basta uma dentro do prazo para o negócio estar activo.
 */
export function computeSubscriptionState(rows: SubscriptionRow[] | null | undefined, now = Date.now()): SubscriptionState {
  const list = rows ?? [];
  if (!list.length) return { kind: "none", planName: null, periodEnd: null, daysLeft: null };

  const valid = list
    .filter((row) => row.status === "active" && row.current_period_end && new Date(row.current_period_end).getTime() > now)
    .sort((a, b) => new Date(b.current_period_end!).getTime() - new Date(a.current_period_end!).getTime())[0];

  if (valid) {
    const daysLeft = Math.max(1, Math.ceil((new Date(valid.current_period_end!).getTime() - now) / DAY));
    return {
      kind: daysLeft <= EXPIRING_SOON_DAYS ? "expiring" : "active",
      planName: planNameOf(valid),
      periodEnd: valid.current_period_end,
      daysLeft,
    };
  }

  const latest = list[0]!;
  const expired = latest.status === "expired" || (latest.status === "active" && latest.current_period_end !== null && Number.isFinite(Date.parse(latest.current_period_end)) && Date.parse(latest.current_period_end) <= now);
  return { kind: expired ? "expired" : "none", planName: planNameOf(latest), periodEnd: latest.current_period_end, daysLeft: null };
}

/** O negócio está impedido de criar vendas, produtos e clientes. */
export function isBlocked(state: SubscriptionState) {
  return state.kind === "expired" || state.kind === "none";
}
