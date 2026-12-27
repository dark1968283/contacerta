import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "./supabase/server";
import {
  describeEpayFailure,
  isValidEpayPaymentId,
  readEpayConfig,
  validateEpayPaymentForLocal,
  type EpayPayment,
  type EpayRuntimeConfig,
} from "./epay-core";

export * from "./epay-core";

export type EpayLocalPayment = {
  id: string;
  business_id: string;
  subscription_id: string;
  plan_id: string;
  amount: number;
  currency: string;
  status: string;
  reference: string;
  provider: string | null;
  provider_payment_id: string | null;
  provider_checkout_url: string | null;
  provider_status: string | null;
  provider_livemode: boolean | null;
  provider_paid_at: string | null;
  reconciliation_required: boolean;
  reconciliation_reason: string | null;
  reconciliation_flagged_at: string | null;
  notes: string | null;
  created_at: string;
};

export type EpaySettlementResult =
  | { result: "confirmed"; paymentId: string }
  | { result: "already"; paymentId: string; status: string }
  | { result: "pending"; paymentId: string }
  | { result: "rejected"; paymentId: string; reason: string }
  | { result: "reconciliation"; paymentId: string; reason: string }
  | { result: "invalid"; paymentId: string; reason: string }
  | { result: "not_found" }
  | { result: "error"; message: string; retryable: boolean };

export type EpaySettlementDeps = {
  admin?: SupabaseClient;
  config?: EpayRuntimeConfig | null;
};

const LOCAL_COLUMNS =
  "id, business_id, subscription_id, plan_id, amount, currency, status, reference, provider, provider_payment_id, provider_checkout_url, provider_status, provider_livemode, provider_paid_at, reconciliation_required, reconciliation_reason, reconciliation_flagged_at, notes, created_at";

type DbError = { message?: string } | null;

function getAdmin(deps: EpaySettlementDeps): SupabaseClient {
  return deps.admin ?? (createAdminClient() as unknown as SupabaseClient);
}

function getConfig(deps: EpaySettlementDeps): EpayRuntimeConfig | null {
  return deps.config === undefined ? readEpayConfig() : deps.config;
}

async function loadLocalByRemoteId(
  admin: SupabaseClient,
  remoteId: string
): Promise<{ data: EpayLocalPayment | null; error: DbError }> {
  const { data, error } = await admin
    .from("subscription_payments")
    .select(LOCAL_COLUMNS)
    .eq("provider", "epay")
    .eq("provider_payment_id", remoteId)
    .maybeSingle<EpayLocalPayment>();
  return { data: data ?? null, error };
}

async function loadLocalById(
  admin: SupabaseClient,
  paymentId: string
): Promise<{ data: EpayLocalPayment | null; error: DbError }> {
  const { data, error } = await admin
    .from("subscription_payments")
    .select(LOCAL_COLUMNS)
    .eq("id", paymentId)
    .eq("provider", "epay")
    .maybeSingle<EpayLocalPayment>();
  return { data: data ?? null, error };
}

/**
 * Recupera o caso em que a ePay criou o pagamento mas a resposta HTTP se
 * perdeu (timeout): procura o pedido local pela referência única, valida-o
 * e só depois associa o id remoto. Nunca altera o provider.
 */
async function findLocalByReference(
  admin: SupabaseClient,
  reference: string
): Promise<{ data: EpayLocalPayment | null; error: DbError }> {
  const { data, error } = await admin
    .from("subscription_payments")
    .select(LOCAL_COLUMNS)
    .eq("provider", "epay")
    .eq("reference", reference)
    .maybeSingle<EpayLocalPayment>();
  return { data: data ?? null, error };
}

async function attachRemoteIdToLocal(
  admin: SupabaseClient,
  localId: string,
  remote: EpayPayment
): Promise<{ data: EpayLocalPayment | null; error: DbError }> {
  const tracking: Record<string, unknown> = {
    provider_payment_id: remote.id,
  };
  if (remote.payment_url) tracking.provider_checkout_url = remote.payment_url;
  if (typeof remote.status === "string" && remote.status) {
    tracking.provider_status = remote.status.slice(0, 32);
  }
  if (typeof remote.livemode === "boolean") tracking.provider_livemode = remote.livemode;
  if (remote.paid_at && Number.isFinite(Date.parse(remote.paid_at))) {
    tracking.provider_paid_at = remote.paid_at;
  }

  const { data: attached, error: attachError } = await admin
    .from("subscription_payments")
    .update(tracking)
    .eq("id", localId)
    .eq("provider", "epay")
    .is("provider_payment_id", null)
    .select(LOCAL_COLUMNS)
    .maybeSingle<EpayLocalPayment>();

  if (attachError) {
    const reread = await loadLocalByRemoteId(admin, remote.id);
    if (reread.data) return reread;
    return { data: null, error: attachError };
  }
  if (attached) return { data: attached, error: null };

  return loadLocalByRemoteId(admin, remote.id);
}

