"use server";

import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/supabase/business";
import { getSiteURL } from "@/lib/site-url";
import { getPrimaryCheckoutProvider } from "@/lib/payments/providers";
import { saveEpayRemotePayment } from "@/lib/epay-checkout";
import {
  EpayApiError,
  EpayNetworkError,
  EpayProtocolError,
  buildEpayCheckoutUrls,
  buildPlanPaymentDescription,
  createEpayPayment,
  getEpayPayment,
  isSafeEpayCheckoutUrl,
  readEpayConfig,
  resolveEpayReferenceSearch,
  searchEpayPaymentsByReference,
  settleEpayPayment,
  validateEpayPaymentForLocal,
  type CreateEpayPaymentInput,
  type EpayPayment,
  type EpayRuntimeConfig,
} from "@/lib/epay";

type Cycle = "monthly" | "yearly";

type PendingPayment = {
  id: string;
  provider: string | null;
  provider_payment_id: string | null;
  provider_checkout_url: string | null;
  reference: string;
  status: string;
  plan_id: string;
  billing_cycle: string;
  amount: number;
  currency: string;
  created_at: string;
};

type PlanInfo = {
  name: string;
  slug: string;
};

type CreatedPayment = {
  id: string;
  amount: number;
  currency: string;
  reference: string;
  billing_cycle: string;
  status: string;
  provider: string | null;
};

type EpayReturnStatus = "confirmed" | "pending" | "rejected" | "reconciliation" | null;

function back(message: string): never {
  redirect(`/dashboard/planos?erro=${encodeURIComponent(message)}`);
}

function logEpayFailure(stage: string, error: unknown): void {
  if (error instanceof EpayApiError) {
    console.error(`[epay] ${stage}: HTTP ${error.status}${error.code ? ` (${error.code})` : ""}`);
  } else if (error instanceof EpayNetworkError) {
    console.error(`[epay] ${stage}: ${error.timedOut ? "timeout" : "erro de rede"}`);
  } else if (error instanceof EpayProtocolError) {
    console.error(`[epay] ${stage}: resposta inválida (${error.message})`);
  } else {
    console.error(`[epay] ${stage}: erro inesperado`);
  }
}

function mapRpcError(message: string | undefined): string {
  const text = message ?? "";
  if (text.includes("admin_required")) {
    return "Só o administrador do negócio pode iniciar um pedido de pagamento.";
  }
  if (text.includes("plan_not_available_for_purchase")) {
    return "Este plano não está disponível para pagamento online. Escolha Básico, Profissional ou Empresarial.";
  }
  if (text.includes("payment_already_pending")) {
    return "Já tem um pagamento à espera de confirmação.";
  }
  if (text.includes("Plano indisponível")) {
    return "Este plano não está disponível neste momento.";
  }
  if (text.includes("plan_price_invalid")) {
    return "O preço deste plano não permite pagamento online neste momento.";
  }
  return "Não foi possível iniciar o pagamento. Tente novamente.";
}

function buildCreateInput(params: {
  payment: { id: string; amount: number; reference: string };
  plan: PlanInfo;
  cycle: Cycle;
  siteUrl: string;
}): CreateEpayPaymentInput {
  const { payment, plan, cycle, siteUrl } = params;
  const urls = buildEpayCheckoutUrls(siteUrl, payment.id);
  return {
    amount: payment.amount,
    reference: payment.reference,
    description: buildPlanPaymentDescription(plan.name, cycle),
    returnUrl: urls.returnUrl,
    cancelUrl: urls.cancelUrl,
    callbackUrl: urls.callbackUrl,
    idempotencyKey: payment.id,
    metadata: {
      payment_id: payment.id,
      plan_slug: plan.slug,
      billing_cycle: cycle,
    },
  };
}

async function flagCreateAnomaly(
  admin: SupabaseClient,
  localPaymentId: string,
  reason: string
): Promise<void> {
  const { error } = await admin
    .from("subscription_payments")
    .update({
      reconciliation_required: true,
      reconciliation_reason: reason.slice(0, 500),
      reconciliation_flagged_at: new Date().toISOString(),
    })
    .eq("id", localPaymentId)
    .eq("provider", "epay");
  if (error) {
    console.error("[epay] não foi possível marcar anomalia de criação para reconciliação", localPaymentId);
  }
}

function mapLocalStatus(status: string): EpayReturnStatus {
  if (status === "confirmed") return "confirmed";
  if (status === "rejected" || status === "cancelled") return "rejected";
  if (status === "pending") return "pending";
  return null;
}

