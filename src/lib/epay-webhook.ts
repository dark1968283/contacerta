import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EpayApiError,
  extractEpayNotification,
  getEpayPayment,
  isValidEpayPaymentId,
  settleEpayPayment,
  verifyEpayWebhookSignature,
  type EpayRuntimeConfig,
  type FetchLike,
} from "./epay";

export type EpayWebhookHeaders = {
  storeSignature?: string | null;
  callbackSignature?: string | null;
  event?: string | null;
  delivery?: string | null;
};

export type EpayWebhookDeps = {
  config: EpayRuntimeConfig;
  fetchImpl?: FetchLike;
  admin?: SupabaseClient;
};

export type EpayWebhookOutcome = {
  status: number;
  body: Record<string, unknown>;
};

/**
 * Processa um aviso da ePay depois de o corpo bruto ter sido lido.
 *
 * O corpo do aviso só serve para descobrir qual o pagamento a consultar.
 * O estado real (pago/falhado/cancelado, valor, moeda, referência, ambiente)
 * vem sempre de GET /v1/payments/{id}; só depois disso é que o pedido local
 * pode ser confirmado ou rejeitado.
 */
export async function processEpayWebhook(
  rawBody: string,
  headers: EpayWebhookHeaders,
  deps: EpayWebhookDeps
): Promise<EpayWebhookOutcome> {
  if (!rawBody) {
    return { status: 400, body: { error: "invalid_body" } };
  }

  const mode = verifyEpayWebhookSignature(
    rawBody,
    {
      storeSignature: headers.storeSignature,
      callbackSignature: headers.callbackSignature,
    },
    deps.config
  );
  if (!mode) {
    return { status: 401, body: { error: "invalid_signature" } };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "invalid_json" } };
  }

  const notification = extractEpayNotification(payload, mode, {
    event: headers.event,
    delivery: headers.delivery,
  });
  if (!notification) {
    return { status: 400, body: { error: "invalid_notification" } };
  }

  if (notification.kind === "ignored") {
    return { status: 200, body: { ok: true, ignored: true, event: notification.event } };
  }

  if (!isValidEpayPaymentId(notification.paymentId)) {
    return { status: 200, body: { ok: true, ignored: true } };
  }

  let remote;
  try {
    remote = await getEpayPayment(deps.config, notification.paymentId, {
      fetchImpl: deps.fetchImpl,
    });
  } catch (error) {
    if (error instanceof EpayApiError && error.status === 404) {
      // Pagamento desconhecido nesta loja/ambiente: não há nada para aplicar.
      return { status: 200, body: { ok: true, ignored: true, reason: "not_found" } };
    }
    console.error("[epay] webhook: falha ao confirmar estado remoto");
    return { status: 502, body: { error: "epay_unavailable" } };
  }

  try {
    const settled = await settleEpayPayment(remote, {
      config: deps.config,
      admin: deps.admin,
    });
    if (settled.result === "error") {
      // Erro transitório de BD/rede: 500 para a ePay repetir mais tarde.
      // Erros definitivos (configuração inválida) não devem gerar tempestade
      // de repetições; ficam registados e respondemos 200.
      console.error(
        "[epay] webhook: falha ao liquidar pagamento",
        settled.retryable ? "retryable" : "non_retryable"
      );
      if (!settled.retryable) {
        return { status: 200, body: { ok: false, result: "error", retryable: false } };
      }
      return { status: 500, body: { ok: false, result: "error" } };
    }
    return { status: 200, body: { ok: true, result: settled.result } };
  } catch {
    console.error("[epay] webhook: erro inesperado ao liquidar pagamento");
    return { status: 500, body: { error: "settlement_failed" } };
  }
}