async function clearReconciliation(admin: SupabaseClient, localId: string): Promise<void> {
  const { error } = await admin
    .from("subscription_payments")
    .update({
      reconciliation_required: false,
      reconciliation_reason: null,
      reconciliation_flagged_at: null,
    })
    .eq("id", localId)
    .eq("provider", "epay");
  if (error) {
    console.error("[epay] não foi possível limpar a marca de reconciliação", localId);
  }
}

async function updateProviderTracking(
  admin: SupabaseClient,
  localId: string,
  remote: EpayPayment
): Promise<DbError> {
  const status = typeof remote.status === "string" ? remote.status.trim().toLowerCase() : "";
  const tracking: Record<string, unknown> = {
    provider_status: status ? status.slice(0, 32) : null,
  };
  if (typeof remote.livemode === "boolean") tracking.provider_livemode = remote.livemode;
  if (status === "paid" && remote.paid_at && Number.isFinite(Date.parse(remote.paid_at))) {
    tracking.provider_paid_at = remote.paid_at;
  }

  const { error } = await admin
    .from("subscription_payments")
    .update(tracking)
    .eq("id", localId)
    .eq("provider", "epay");
  return error;
}

async function flagReconciliation(
  admin: SupabaseClient,
  localId: string,
  reason: string
): Promise<boolean> {
  const { error } = await admin
    .from("subscription_payments")
    .update({
      reconciliation_required: true,
      reconciliation_reason: reason.slice(0, 500),
      reconciliation_flagged_at: new Date().toISOString(),
    })
    .eq("id", localId)
    .eq("provider", "epay");

  if (error) {
    console.error("[epay] não foi possível marcar pagamento para reconciliação", localId);
    return false;
  }
  return true;
}

/**
 * Pagamento pago mas ultrapassado por um pedido posterior: não pode ser
 * aplicado. Marca para reconciliação e liberta o bloqueio de pendente
 * apenas se o registo ainda estiver pendente (nunca toca em confirmados).
 */
type SupersededOutcome = "rejected" | "confirmed" | "failed";

async function rejectSupersededPaidPayment(
  admin: SupabaseClient,
  localId: string,
  remoteId: string
): Promise<SupersededOutcome> {
  const now = new Date().toISOString();
  const reason = `late_paid_superseded: pagamento ePay ${remoteId} pago depois de existir um pedido mais recente; não aplicado à assinatura.`;
  const { data, error } = await admin
    .from("subscription_payments")
    .update({
      status: "rejected",
      notes: `Pagamento EPay pago (${remoteId}) mas ultrapassado por um pedido mais recente; não aplicado. Ver reconciliação.`.slice(0, 500),
      confirmed_at: now,
      reconciliation_required: true,
      reconciliation_reason: reason.slice(0, 500),
      reconciliation_flagged_at: now,
    })
    .eq("id", localId)
    .eq("provider", "epay")
    .eq("status", "pending")
    .select("id");

  if (!error && Array.isArray(data) && data.length === 1) return "rejected";

  const reread = await loadLocalById(admin, localId);
  if (reread.data?.status === "confirmed") return "confirmed";

  const flagged = await flagReconciliation(admin, localId, reason);
  return flagged ? "rejected" : "failed";
}

function isNotPendingMessage(message: string | undefined | null): boolean {
  if (!message) return false;
  return (
    message.includes("Pagamento não está pendente") ||
    /est.\s+pendente/i.test(message) ||
    /not\s+pending/i.test(message)
  );
}

/**
 * Aplica ao pedido local o estado autoritativo obtido por GET /v1/payments/{id}.
 *
 * Garantias:
 *  - só confirma pedidos locais pending do provider ePay;
 *  - valida id, livemode, moeda MZN, valor exacto, referência e metadata;
 *  - é idempotente (chamadas repetidas devolvem "already"/"pending");
 *  - nunca confia no corpo do webhook nem no redirect do browser;
 *  - falhas/timeout nunca rejeitam o pedido;
 *  - pagamentos pagos que já não podem ser aplicados ficam marcados para
 *    reconciliação, sem duplicar renovações.
 */
