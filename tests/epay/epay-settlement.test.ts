import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { settleEpayPayment, type EpayPayment } from "../../src/lib/epay";
import { processEpayWebhook } from "../../src/lib/epay-webhook";
import {
  TEST_CONFIG,
  FakeAdmin,
  claimEpay,
  createBusiness,
  createPaymentViaRpc,
  fakeEpayFetch,
  makeRemotePayment,
  queryRows,
  readAuditLogs,
  readPayment,
  readSubscription,
  remoteForLocal,
  setupDb,
  type BusinessFixture,
} from "./helpers";

function callbackSignature(raw: string, secret = TEST_CONFIG.secretKey): string {
  return createHmac("sha256", secret).update(raw, "utf8").digest("hex");
}

function storeSignature(
  raw: string,
  secret = TEST_CONFIG.webhookSecret!,
  timestamp = Math.floor(Date.now() / 1000)
): string {
  const digest = createHmac("sha256", secret).update(`${timestamp}.${raw}`, "utf8").digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function expectIso(
  db: PGlite,
  sqlWithParam: string,
  param: string
): Promise<number> {
  const rows = await queryRows<{ expected: Date | string }>(db, sqlWithParam, [param]);
  const value = rows[0]?.expected;
  return value instanceof Date ? value.getTime() : Date.parse(String(value));
}

type Ctx = {
  db: PGlite;
  admin: FakeAdmin;
  business: BusinessFixture;
};

async function setup(): Promise<Ctx> {
  const db = await setupDb();
  const admin = new FakeAdmin(db);
  const business = await createBusiness(db, "Loja Fictícia de Teste");
  return { db, admin, business };
}

async function createClaimedPayment(
  ctx: Ctx,
  slug: string,
  cycle: "monthly" | "yearly",
  remoteId: string | null
): Promise<Record<string, unknown>> {
  const payment = await createPaymentViaRpc(ctx.db, ctx.admin, ctx.business, slug, cycle);
  await claimEpay(ctx.db, String(payment.id), remoteId);
  return readPayment(ctx.db, String(payment.id));
}

function stamp(row: Record<string, unknown>): number {
  return millis(row.current_period_end);
}

function millis(value: unknown): number {
  return value instanceof Date ? value.getTime() : Date.parse(String(value));
}

test("webhook pago confirma uma única vez; callbacks repetidos devolvem already e não renovam duas vezes", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "profissional", "monthly", "pay_01PAID");
  assert.equal(String(local.amount), "159.00");

  const remote = remoteForLocal(local, {
    id: "pay_01PAID",
    status: "paid",
    paid_at: "2026-12-27T10:00:05+02:00",
  });
  const calls: string[] = [];
  const fetchImpl = fakeEpayFetch([remote], calls);
  const raw = JSON.stringify({ id: remote.id, status: "paid" });
  const headers = { callbackSignature: callbackSignature(raw) };

  const first = await processEpayWebhook(raw, headers, {
    config: TEST_CONFIG,
    fetchImpl,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true, result: "confirmed" });
  assert.deepEqual(calls, [`GET ${TEST_CONFIG.apiUrl}/payments/pay_01PAID`]);

  const after = await readPayment(ctx.db, String(local.id));
  assert.equal(after.status, "confirmed");
  assert.equal(after.provider, "epay");
  assert.equal(after.provider_status, "paid");
  assert.equal(after.provider_livemode, false);
  assert.equal(after.provider_payment_id, "pay_01PAID");
  assert.ok(after.provider_paid_at instanceof Date);
  assert.equal(after.reconciliation_required, false);
  assert.equal(after.reconciliation_reason, null);
  assert.ok(after.confirmed_at instanceof Date);
  assert.match(String(after.notes), /Confirmado automaticamente pela EPay \(pay_01PAID\)/);

  const subscription = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(subscription.status, "active");
  assert.equal(subscription.plan_id, local.plan_id);
  assert.equal(subscription.billing_cycle, "monthly");
  assert.ok(subscription.start_date instanceof Date);
  const expectedEnd = await expectIso(
    ctx.db,
    "select ($1::timestamptz + interval '1 month') as expected",
    (subscription.current_period_start as Date).toISOString()
  );
  assert.equal(stamp(subscription), expectedEnd);

  // Repetição do mesmo callback: ePay pode reenviar; não pode renovar outra vez.
  const second = await processEpayWebhook(raw, headers, {
    config: TEST_CONFIG,
    fetchImpl,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(second.status, 200);
  assert.deepEqual(second.body, { ok: true, result: "already" });

  const repeated = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(stamp(repeated), expectedEnd);
  assert.equal(millis(repeated.current_period_start), millis(subscription.current_period_start));

  // Liquidação directa (ex.: regresso do browser) também é idempotente.
  const direct = await settleEpayPayment(remote, { config: TEST_CONFIG, admin: ctx.admin.asSupabase() });
  assert.deepEqual(direct, { result: "already", paymentId: String(local.id), status: "confirmed" });

  const audits = await readAuditLogs(ctx.db, ctx.business.businessId);
  const confirmedAudits = audits.filter((a) => a.action === "payment_confirmed");
  assert.equal(confirmedAudits.length, 1);
  assert.deepEqual(confirmedAudits[0]?.details, {
    payment_id: String(local.id),
    provider: "epay",
  });
});

test("webhook modo loja (t=,v1=): aceita payment.paid, ignora eventos não financeiros e rejeita assinatura inválida", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "empresarial", "yearly", "pay_STORE01");
  const remote = remoteForLocal(local, { id: "pay_STORE01", status: "paid" });

  const calls: string[] = [];
  const fetchImpl = fakeEpayFetch([remote], calls);

  // Assinatura inválida nunca chega a consultar a ePay.
  const paidRaw = JSON.stringify({ id: "evt_1", event: "payment.paid", data: { id: remote.id } });
  const badSig = await processEpayWebhook(
    paidRaw,
    {
      storeSignature: `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`,
      event: "payment.paid",
    },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(badSig.status, 401);
  assert.deepEqual(badSig.body, { error: "invalid_signature" });
  assert.equal(calls.length, 0);

  // Assinatura antiga (fora da tolerância de 300 s) é recusada.
  const oldTs = Math.floor(Date.now() / 1000) - 301;
  const stale = await processEpayWebhook(
    paidRaw,
    { storeSignature: storeSignature(paidRaw, TEST_CONFIG.webhookSecret!, oldTs), event: "payment.paid" },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(stale.status, 401);
  assert.equal(calls.length, 0);

  // Sem segredo de webhook configurado, o modo loja não é aceite.
  const noSecret = await processEpayWebhook(
    paidRaw,
    { storeSignature: storeSignature(paidRaw), event: "payment.paid" },
    { config: { ...TEST_CONFIG, webhookSecret: null }, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(noSecret.status, 401);

  // JSON inválido com assinatura válida → 400.
  const malformed = "{isto não é json";
  const badJson = await processEpayWebhook(
    malformed,
    { storeSignature: storeSignature(malformed), event: "payment.paid" },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(badJson.status, 400);
  assert.deepEqual(badJson.body, { error: "invalid_json" });

  // Corpo vazio → 400.
  const empty = await processEpayWebhook("", {}, { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() });
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body, { error: "invalid_body" });

  // Evento não financeiro (ex.: payment.delivered, refund.approved) → 200 ignorado,
  // sem consultar a ePay nem tocar no pedido local.
  for (const event of ["payment.delivered", "refund.approved", "refund.rejected"]) {
    const raw = JSON.stringify({ id: `evt_${event}`, event, data: { id: remote.id } });
    const ignored = await processEpayWebhook(
      raw,
      { storeSignature: storeSignature(raw), event },
      { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
    );
    assert.equal(ignored.status, 200);
    assert.deepEqual(ignored.body, { ok: true, ignored: true, event });
  }
  assert.equal(calls.length, 0);
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");

  // Notificação sem id de pagamento válido → 400.
  const invalidNotificationRaw = JSON.stringify({ id: "evt_2", event: "payment.paid", data: { id: "../../etc" } });
  const invalidNotification = await processEpayWebhook(
    invalidNotificationRaw,
    { storeSignature: storeSignature(invalidNotificationRaw), event: "payment.paid" },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(invalidNotification.status, 400);
  assert.deepEqual(invalidNotification.body, { error: "invalid_notification" });

  // payment.paid válido: confirma.
  const paid = await processEpayWebhook(
    paidRaw,
    {
      storeSignature: storeSignature(paidRaw),
      event: "payment.paid",
      delivery: "evt_1",
    },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(paid.status, 200);
  assert.deepEqual(paid.body, { ok: true, result: "confirmed" });
  assert.deepEqual(calls, [`GET ${TEST_CONFIG.apiUrl}/payments/pay_STORE01`]);

  const confirmed = await readPayment(ctx.db, String(local.id));
  assert.equal(confirmed.status, "confirmed");
  assert.equal(String(confirmed.amount), "2500.00");

  // Pagamento desconhecido na ePay (404) → 200 ignorado, sem erro permanente.
  const unknownRaw = JSON.stringify({ id: "evt_x", event: "payment.paid", data: { id: "pay_NAOEXISTE" } });
  const unknown = await processEpayWebhook(
    unknownRaw,
    { storeSignature: storeSignature(unknownRaw), event: "payment.paid" },
    { config: TEST_CONFIG, fetchImpl, admin: ctx.admin.asSupabase() }
  );
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.body, { ok: true, ignored: true, reason: "not_found" });
});

test("pending, timeout e indisponibilidade da ePay nunca rejeitam; failed rejeita e permite novo pedido; pagamento tardio fica para reconciliação", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "basico", "monthly", "pay_PEND01");
  assert.equal(String(local.amount), "99.00");

  const pendingRemote = remoteForLocal(local, { id: "pay_PEND01", status: "pending", paid_at: null });
  const raw = JSON.stringify({ id: pendingRemote.id, status: "pending" });
  const headers = { callbackSignature: callbackSignature(raw) };

  const pending = await processEpayWebhook(raw, headers, {
    config: TEST_CONFIG,
    fetchImpl: fakeEpayFetch([pendingRemote]),
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(pending.status, 200);
  assert.deepEqual(pending.body, { ok: true, result: "pending" });
  const stillPending = await readPayment(ctx.db, String(local.id));
  assert.equal(stillPending.status, "pending");
  assert.equal(stillPending.provider_status, "pending");
  assert.equal(stillPending.reconciliation_required, false);

  // Timeout na consulta do estado remoto: 502 para a ePay repetir; pedido intacto.
  const hangingFetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("abortado");
        error.name = "AbortError";
        reject(error);
      });
    })) as typeof fetch;
  const timedOut = await processEpayWebhook(raw, headers, {
    config: { ...TEST_CONFIG, timeoutMs: 25 },
    fetchImpl: hangingFetch,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(timedOut.status, 502);
  assert.deepEqual(timedOut.body, { error: "epay_unavailable" });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");

  // Erro 5xx da ePay na consulta: 502, pedido intacto (não rejeitar às cegas).
  const unavailableFetch = (async () => jsonResponse({ message: "indisponível" }, 503)) as typeof fetch;
  const unavailable = await processEpayWebhook(raw, headers, {
    config: TEST_CONFIG,
    fetchImpl: unavailableFetch,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(unavailable.status, 502);
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");
  assert.equal((await readPayment(ctx.db, String(local.id))).reconciliation_required, false);

  // Agora a ePay diz que falhou: rejeita uma única vez e mantém assinatura pendente.
  const failedRemote = remoteForLocal(local, {
    id: "pay_PEND01",
    status: "failed",
    paid_at: null,
    failure_code: "insufficient_funds",
    failure_message: "Saldo insuficiente no M-Pesa.",
  });
  const failedRaw = JSON.stringify({ id: failedRemote.id, status: "failed" });
  const failedHeaders = { callbackSignature: callbackSignature(failedRaw) };
  const failed = await processEpayWebhook(failedRaw, failedHeaders, {
    config: TEST_CONFIG,
    fetchImpl: fakeEpayFetch([failedRemote]),
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(failed.status, 200);
  assert.deepEqual(failed.body, { ok: true, result: "rejected" });

  const rejected = await readPayment(ctx.db, String(local.id));
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.provider_status, "failed");
  assert.match(String(rejected.notes), /failed: insufficient_funds: Saldo insuficiente no M-Pesa\./);
  assert.equal(rejected.reconciliation_required, false);
  assert.equal((await readSubscription(ctx.db, ctx.business.businessId)).status, "pending");

  const failedAgain = await processEpayWebhook(failedRaw, failedHeaders, {
    config: TEST_CONFIG,
    fetchImpl: fakeEpayFetch([failedRemote]),
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(failedAgain.status, 200);
  assert.deepEqual(failedAgain.body, { ok: true, result: "already" });
  const rejectAudits = (await readAuditLogs(ctx.db, ctx.business.businessId)).filter(
    (a) => a.action === "payment_rejected"
  );
  assert.equal(rejectAudits.length, 1);

  // Pedido de substituição: é permitido porque o anterior já não está pendente.
  const replacement = await createClaimedPayment(ctx, "basico", "monthly", "pay_NOVO02");
  assert.equal(String(replacement.amount), "99.00");
  assert.notEqual(replacement.reference, local.reference);
  assert.equal(replacement.subscription_id, local.subscription_id);

  const replacementRemote = remoteForLocal(replacement, { id: "pay_NOVO02", status: "paid" });
  const settledReplacement = await settleEpayPayment(replacementRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(settledReplacement, { result: "confirmed", paymentId: String(replacement.id) });
  const activeSub = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(activeSub.status, "active");
  const periodEnd = stamp(activeSub);

  // O cliente consegue pagar o link antigo depois: a ePay informa paid.
  // Não pode ativar nem renovar; fica marcado para reconciliação manual.
  const lateRemote = remoteForLocal(local, { id: "pay_PEND01", status: "paid" });
  const lateCalls: string[] = [];
  const late = await processEpayWebhook(
    JSON.stringify({ id: lateRemote.id, status: "paid" }),
    { callbackSignature: callbackSignature(JSON.stringify({ id: lateRemote.id, status: "paid" })) },
    {
      config: TEST_CONFIG,
      fetchImpl: fakeEpayFetch([lateRemote, replacementRemote], lateCalls),
      admin: ctx.admin.asSupabase(),
    }
  );
  assert.equal(late.status, 200);
  assert.deepEqual(late.body, { ok: true, result: "reconciliation" });

  const lateLocal = await readPayment(ctx.db, String(local.id));
  assert.equal(lateLocal.status, "rejected");
  assert.equal(lateLocal.reconciliation_required, true);
  assert.match(String(lateLocal.reconciliation_reason), /^late_paid_after_rejected:/);
  assert.ok(lateLocal.reconciliation_flagged_at instanceof Date);

  // Assinatura e período ficam exatamente como o pagamento válido deixou.
  const subAfterLate = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(stamp(subAfterLate), periodEnd);
  assert.equal((await readPayment(ctx.db, String(replacement.id))).status, "confirmed");
  const confirmAudits = (await readAuditLogs(ctx.db, ctx.business.businessId)).filter(
    (a) => a.action === "payment_confirmed"
  );
  assert.equal(confirmAudits.length, 1);
  assert.equal((confirmAudits[0]?.details as { payment_id?: string }).payment_id, String(replacement.id));

  // Repetição do aviso tardio continua em reconciliação, sem efeitos novos.
  const lateAgain = await settleEpayPayment(lateRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(lateAgain.result, "reconciliation");
  assert.equal(stamp(await readSubscription(ctx.db, ctx.business.businessId)), periodEnd);
});

test("cancelado no checkout rejeita sem ativar a assinatura e aceita nova tentativa", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "profissional", "yearly", "pay_CANCEL1");
  const cancelledRemote = remoteForLocal(local, { id: "pay_CANCEL1", status: "cancelled", paid_at: null });
  const raw = JSON.stringify({ id: cancelledRemote.id, status: "cancelled" });

  const outcome = await processEpayWebhook(
    raw,
    { callbackSignature: callbackSignature(raw) },
    { config: TEST_CONFIG, fetchImpl: fakeEpayFetch([cancelledRemote]), admin: ctx.admin.asSupabase() }
  );
  assert.equal(outcome.status, 200);
  assert.deepEqual(outcome.body, { ok: true, result: "rejected" });

  const rejected = await readPayment(ctx.db, String(local.id));
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.provider_status, "cancelled");
  assert.match(String(rejected.notes), /cancelled: estado remoto cancelled/);
  assert.equal((await readSubscription(ctx.db, ctx.business.businessId)).status, "pending");

  // O mesmo pedido não pode ser "reaberto" por um pedido de pagamento posterior.
  const replacement = await createClaimedPayment(ctx, "profissional", "yearly", "pay_CANCEL2");
  assert.notEqual(replacement.id, local.id);
  assert.equal(String(replacement.amount), "1590.00");
});

test("pagamento antigo ultrapassado por pedido mais recente não renova duas vezes e é marcado como reconciliation", async () => {
  const ctx = await setup();
  const older = await createClaimedPayment(ctx, "profissional", "monthly", "pay_ANTIGO1");

  // Novo pedido B na mesma assinatura, criado depois de A (mais recente).
  const newerId = randomUUID();
  const newerReference = `CC-SUP-${randomUUID().slice(0, 8).toUpperCase()}`;
  await ctx.db.query(
    `insert into public.subscription_payments
      (id, business_id, subscription_id, plan_id, amount, currency, billing_cycle, payment_method, status, reference, provider, provider_payment_id, provider_livemode, created_at)
     values ($1, $2, $3, $4, 159, 'MZN', 'monthly', 'other', 'pending', $5, 'epay', 'pay_NOVO01', false, now() + interval '1 millisecond')`,
    [newerId, ctx.business.businessId, older.subscription_id, older.plan_id, newerReference]
  );
  const newer = await readPayment(ctx.db, newerId);

  ctx.admin.asServiceRole();
  const confirmNewer = await ctx.admin.rpc("confirm_subscription_payment", {
    p_payment_id: newer.id,
    p_confirm: true,
    p_notes: "Confirmação do pedido mais recente no teste",
  });
  assert.equal(confirmNewer.error, null);
  const activeSub = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(activeSub.status, "active");
  const periodEnd = stamp(activeSub);

  // A chega pago tarde: RPC recusa por payment_superseded; A é rejeitado e
  // marcado para reconciliação; a assinatura não é tocada.
  const olderRemote = remoteForLocal(older, { id: "pay_ANTIGO1", status: "paid" });
  const settled = await settleEpayPayment(olderRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(settled, {
    result: "reconciliation",
    paymentId: String(older.id),
    reason: "late_paid_superseded",
  });

  const olderAfter = await readPayment(ctx.db, String(older.id));
  assert.equal(olderAfter.status, "rejected");
  assert.equal(olderAfter.reconciliation_required, true);
  assert.match(String(olderAfter.reconciliation_reason), /^late_paid_superseded: pagamento ePay pay_ANTIGO1/);
  assert.match(String(olderAfter.notes), /não aplicado/);
  assert.ok(olderAfter.confirmed_at instanceof Date);
  assert.equal((await readPayment(ctx.db, newerId)).status, "confirmed");

  const subAfter = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(stamp(subAfter), periodEnd);
  const confirmedAudits = (await readAuditLogs(ctx.db, ctx.business.businessId)).filter(
    (a) => a.action === "payment_confirmed"
  );
  assert.equal(confirmedAudits.length, 1);
  assert.equal((confirmedAudits[0]?.details as { payment_id?: string }).payment_id, newerId);

  // Um pedido C posterior renova a partir do fim do período actual (não duplica).
  const third = await createClaimedPayment(ctx, "empresarial", "yearly", "pay_TERCEIRO");
  assert.equal(String(third.amount), "2500.00");
  const thirdRemote = remoteForLocal(third, { id: "pay_TERCEIRO", status: "paid" });
  const thirdSettled = await settleEpayPayment(thirdRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(thirdSettled, { result: "confirmed", paymentId: String(third.id) });

  const finalSub = await readSubscription(ctx.db, ctx.business.businessId);
  assert.equal(finalSub.status, "active");
  assert.equal(finalSub.plan_id, third.plan_id);
  assert.equal(finalSub.billing_cycle, "yearly");
  const expectedEnd = await expectIso(
    ctx.db,
    "select ($1::timestamptz + interval '1 year') as expected",
    new Date(periodEnd).toISOString()
  );
  assert.equal(stamp(finalSub), expectedEnd);
  assert.equal(millis(finalSub.current_period_start), periodEnd);
});

test("recuperação por referência associa id remoto uma vez; duplicado pago divergente marca reconciliação; outros fornecedores nunca são tocados", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "basico", "yearly", null);
  assert.equal(local.provider_payment_id, null);

  // O POST anterior criou na ePay mas a resposta perdeu-se: chega o id remoto
  // por referência (ex.: webhook/regresso). Associa e confirma.
  const recoveredId = "pay_RECUPERADO";
  const remote = remoteForLocal(local, {
    id: recoveredId,
    status: "paid",
    payment_url: `https://checkout.epay.co.mz/p/${recoveredId}`,
  });
  const first = await settleEpayPayment(remote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(first, { result: "confirmed", paymentId: String(local.id) });

  const confirmed = await readPayment(ctx.db, String(local.id));
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.provider_payment_id, recoveredId);
  assert.equal(confirmed.provider_checkout_url, `https://checkout.epay.co.mz/p/${recoveredId}`);
  assert.equal(confirmed.provider, "epay");
  const periodEnd = stamp(await readSubscription(ctx.db, ctx.business.businessId));

  // Outro pagamento remoto PAGO com a mesma referência mas id diferente:
  // não pode ser aplicado duas vezes nem apagar o rasto.
  const duplicatePaid = remoteForLocal(local, {
    id: "pay_DUPLICADO",
    status: "paid",
    amount: "990.00",
  });
  const duplicate = await settleEpayPayment(duplicatePaid, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.equal(duplicate.result, "reconciliation");
  assert.ok("reason" in duplicate && duplicate.reason.startsWith("remote_payment_id_mismatch:"));
  const flagged = await readPayment(ctx.db, String(local.id));
  assert.equal(flagged.status, "confirmed");
  assert.equal(flagged.provider_payment_id, recoveredId);
  assert.equal(flagged.reconciliation_required, true);
  assert.match(String(flagged.reconciliation_reason), /pay_DUPLICADO/);
  assert.equal(stamp(await readSubscription(ctx.db, ctx.business.businessId)), periodEnd);

  // Duplicado ainda pendente com outro id: ignorado sem mexer em nada.
  const duplicatePending = remoteForLocal(local, { id: "pay_DUPLICADO_2", status: "pending", paid_at: null });
  const ignored = await settleEpayPayment(duplicatePending, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(ignored, { result: "not_found" });
  assert.equal((await readPayment(ctx.db, String(local.id))).provider_payment_id, recoveredId);

  // Pagamento manual/PaySuite com a mesma referência nunca é alterado pela ePay.
  const otherBusiness = await createBusiness(ctx.db, "Outro Negócio Fictício");
  const manual = await createPaymentViaRpc(ctx.db, ctx.admin, otherBusiness, "profissional", "monthly");
  await ctx.db.query(
    "update public.subscription_payments set provider = 'paysuite', provider_payment_id = 'ps_123' where id = $1",
    [manual.id]
  );
  const manualRemote = makeRemotePayment({
    id: "pay_PARA_MANUAL",
    status: "paid",
    amount: "159.00",
    external_reference: String(manual.reference),
  });
  const untouched = await settleEpayPayment(manualRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(untouched, { result: "not_found" });
  const manualAfter = await readPayment(ctx.db, String(manual.id));
  assert.equal(manualAfter.status, "pending");
  assert.equal(manualAfter.provider, "paysuite");
  assert.equal(manualAfter.provider_payment_id, "ps_123");
  assert.equal(manualAfter.reconciliation_required, false);
  assert.equal((await readSubscription(ctx.db, otherBusiness.businessId)).status, "pending");

  // Id remoto inválido é erro definitivo, nunca toca na base.
  const invalidRemote = { ...remote, id: "../../etc" } as EpayPayment;
  const invalid = await settleEpayPayment(invalidRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(invalid, { result: "error", message: "invalid_remote_id", retryable: false });
});

test("validação rigorosa: valor, moeda, referência, ambiente e metadata divergentes nunca confirmam e ficam em reconciliação", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "profissional", "monthly", "pay_VALIDAR1");

  const cases: Array<{ name: string; overrides: Partial<EpayPayment>; reason: string }> = [
    { name: "valor 249 num pedido de 159", overrides: { amount: "249.00" }, reason: "amount_mismatch" },
    { name: "valor 158.99", overrides: { amount: "158.99" }, reason: "amount_mismatch" },
    { name: "moeda USD", overrides: { currency: "USD" }, reason: "currency_mismatch" },
    { name: "referência diferente", overrides: { external_reference: "CC-OUTRA-REF" }, reason: "reference_mismatch" },
    { name: "ambiente live em chave de teste", overrides: { livemode: true }, reason: "livemode_mismatch" },
    { name: "metadata de outro pagamento", overrides: { metadata: { payment_id: "outro-id" } }, reason: "metadata_mismatch" },
  ];

  for (const scenario of cases) {
    const remote = remoteForLocal(local, { id: "pay_VALIDAR1", status: "paid", ...scenario.overrides });
    const result = await settleEpayPayment(remote, {
      config: TEST_CONFIG,
      admin: ctx.admin.asSupabase(),
    });
    assert.deepEqual(
      result,
      { result: "invalid", paymentId: String(local.id), reason: `invalid_payment:${scenario.reason}` },
      scenario.name
    );
    const row = await readPayment(ctx.db, String(local.id));
    assert.equal(row.status, "pending", scenario.name);
    assert.equal(row.reconciliation_required, true, scenario.name);
    assert.equal(row.reconciliation_reason, `invalid_payment:${scenario.reason}`, scenario.name);
    assert.equal((await readSubscription(ctx.db, ctx.business.businessId)).status, "pending", scenario.name);
  }

  // Estado remoto desconhecido não é interpretado como pago nem como falha.
  const unknownRemote = remoteForLocal(local, {
    id: "pay_VALIDAR1",
    status: "processing" as EpayPayment["status"],
  });
  const unknown = await settleEpayPayment(unknownRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(unknown, {
    result: "invalid",
    paymentId: String(local.id),
    reason: "unknown_remote_status_processing",
  });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");

  // Quando os dados remotos passam a bater certo, confirma e limpa a marca.
  const validRemote = remoteForLocal(local, { id: "pay_VALIDAR1", status: "paid" });
  const confirmed = await settleEpayPayment(validRemote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(confirmed, { result: "confirmed", paymentId: String(local.id) });
  const finalRow = await readPayment(ctx.db, String(local.id));
  assert.equal(finalRow.status, "confirmed");
  assert.equal(finalRow.reconciliation_required, false);
  assert.equal(finalRow.reconciliation_reason, null);
  assert.equal(finalRow.reconciliation_flagged_at, null);
});

test("erros transitórios de base durante a liquidação são retryable e o webhook responde 500", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "basico", "monthly", "pay_DBERR01");
  const remote = remoteForLocal(local, { id: "pay_DBERR01", status: "paid" });
  const raw = JSON.stringify({ id: remote.id, status: "paid" });

  // Falha ao confirmar (RPC): pedido continua pendente e resultado é retryable.
  ctx.admin.failNextRpcError = "connection reset by peer";
  const retryable = await settleEpayPayment(remote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(retryable, { result: "error", message: "connection reset by peer", retryable: true });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");
  assert.equal((await readSubscription(ctx.db, ctx.business.businessId)).status, "pending");

  // O mesmo erro através do webhook → 500 para a ePay repetir.
  ctx.admin.failNextRpcError = "connection reset by peer";
  const failedWebhook = await processEpayWebhook(
    raw,
    { callbackSignature: callbackSignature(raw) },
    { config: TEST_CONFIG, fetchImpl: fakeEpayFetch([remote]), admin: ctx.admin.asSupabase() }
  );
  assert.equal(failedWebhook.status, 500);
  assert.deepEqual(failedWebhook.body, { ok: false, result: "error" });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");

  // Repetição posterior (depois de a BD recuperar) confirma normalmente.
  const ok = await processEpayWebhook(
    raw,
    { callbackSignature: callbackSignature(raw) },
    { config: TEST_CONFIG, fetchImpl: fakeEpayFetch([remote]), admin: ctx.admin.asSupabase() }
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { ok: true, result: "confirmed" });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "confirmed");
});

test("erro de rede/timeout na liquidação directa devolve pendente e nunca rejeita", async () => {
  const ctx = await setup();
  const local = await createClaimedPayment(ctx, "profissional", "monthly", "pay_REDE01");
  const remote = remoteForLocal(local, { id: "pay_REDE01", status: "paid" });

  // Falha ao guardar o tracking do fornecedor: erro retryable antes de confirmar.
  ctx.admin.failNextUpdateError = "db temporarily unavailable";
  const trackingFailed = await settleEpayPayment(remote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(trackingFailed, {
    result: "error",
    message: "db temporarily unavailable",
    retryable: true,
  });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");
  assert.equal((await readSubscription(ctx.db, ctx.business.businessId)).status, "pending");

  // Sem configuração ePay: erro definitivo, nada é alterado.
  const unconfigured = await settleEpayPayment(remote, {
    config: null,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(unconfigured, { result: "error", message: "epay_not_configured", retryable: false });
  assert.equal((await readPayment(ctx.db, String(local.id))).status, "pending");

  // Recuperando, confirma.
  const ok = await settleEpayPayment(remote, {
    config: TEST_CONFIG,
    admin: ctx.admin.asSupabase(),
  });
  assert.deepEqual(ok, { result: "confirmed", paymentId: String(local.id) });
});