async function resumeExistingEpayPayment(
  pending: PendingPayment,
  admin: SupabaseClient,
  config: EpayRuntimeConfig
): Promise<"rejected"> {
  const localForRecovery = {
    id: pending.id,
    amount: pending.amount,
    currency: pending.currency,
    reference: pending.reference,
  };
  let remote: EpayPayment | null = null;
  let absenceProven = false;

  if (pending.provider_payment_id) {
    try {
      remote = await getEpayPayment(config, pending.provider_payment_id);
    } catch (error) {
      // Inclui 404: não sabemos se houve troca de ambiente/chave ou estado remoto.
      // Nunca criamos outro pagamento quando já existe um id remoto local.
      logEpayFailure("consultar pagamento para retoma", error);
      back("Não foi possível confirmar o estado do pagamento anterior. O pedido mantém-se pendente; tente novamente mais tarde.");
    }
    if (remote.id !== pending.provider_payment_id) {
      await flagCreateAnomaly(admin, pending.id, "resume_remote_id_mismatch");
      back("O pagamento não pôde ser validado. Contacte o suporte antes de tentar novamente.");
    }
  } else {
    let search;
    try {
      search = await searchEpayPaymentsByReference(config, pending.reference, { limit: 100 });
    } catch (error) {
      logEpayFailure("procurar pagamento para retoma", error);
      back("Não foi possível verificar se a ePay já criou este pagamento. O pedido mantém-se pendente; não será criada outra cobrança.");
    }

    const resolution = resolveEpayReferenceSearch(
      search,
      pending.reference,
      localForRecovery,
      config.expectedLivemode
    );
    if (resolution.kind === "ambiguous") {
      await flagCreateAnomaly(admin, pending.id, `resume_${resolution.reason}`);
      back("A consulta à ePay não foi conclusiva. O pedido foi sinalizado para verificação; não tente pagar novamente.");
    }
    if (resolution.kind === "invalid") {
      await flagCreateAnomaly(admin, pending.id, `resume_invalid_payment:${resolution.reason}`);
      back("O pagamento encontrado não corresponde ao pedido. Contacte o suporte antes de tentar novamente.");
    }
    if (resolution.kind === "found") {
      remote = resolution.payment;
    } else if (resolution.kind === "absent") {
      // A consulta foi completa (has_more=false), sem itens inválidos nem
      // qualquer pagamento remoto. Só esta prova autoriza repetir o POST, mesmo
      // que a Idempotency-Key local já tenha ultrapassado 24 horas.
      absenceProven = true;
    }
  }

  if (remote) {
    const validation = validateEpayPaymentForLocal(
      remote,
      localForRecovery,
      config.expectedLivemode
    );
    if (!validation.ok) {
      await flagCreateAnomaly(admin, pending.id, `resume_invalid_payment:${validation.reason}`);
      back("O pagamento encontrado não corresponde ao pedido. Contacte o suporte antes de tentar novamente.");
    }
  } else if (absenceProven) {
    const { data: plan, error: planError } = await admin
      .from("plans")
      .select("name, slug")
      .eq("id", pending.plan_id)
      .maybeSingle<PlanInfo>();
    if (planError || !plan) {
      back("Não foi possível recuperar os dados do pedido. Contacte o suporte.");
    }
    if (pending.billing_cycle !== "monthly" && pending.billing_cycle !== "yearly") {
      await flagCreateAnomaly(admin, pending.id, "resume_invalid_billing_cycle");
      back("O ciclo deste pedido não pôde ser validado. Contacte o suporte.");
    }

    let resumeInput: CreateEpayPaymentInput;
    try {
      resumeInput = buildCreateInput({
        payment: { id: pending.id, amount: pending.amount, reference: pending.reference },
        plan,
        cycle: pending.billing_cycle,
        siteUrl: getSiteURL(),
      });
    } catch (error) {
      logEpayFailure("preparar retoma de pedido pendente", error);
      back("Não foi possível recuperar o pedido. Contacte o suporte.");
    }

    try {
      const result = await createEpayPayment(config, resumeInput);
      remote = result.payment;
    } catch (error) {
      logEpayFailure("retomar criação comprovadamente ausente", error);
      if (error instanceof EpayApiError && error.code === "idempotency_key_reused") {
        await flagCreateAnomaly(admin, pending.id, "resume_idempotency_key_reused");
        back("A ePay detectou conflito na chave do pedido. O pagamento foi sinalizado para verificação manual.");
      }
      back("Não foi possível retomar o pedido. Ele continua pendente; tente novamente sem criar outro pagamento.");
    }

    const validation = validateEpayPaymentForLocal(
      remote,
      localForRecovery,
      config.expectedLivemode
    );
    if (!validation.ok) {
      await saveEpayRemotePayment(admin, pending.id, remote);
      await flagCreateAnomaly(admin, pending.id, `resume_invalid_payment:${validation.reason}`);
      back("O pagamento retomado não corresponde ao pedido. Contacte o suporte.");
    }
  }

  if (!remote) {
    back("Não foi possível localizar ou retomar o pagamento. Contacte o suporte.");
  }

  const saved = await saveEpayRemotePayment(admin, pending.id, remote);
  if (!saved.ok) {
    await flagCreateAnomaly(admin, pending.id, `resume_save_remote_failed:${saved.error ?? "unknown"}`);
    back("Não foi possível guardar com segurança o estado do pagamento. Contacte o suporte.");
  }

  const settled = await settleEpayPayment(remote, { admin, config });
  if (settled.result === "confirmed" || (settled.result === "already" && settled.status === "confirmed")) {
    redirect(`/dashboard/pagamentos?pago=1&epay=${encodeURIComponent(pending.id)}`);
  }
  if (
    settled.result === "rejected" ||
    (settled.result === "already" && (settled.status === "rejected" || settled.status === "cancelled"))
  ) {
    return "rejected";
  }
  if (settled.result === "reconciliation" || settled.result === "invalid") {
    back("O pagamento precisa de verificação manual. Não tente pagar novamente; contacte o suporte.");
  }
  if (settled.result === "error") {
    back("Não foi possível liquidar o pagamento. O pedido mantém-se pendente; tente novamente mais tarde.");
  }
  if (settled.result === "pending" || (settled.result === "already" && settled.status === "pending")) {
    if (!isSafeEpayCheckoutUrl(remote.payment_url)) {
      await flagCreateAnomaly(admin, pending.id, "resume_invalid_checkout_url");
      back("O estado está pendente, mas o link do checkout não passou a validação. Contacte o suporte.");
    }
    redirect(remote.payment_url);
  }

  back("O pagamento permanece em verificação. Consulte a equipa de suporte antes de tentar novamente.");
}