export async function settleEpayPayment(
  remote: EpayPayment,
  deps: EpaySettlementDeps = {}
): Promise<EpaySettlementResult> {
  const config = getConfig(deps);
  if (!config) {
    return { result: "error", message: "epay_not_configured", retryable: false };
  }

  const admin = getAdmin(deps);
  const remoteId = typeof remote?.id === "string" ? remote.id.trim() : "";
  if (!isValidEpayPaymentId(remoteId)) {
    return { result: "error", message: "invalid_remote_id", retryable: false };
  }

  let localResult = await loadLocalByRemoteId(admin, remoteId);
  if (localResult.error) {
    return {
      result: "error",
      message: localResult.error.message ?? "db_error",
      retryable: true,
    };
  }

  let local = localResult.data;
  if (!local && typeof remote.external_reference === "string" && remote.external_reference.trim()) {
    const reference = remote.external_reference.trim();
    const candidateResult = await findLocalByReference(admin, reference);
    if (candidateResult.error) {
      return {
        result: "error",
        message: candidateResult.error.message ?? "db_error",
        retryable: true,
      };
    }
    const candidate = candidateResult.data;
    if (candidate && candidate.provider_payment_id && candidate.provider_payment_id !== remoteId) {
      // Já existe outro pagamento remoto associado a este pedido local.
      // Se o novo também foi pago (ex.: chave de idempotência expirada após
      // 24 h e repetição criou um segundo pagamento), há dinheiro recebido
      // que não pode ser aplicado duas vezes: marcar para reconciliação.
      const remoteStatus = String(remote.status ?? "").trim().toLowerCase();
      if (remoteStatus === "paid") {
        const reason = `remote_payment_id_mismatch: pagamento ePay ${remoteId} pago com a referência ${reference}, mas o pedido local já está associado a ${candidate.provider_payment_id}; não aplicado automaticamente.`;
        const flagged = await flagReconciliation(admin, candidate.id, reason);
        if (!flagged) {
          return { result: "error", message: "reconciliation_flag_failed", retryable: true };
        }
        return { result: "reconciliation", paymentId: candidate.id, reason };
      }
      return { result: "not_found" };
    }
    if (candidate) {
      const candidateValidation = validateEpayPaymentForLocal(
        remote,
        {
          id: candidate.id,
          amount: candidate.amount,
          currency: candidate.currency,
          reference: candidate.reference,
        },
        config.expectedLivemode
      );
      if (!candidateValidation.ok) {
        const reason = `invalid_payment:${candidateValidation.reason}`;
        const flagged = await flagReconciliation(admin, candidate.id, reason);
        if (!flagged) {
          return { result: "error", message: "reconciliation_flag_failed", retryable: true };
        }
        return { result: "invalid", paymentId: candidate.id, reason };
      }

      const attached = await attachRemoteIdToLocal(admin, candidate.id, remote);
      if (attached.error) {
        return {
          result: "error",
          message: attached.error.message ?? "db_error",
          retryable: true,
        };
      }
      local = attached.data;
    }
  }

  if (!local) return { result: "not_found" };
  if (local.provider !== "epay") return { result: "not_found" };

  const validation = validateEpayPaymentForLocal(
    remote,
    {
      id: local.id,
      amount: local.amount,
      currency: local.currency,
      reference: local.reference,
    },
    config.expectedLivemode
  );
  if (!validation.ok) {
    const reason = `invalid_payment:${validation.reason}`;
    const flagged = await flagReconciliation(admin, local.id, reason);
    if (!flagged) {
      return { result: "error", message: "reconciliation_flag_failed", retryable: true };
    }
    return { result: "invalid", paymentId: local.id, reason };
  }

  const trackingError = await updateProviderTracking(admin, local.id, remote);
  if (trackingError) {
    return {
      result: "error",
      message: trackingError.message ?? "db_error",
      retryable: true,
    };
  }

  const status = String(remote.status ?? "").trim().toLowerCase();

  if (status === "paid") {
    if (local.status === "confirmed") {
      return { result: "already", paymentId: local.id, status: "confirmed" };
    }

    if (local.status !== "pending") {
      const reason = `late_paid_after_${local.status}: pagamento ePay ${remoteId} recebido depois de o pedido local estar ${local.status}; não aplicado.`;
      const flagged = await flagReconciliation(admin, local.id, reason);
      if (!flagged) {
        return { result: "error", message: "reconciliation_flag_failed", retryable: true };
      }
      return { result: "reconciliation", paymentId: local.id, reason };
    }

    const { error: confirmError } = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: local.id,
      p_confirm: true,
      p_notes: `Confirmado automaticamente pela EPay (${remoteId})`,
    });

    if (!confirmError) {
      await clearReconciliation(admin, local.id);
      return { result: "confirmed", paymentId: local.id };
    }

    const message = confirmError.message ?? "";

    if (isNotPendingMessage(message)) {
      const reread = await loadLocalById(admin, local.id);
      if (reread.error) {
        return {
          result: "error",
          message: reread.error.message ?? "db_error",
          retryable: true,
        };
      }
      const current = reread.data;
      if (current?.status === "confirmed") {
        return { result: "already", paymentId: current.id, status: "confirmed" };
      }
      if (current && current.status !== "pending") {
        const reason = `late_paid_after_${current.status}: pagamento ePay ${remoteId} recebido durante uma alteração concorrente do pedido local; não aplicado.`;
        const flagged = await flagReconciliation(admin, current.id, reason);
        if (!flagged) {
          return { result: "error", message: "reconciliation_flag_failed", retryable: true };
        }
        return { result: "reconciliation", paymentId: current.id, reason };
      }
      return { result: "error", message, retryable: true };
    }

    if (message.includes("payment_superseded")) {
      const superseded = await rejectSupersededPaidPayment(admin, local.id, remoteId);
      if (superseded === "confirmed") {
        return { result: "already", paymentId: local.id, status: "confirmed" };
      }
      if (superseded === "failed") {
        return { result: "error", message: "reconciliation_flag_failed", retryable: true };
      }
      return { result: "reconciliation", paymentId: local.id, reason: "late_paid_superseded" };
    }

    if (message.includes("subscription_payment_mismatch")) {
      const reason = `invalid_payment:subscription_payment_mismatch`;
      const flagged = await flagReconciliation(admin, local.id, reason);
      if (!flagged) {
        return { result: "error", message: "reconciliation_flag_failed", retryable: true };
      }
      return { result: "invalid", paymentId: local.id, reason };
    }

    return { result: "error", message, retryable: true };
  }

  if (status === "failed" || status === "cancelled") {
    if (local.status !== "pending") {
      if (local.status === "rejected" || local.status === "cancelled") {
        return { result: "already", paymentId: local.id, status: local.status };
      }
      const reason = `remote_${status}_after_${local.status}: a ePay reportou ${status} para um pagamento local já ${local.status}.`;
      const flagged = await flagReconciliation(admin, local.id, reason);
      if (!flagged) {
        return { result: "error", message: "reconciliation_flag_failed", retryable: true };
      }
      return { result: "reconciliation", paymentId: local.id, reason };
    }

    const failure = describeEpayFailure(remote);
    const note = `Pagamento EPay não concluído (${status}: ${failure}). Pode tentar novamente.`.slice(0, 500);
    const { error: rejectError } = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: local.id,
      p_confirm: false,
      p_notes: note,
    });

    if (!rejectError) {
      await clearReconciliation(admin, local.id);
      return { result: "rejected", paymentId: local.id, reason: failure };
    }

    if (isNotPendingMessage(rejectError.message)) {
      const reread = await loadLocalById(admin, local.id);
      if (reread.error) {
        return {
          result: "error",
          message: reread.error.message ?? "db_error",
          retryable: true,
        };
      }
      const current = reread.data;
      if (current?.status === "rejected" || current?.status === "cancelled") {
        return { result: "already", paymentId: current.id, status: current.status };
      }
      if (current?.status === "confirmed") {
        const reason = `remote_${status}_after_confirmed: a ePay reportou ${status} depois de o pagamento já ter sido confirmado.`;
        const flagged = await flagReconciliation(admin, current.id, reason);
        if (!flagged) {
          return { result: "error", message: "reconciliation_flag_failed", retryable: true };
        }
        return { result: "reconciliation", paymentId: current.id, reason };
      }
      return { result: "error", message: rejectError.message ?? "not_pending", retryable: true };
    }

    return { result: "error", message: rejectError.message ?? "db_error", retryable: true };
  }

  if (status === "pending") {
    if (local.status === "pending") {
      return { result: "pending", paymentId: local.id };
    }
    return { result: "already", paymentId: local.id, status: local.status };
  }

  const reason = `unknown_remote_status_${status || "empty"}`;
  const flagged = await flagReconciliation(admin, local.id, reason);
  if (!flagged) {
    return { result: "error", message: "reconciliation_flag_failed", retryable: true };
  }
  return { result: "invalid", paymentId: local.id, reason };
}
