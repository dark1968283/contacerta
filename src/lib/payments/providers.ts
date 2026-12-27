import { epayConfigured } from "@/lib/epay-core";

/**
 * Fornecedores de pagamento da assinatura ContaCerta.
 *
 * Prioridade para novos checkouts:
 *   A. ePay  — gateway principal (checkout alojado, confirmação por webhook/GET)
 *   B. RIHA  — reservado para o futuro; ainda não implementado
 *   C. Manual — apenas para operações administrativas/legado; nunca aparece
 *               no checkout normal do cliente
 *
 * O fornecedor fica gravado em subscription_payments.provider no momento em
 * que o pedido é iniciado. Transacções já iniciadas nunca mudam de provider.
 */
export type PaymentProviderId = "epay" | "riha" | "manual";

export type PaymentProviderConfig = {
  id: PaymentProviderId;
  label: string;
  /** Ordem de preferência (menor = mais prioritário). */
  priority: number;
  automatic: boolean;
  implemented: boolean;
  configured: boolean;
  adminOnly: boolean;
};

export function getPaymentProviderConfigs(
  env: Record<string, string | undefined> = process.env
): PaymentProviderConfig[] {
  return [
    {
      id: "epay",
      label: "ePay",
      priority: 1,
      automatic: true,
      implemented: true,
      configured: epayConfigured(env),
      adminOnly: false,
    },
    {
      id: "riha",
      label: "RIHA",
      priority: 2,
      automatic: true,
      implemented: false,
      configured: false,
      adminOnly: false,
    },
    {
      id: "manual",
      label: "Pagamento manual",
      priority: 3,
      automatic: false,
      implemented: true,
      configured: true,
      adminOnly: true,
    },
  ];
}

/** Gateway automático escolhido para novos checkouts (hoje apenas ePay). */
export function getPrimaryCheckoutProvider(
  env: Record<string, string | undefined> = process.env
): "epay" | null {
  const candidates = getPaymentProviderConfigs(env)
    .filter((provider) => provider.automatic && provider.implemented && provider.configured)
    .sort((a, b) => a.priority - b.priority);

  return candidates[0]?.id === "epay" ? "epay" : null;
}