/**
 * Retoma explicitamente o mesmo pedido pendente, usando apenas os seus dados
 * persistidos. Nunca recebe nem altera plano/ciclo do formulário.
 */
export async function resumeEpayPayment(formData: FormData): Promise<void> {
  const paymentId = String(formData.get("payment_id") ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId)) {
    back("Pedido de pagamento inválido.");
  }
  const config = readEpayConfig();
  if (!config || getPrimaryCheckoutProvider() !== "epay") {
    back("A retoma de pagamento ePay não está disponível neste momento.");
  }
  const { businessId, role } = await getBusinessContext();
  if (role !== "admin") back("Só o administrador do negócio pode retomar o pagamento.");

  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: pending, error } = await admin
    .from("subscription_payments")
    .select("id, provider, provider_payment_id, provider_checkout_url, reference, status, plan_id, billing_cycle, amount, currency, created_at")
    .eq("id", paymentId)
    .eq("business_id", businessId)
    .eq("provider", "epay")
    .eq("status", "pending")
    .maybeSingle<PendingPayment>();
  if (error || !pending) back("Este pagamento já não está pendente ou não pertence ao seu negócio.");

  const result = await resumeExistingEpayPayment(pending, admin, config);
  if (result === "rejected") {
    back("O pagamento anterior foi rejeitado. Pode escolher novamente o plano na página de planos.");
  }
}

/**
 * Inicia o pagamento do plano escolhido directamente no checkout alojado da ePay.
 * O preço é sempre calculado e gravado atomicamente pela RPC
 * create_epay_subscription_payment a partir de plans; nunca vem do browser.
 */
export async function startEpayPayment(formData: FormData): Promise<void> {
  const planId = String(formData.get("plan_id") ?? "").trim();
  const cycle: Cycle = String(formData.get("billing_cycle") ?? "") === "yearly" ? "yearly" : "monthly";

  if (!planId) back("Plano inválido. Escolha um plano.");

  if (getPrimaryCheckoutProvider() !== "epay") {
    back("O pagamento automático EPay não está disponível de momento. Contacte o suporte.");
  }

  const config = readEpayConfig();
  if (!config) {
    back("O pagamento automático EPay não está disponível de momento. Contacte o suporte.");
  }

  const { businessId, role } = await getBusinessContext();
  if (role !== "admin") {
    back("Só o administrador do negócio pode pagar o plano.");
  }

  const supabase = createClient();
  const admin = createAdminClient() as unknown as SupabaseClient;

  // ------------------------------------------------------------------
  // 1. Verificar se já existe um pedido pendente para este negócio.
  //    Transacções de outros fornecedores (manual/PaySuite) nunca são
  //    alteradas; pedidos ePay pendentes são confirmados no estado real.
  // ------------------------------------------------------------------
  const { data: pending, error: pendingError } = await admin
    .from("subscription_payments")
    .select(
      "id, provider, provider_payment_id, provider_checkout_url, reference, status, plan_id, billing_cycle, amount, currency, created_at"
    )
    .eq("business_id", businessId)
    .eq("status", "pending")
    .maybeSingle<PendingPayment>();

  if (pendingError) {
    back("Não foi possível consultar os pagamentos existentes. Tente novamente.");
  }

  if (pending) {
    if (pending.provider !== "epay") {
      back("Existe um pagamento pendente anterior. Aguarde a confirmação ou contacte o suporte.");
    }
    const previousResult = await resumeExistingEpayPayment(pending, admin, config);
    if (previousResult !== "rejected") {
      back("Já existe um pagamento pendente. Consulte a página Pagamentos para o retomar.");
    }
  }

  // ------------------------------------------------------------------
  // 2. Obter o plano real da base de dados (nome/slug/preço vêm da BD).
  // ------------------------------------------------------------------
  const { data: plan, error: planError } = await admin
    .from("plans")
    .select("name, slug")
    .eq("id", planId)
    .eq("active", true)
    .maybeSingle<PlanInfo>();

  if (planError || !plan) {
    back("Este plano não está disponível neste momento.");
  }

  if (!["basico", "profissional", "empresarial"].includes(plan.slug)) {
    back("Este plano não está disponível para pagamento online. Escolha Básico, Profissional ou Empresarial.");
  }

  // ------------------------------------------------------------------
  // 3. Criar o pedido local: o valor é calculado e persistido pela RPC.
  // ------------------------------------------------------------------
  const { data: createdData, error: createLocalError } = await supabase.rpc(
    "create_epay_subscription_payment",
    {
      p_plan_id: planId,
      p_billing_cycle: cycle,
    }
  );

  if (createLocalError || !createdData) {
    back(mapRpcError(createLocalError?.message));
  }

  const created = createdData as unknown as CreatedPayment;
  if (
    !created?.id ||
    !created.reference ||
    created.currency !== "MZN" ||
    !Number.isFinite(Number(created.amount)) ||
    Number(created.amount) < 1
  ) {
    back("Não foi possível validar o valor do pedido. Tente novamente.");
  }

  // A RPC específica já gravou provider='epay' atomicamente com o pagamento.
  // Não há janela entre criação local e reivindicação do fornecedor.
  if (created.provider !== "epay") {
    console.error("[epay] a RPC não devolveu um pagamento reivindicado como ePay");
    back("Não foi possível preparar o pagamento. Contacte o suporte.");
  }

  let input: CreateEpayPaymentInput;
  try {
    input = buildCreateInput({
      payment: { id: created.id, amount: Number(created.amount), reference: created.reference },
      plan,
      cycle,
      siteUrl: getSiteURL(),
    });
  } catch (error) {
    logEpayFailure("preparar dados do pagamento", error);
    back("Não foi possível preparar o pagamento. Contacte o suporte.");
  }

  // 5. Criar o pagamento na ePay com Idempotency-Key = id local.
  let remote: EpayPayment | null = null;
  let createRemoteError: unknown = null;
  try {
    const result = await createEpayPayment(config, input);
    remote = result.payment;
  } catch (error) {
    createRemoteError = error;
    logEpayFailure("criar pagamento", error);
  }

  if (!remote) {
    // Timeout/erro: NUNCA rejeitar automaticamente. O pedido fica pendente
    // (bloqueando nova cobrança) e pode ser retomado com a mesma chave.
    if (createRemoteError instanceof EpayApiError && createRemoteError.status === 409) {
      if (createRemoteError.code === "idempotency_key_reused") {
        await flagCreateAnomaly(admin, created.id, "create_idempotency_key_reused");
        back(
          "O pedido precisa de verificação manual. Contacte o suporte antes de tentar novamente."
        );
      }
      back(
        "O pedido está a ser processado pela EPay. Aguarde alguns instantes e tente novamente; não será criada uma cobrança duplicada."
      );
    }
    back(
      "Não foi possível abrir o pagamento na EPay. O pedido ficou pendente e não será cobrado duas vezes; tente novamente dentro de momentos."
    );
  }

  const localForValidation = {
    id: created.id,
    amount: Number(created.amount),
    currency: created.currency,
    reference: created.reference,
  };

  const validation = validateEpayPaymentForLocal(remote, localForValidation, config.expectedLivemode);
  if (!validation.ok) {
    await saveEpayRemotePayment(admin, created.id, remote);
    await flagCreateAnomaly(admin, created.id, `create_invalid_payment:${validation.reason}`);
    back("O pagamento não pôde ser iniciado com segurança. Contacte o suporte.");
  }

  const saved = await saveEpayRemotePayment(admin, created.id, remote);
  if (!saved.ok) {
    console.error("[epay] não foi possível guardar o pagamento remoto no pedido local");
    await flagCreateAnomaly(admin, created.id, "create_save_remote_failed");
    back("Não foi possível guardar os dados do pagamento. Contacte o suporte.");
  }

  if (remote.status === "pending") {
    redirect(remote.payment_url);
  }

  // Resposta idempotente rara já num estado final (ex.: retoma após pagamento).
  const settled = await settleEpayPayment(remote, { admin, config });
  if (settled.result === "confirmed" || (settled.result === "already" && settled.status === "confirmed")) {
    redirect(`/dashboard/pagamentos?pago=1&epay=${encodeURIComponent(created.id)}`);
  }
  if (settled.result === "rejected" || (settled.result === "already" && settled.status === "rejected")) {
    back("O pagamento não foi concluído. Pode tentar novamente.");
  }
  back("O pagamento está a ser confirmado. Acompanhe o estado na página Pagamentos.");
}

/**
 * Ao regressar do checkout alojado da ePay: consulta o estado real na ePay
 * (nunca confia no redirect) e aplica o resultado. Em caso de falha de rede
 * devolve o estado local sem rejeitar nada.
 */
export async function checkEpayReturn(paymentId: string): Promise<EpayReturnStatus> {
  const config = readEpayConfig();
  if (!config || getPrimaryCheckoutProvider() !== "epay") return null;

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId)) {
    return null;
  }

  const { businessId } = await getBusinessContext();
  const admin = createAdminClient() as unknown as SupabaseClient;

  const { data: local, error } = await admin
    .from("subscription_payments")
    .select("id, status, provider, provider_payment_id, reference, amount, currency")
    .eq("id", paymentId)
    .eq("business_id", businessId)
    .eq("provider", "epay")
    .maybeSingle<{
      id: string;
      status: string;
      provider: string | null;
      provider_payment_id: string | null;
      reference: string;
      amount: number;
      currency: string;
    }>();

  if (error || !local) return null;

  const localStatus = mapLocalStatus(local.status);
  const localForValidation = {
    id: local.id,
    amount: local.amount,
    currency: local.currency,
    reference: local.reference,
  };

  let remote: EpayPayment | null = null;
  if (local.provider_payment_id) {
    try {
      remote = await getEpayPayment(config, local.provider_payment_id);
    } catch (error) {
      logEpayFailure("consultar regresso do pagamento", error);
      return localStatus;
    }
  } else {
    try {
      const search = await searchEpayPaymentsByReference(config, local.reference, { limit: 100 });
      if (search.hasMore !== false || search.invalidItems > 0) {
        await flagCreateAnomaly(admin, local.id, "return_reference_search_incomplete");
        return "reconciliation";
      }
      const exactMatches = search.payments.filter(
        (payment) => payment.external_reference === local.reference
      );
      if (exactMatches.length > 1 || exactMatches.length !== search.payments.length) {
        await flagCreateAnomaly(admin, local.id, "return_reference_search_ambiguous");
        return "reconciliation";
      }
      remote = exactMatches[0] ?? null;
    } catch (error) {
      logEpayFailure("procurar regresso do pagamento", error);
      return localStatus;
    }
  }

  if (!remote) return localStatus;

  const settled = await settleEpayPayment(remote, { admin, config });

  if (settled.result === "confirmed") return "confirmed";
  if (settled.result === "already") {
    if (settled.status === "confirmed") return "confirmed";
    if (settled.status === "rejected" || settled.status === "cancelled") return "rejected";
    if (settled.status === "pending") return "pending";
    return null;
  }
  if (settled.result === "pending") return "pending";
  if (settled.result === "rejected") return "rejected";
  if (settled.result === "reconciliation" || settled.result === "invalid") return "reconciliation";
  if (settled.result === "not_found") return localStatus;
  return localStatus;
}
