/**
 * Teste manual (opt-in) contra o SANDBOX da ePay com dados fictícios.
 *
 * Nunca aceita chaves sk_live_ (aborta antes de qualquer pedido) e nunca
 * imprime a chave nem cabeçalhos de autorização. Usa a base isolada PGlite
 * e as mesmas funções de produção (epay-core / epay.ts).
 *
 * Uso (PowerShell, sem escrever segredos no histórico):
 *   $env:EPAY_SECRET_KEY="sk_test_..."; npx tsx tests/epay/sandbox-live.ts
 *
 * O checkout alojado é substituído por POST /v1/payments/{id}/charge com os
 * números de teste oficiais (…1234567 = pago; …0000002 = recusado;
 * …0000004 = cancelado; …0000001 = timeout). Sem callback_url público HTTPS,
 * o levantamento do estado é feito por GET /v1/payments/{id}/status.
 */
import assert from "node:assert/strict";
import {
  EpayApiError,
  buildEpayCheckoutUrls,
  buildPlanPaymentDescription,
  createEpayPayment,
  describeEpayFailure,
  getEpayPayment,
  listEpayPaymentsByReference,
  readEpayConfig,
  validateEpayPaymentForLocal,
  type EpayPayment,
  type EpayRuntimeConfig,
} from "../../src/lib/epay-core";
import { settleEpayPayment } from "../../src/lib/epay";
import {
  FakeAdmin,
  claimEpay,
  createBusiness,
  createPaymentViaRpc,
  getPlan,
  queryRows,
  readPayment,
  readSubscription,
  setupDb,
  sleep,
  type BusinessFixture,
} from "./helpers";

const SITE_URL = "http://localhost:3000"; // sem callback_url público neste teste
const PAID_PHONE = "841234567";
const DECLINED_PHONE = "840000002";
const CANCELLED_PHONE = "840000004";
const TIMEOUT_PHONE = "840000001";

type SandboxRow = {
  scenario: string;
  plan: string;
  cycle: string;
  expected: number;
  remote_amount: string | null;
  remote_status: string | null;
  remote_id: string;
  local_status: string;
  settlement: string;
  period_end?: string;
};

type ApiResponse = { status: number; json: unknown };

async function apiCall(
  config: EpayRuntimeConfig,
  path: string,
  init: { method?: string; body?: string } = {}
): Promise<ApiResponse> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.secretKey}`,
    Accept: "application/json",
  };
  if (init.body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${config.apiUrl}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
    signal: AbortSignal.timeout(15_000),
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function chargeSandbox(
  config: EpayRuntimeConfig,
  remoteId: string,
  phone: string
): Promise<Record<string, unknown>> {
  const res = await apiCall(config, `/payments/${encodeURIComponent(remoteId)}/charge`, {
    method: "POST",
    body: JSON.stringify({
      method: "mpesa",
      phone,
      customer_name: "Cliente Sandbox Fictício",
      customer_email: "sandbox@teste.invalid",
    }),
  });
  assert.equal(res.status, 202, `charge ${remoteId} devolveu HTTP ${res.status}`);
  const body = res.json as Record<string, unknown>;
  assert.equal(body.status, "pending");
  return body;
}

async function waitForFinalState(
  config: EpayRuntimeConfig,
  remoteId: string,
  timeoutMs = 30_000,
  intervalMs = 2_000
): Promise<Record<string, unknown> | null> {
  const started = Date.now();
  let last: Record<string, unknown> | null = null;
  while (Date.now() - started < timeoutMs) {
    const res = await apiCall(config, `/payments/${encodeURIComponent(remoteId)}/status`);
    if (res.status === 200 && res.json && typeof res.json === "object") {
      last = res.json as Record<string, unknown>;
      if (last.status === "paid" || last.status === "failed" || last.status === "cancelled") {
        return last;
      }
    } else if (res.status !== 429) {
      throw new Error(`status ${remoteId} devolveu HTTP ${res.status}`);
    }
    await sleep(intervalMs);
  }
  return last;
}

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  return Date.parse(String(value));
}

function safeError(error: unknown): string {
  if (error instanceof EpayApiError) return `EpayApiError HTTP ${error.status} (${error.code ?? "sem código"})`;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "erro desconhecido";
}

async function createRemoteForLocal(
  config: EpayRuntimeConfig,
  admin: FakeAdmin,
  local: Record<string, unknown>,
  planName: string,
  cycle: "monthly" | "yearly",
  slug: string,
  overrides: { idempotencyKey?: string } = {}
): Promise<{ remote: EpayPayment; replayed: boolean }> {
  const localId = String(local.id);
  const urls = buildEpayCheckoutUrls(SITE_URL, localId);
  assert.equal(urls.callbackUrl, null);
  const created = await createEpayPayment(config, {
    amount: Number(local.amount),
    reference: String(local.reference),
    description: buildPlanPaymentDescription(planName, cycle),
    returnUrl: urls.returnUrl,
    cancelUrl: urls.cancelUrl,
    callbackUrl: urls.callbackUrl,
    idempotencyKey: overrides.idempotencyKey ?? localId,
    metadata: { payment_id: localId, plan_slug: slug, billing_cycle: cycle },
  });

  const remote = created.payment;
  assert.equal(remote.status, "pending");
  assert.equal(remote.amount, Number(local.amount).toFixed(2));
  assert.equal(remote.currency, "MZN");
  assert.equal(remote.description, buildPlanPaymentDescription(planName, cycle));
  assert.equal(remote.external_reference, String(local.reference));
  assert.equal(remote.livemode, false);
  assert.match(String(remote.payment_url), /^https:\/\//);
  assert.deepEqual(remote.metadata, {
    payment_id: localId,
    plan_slug: slug,
    billing_cycle: cycle,
  });
  assert.deepEqual(
    validateEpayPaymentForLocal(
      remote,
      {
        id: localId,
        amount: Number(local.amount),
        currency: "MZN",
        reference: String(local.reference),
      },
      false
    ),
    { ok: true }
  );

  // Estado inicial real: pending; confirmar que o GET devolve o mesmo pedido.
  const fetched = await getEpayPayment(config, remote.id);
  assert.equal(fetched.status, "pending");
  assert.equal(fetched.id, remote.id);

  // Mesma via de recuperação usada em produção quando o id remoto ainda não
  // está gravado: encontra por referência, valida e associa.
  admin.asServiceRole();
  const pendingSettlement = await settleEpayPayment(remote, {
    config,
    admin: admin.asSupabase(),
  });
  assert.deepEqual(pendingSettlement, { result: "pending", paymentId: localId });

  return { remote, replayed: created.replayed };
}

async function main(): Promise<void> {
  const config = readEpayConfig(process.env);
  if (!config) {
    console.error("Sandbox: EPAY_SECRET_KEY ausente ou inválida (não foi feito nenhum pedido).");
    process.exitCode = 1;
    return;
  }
  if (!config.secretKey.startsWith("sk_test_") || config.expectedLivemode !== false) {
    console.error("Sandbox: recusado — só corre com chave sk_test_ (ambiente de teste).");
    process.exitCode = 1;
    return;
  }
  console.log(`Sandbox ePay: API ${config.apiUrl} (chave de teste, nunca impressa).`);

  const db = await setupDb();
  const admin = new FakeAdmin(db);
  const rows: SandboxRow[] = [];

  const combos: Array<{ slug: string; cycle: "monthly" | "yearly"; expected: number }> = [
    { slug: "basico", cycle: "monthly", expected: 99 },
    { slug: "basico", cycle: "yearly", expected: 990 },
    { slug: "profissional", cycle: "monthly", expected: 159 },
    { slug: "profissional", cycle: "yearly", expected: 1590 },
    { slug: "empresarial", cycle: "monthly", expected: 250 },
    { slug: "empresarial", cycle: "yearly", expected: 2500 },
  ];

  const byCombo = new Map<string, BusinessFixture>();

  try {
    for (const combo of combos) {
      const scenario = `${combo.slug}/${combo.cycle}`;
      const business = await createBusiness(db, `Sandbox ${scenario}`);
      const plan = await getPlan(db, combo.slug);
      const payment = await createPaymentViaRpc(db, admin, business, combo.slug, combo.cycle);
      assert.equal(Number(payment.amount), combo.expected);
      assert.equal(payment.currency, "MZN");
      await claimEpay(db, String(payment.id), null);
      const local = await readPayment(db, String(payment.id));

      const { remote, replayed } = await createRemoteForLocal(
        config,
        admin,
        local,
        String(plan.name),
        combo.cycle,
        combo.slug
      );
      assert.equal(replayed, false);
      byCombo.set(scenario, business);

      // Idempotência real: repetir o POST com a mesma chave devolve o mesmo
      // pagamento (Idempotent-Replayed) sem criar outro.
      if (scenario === "basico/monthly") {
        const urls = buildEpayCheckoutUrls(SITE_URL, String(local.id));
        const replayInput = {
          amount: Number(local.amount),
          reference: String(local.reference),
          description: buildPlanPaymentDescription(String(plan.name), combo.cycle),
          returnUrl: urls.returnUrl,
          cancelUrl: urls.cancelUrl,
          callbackUrl: urls.callbackUrl,
          idempotencyKey: String(local.id),
          metadata: { payment_id: String(local.id), plan_slug: combo.slug, billing_cycle: combo.cycle },
        };
        const replay = await createEpayPayment(config, replayInput);
        assert.equal(replay.replayed, true);
        assert.equal(replay.payment.id, remote.id);

        // Mesma chave com outro corpo → 409 idempotency_key_reused.
        await assert.rejects(
          () =>
            createEpayPayment(config, {
              ...replayInput,
              description: buildPlanPaymentDescription(String(plan.name), "yearly"),
            }),
          (error: unknown) =>
            error instanceof EpayApiError &&
            error.status === 409 &&
            error.code === "idempotency_key_reused"
        );

        const list = await listEpayPaymentsByReference(config, String(local.reference));
        assert.deepEqual(
          list.map((p) => p.id),
          [remote.id],
          "lista por referência devolve exactamente um pagamento"
        );
        console.log("[idempotência] replay devolveu o mesmo id; chave reutilizada → 409; lista por referência = 1");
      }

      const charge = await chargeSandbox(config, remote.id, PAID_PHONE);
      assert.equal(charge.status, "pending");
      const finalState = await waitForFinalState(config, remote.id);
      assert.equal(finalState?.status, "paid", `${scenario}: estado final ${String(finalState?.status)}`);

      const paidRemote = await getEpayPayment(config, remote.id);
      assert.equal(paidRemote.status, "paid");
      assert.ok(paidRemote.paid_at);
      assert.equal(paidRemote.payment_type, "mpesa");
      assert.equal(paidRemote.amount, combo.expected.toFixed(2));
      assert.equal(paidRemote.livemode, false);

      admin.asServiceRole();
      const settled = await settleEpayPayment(paidRemote, { config, admin: admin.asSupabase() });
      assert.deepEqual(settled, { result: "confirmed", paymentId: String(local.id) });

      const confirmed = await readPayment(db, String(local.id));
      assert.equal(confirmed.status, "confirmed");
      assert.equal(confirmed.provider, "epay");
      assert.equal(confirmed.provider_payment_id, remote.id);
      assert.equal(confirmed.provider_status, "paid");
      assert.equal(confirmed.provider_livemode, false);
      assert.equal(confirmed.reconciliation_required, false);
      assert.ok(confirmed.provider_paid_at instanceof Date);
      assert.match(String(confirmed.notes), new RegExp(remote.id));

      const sub = await readSubscription(db, business.businessId);
      assert.equal(sub.status, "active");
      assert.equal(sub.plan_id, payment.plan_id);
      assert.equal(sub.billing_cycle, combo.cycle);
      const startMs = toMillis(sub.current_period_start);
      const endMs = toMillis(sub.current_period_end);
      const expectedEnd = await queryRows<{ expected: Date }>(
        db,
        `select ($1::timestamptz + interval '${combo.cycle === "monthly" ? "1 month" : "1 year"}') as expected`,
        [new Date(startMs).toISOString()]
      );
      assert.equal(endMs, toMillis(expectedEnd[0]!.expected));

      // Callback repetido (novo GET + liquidação) não renova outra vez.
      const again = await settleEpayPayment(paidRemote, { config, admin: admin.asSupabase() });
      assert.deepEqual(again, { result: "already", paymentId: String(local.id), status: "confirmed" });
      const subAgain = await readSubscription(db, business.businessId);
      assert.equal(toMillis(subAgain.current_period_end), endMs);

      rows.push({
        scenario,
        plan: String(plan.name),
        cycle: combo.cycle,
        expected: combo.expected,
        remote_amount: paidRemote.amount,
        remote_status: paidRemote.status,
        remote_id: remote.id,
        local_status: confirmed.status,
        settlement: settled.result,
        period_end: new Date(endMs).toISOString(),
      });
      console.log(`[pago] ${scenario}: ${paidRemote.amount} MZN · ${paidRemote.description} · ${remote.id} → confirmed`);
    }

    // Renovação real: novo pagamento no negócio já activo (Profissional mensal)
    // com outro plano/ciclo; o novo período começa no fim do período actual.
    const renewalBase = byCombo.get("profissional/monthly");
    assert.ok(renewalBase);
    const beforeRenewal = await readSubscription(db, renewalBase.businessId);
    const oldEndMs = toMillis(beforeRenewal.current_period_end);
    admin.asServiceRole();
    const renewalPayment = await createPaymentViaRpc(db, admin, renewalBase, "empresarial", "yearly");
    assert.equal(Number(renewalPayment.amount), 2500);
    await claimEpay(db, String(renewalPayment.id), null);
    const renewalLocal = await readPayment(db, String(renewalPayment.id));
    const renewalPlan = await getPlan(db, "empresarial");
    const renewalRemoteInfo = await createRemoteForLocal(
      config,
      admin,
      renewalLocal,
      String(renewalPlan.name),
      "yearly",
      "empresarial"
    );
    const renewalRemote = renewalRemoteInfo.remote;
    await chargeSandbox(config, renewalRemote.id, PAID_PHONE);
    const renewalFinal = await waitForFinalState(config, renewalRemote.id);
    assert.equal(renewalFinal?.status, "paid");
    const renewalPaid = await getEpayPayment(config, renewalRemote.id);
    admin.asServiceRole();
    const renewalSettled = await settleEpayPayment(renewalPaid, {
      config,
      admin: admin.asSupabase(),
    });
    assert.deepEqual(renewalSettled, { result: "confirmed", paymentId: String(renewalPayment.id) });
    const afterRenewal = await readSubscription(db, renewalBase.businessId);
    assert.equal(afterRenewal.status, "active");
    assert.equal(afterRenewal.plan_id, renewalPayment.plan_id);
    assert.equal(afterRenewal.billing_cycle, "yearly");
    assert.equal(toMillis(afterRenewal.current_period_start), oldEndMs);
    const expectedRenewalEnd = await queryRows<{ expected: Date }>(
      db,
      "select ($1::timestamptz + interval '1 year') as expected",
      [new Date(oldEndMs).toISOString()]
    );
    assert.equal(toMillis(afterRenewal.current_period_end), toMillis(expectedRenewalEnd[0]!.expected));
    rows.push({
      scenario: "renovação empresarial/yearly",
      plan: String(renewalPlan.name),
      cycle: "yearly",
      expected: 2500,
      remote_amount: renewalPaid.amount,
      remote_status: renewalPaid.status,
      remote_id: renewalRemote.id,
      local_status: String((await readPayment(db, String(renewalPayment.id))).status),
      settlement: renewalSettled.result,
      period_end: new Date(toMillis(afterRenewal.current_period_end)).toISOString(),
    });
    console.log(
      `[renovação] empresarial/yearly: período começa em ${new Date(oldEndMs).toISOString()} (fim do anterior) → confirmed`
    );

    // Falha real no sandbox (número …0000002): failed → rejected, sem activar.
    {
      const business = await createBusiness(db, "Sandbox falha");
      const plan = await getPlan(db, "basico");
      const payment = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
      await claimEpay(db, String(payment.id), null);
      const local = await readPayment(db, String(payment.id));
      const { remote } = await createRemoteForLocal(config, admin, local, String(plan.name), "monthly", "basico");
      await chargeSandbox(config, remote.id, DECLINED_PHONE);
      const finalState = await waitForFinalState(config, remote.id);
      const remoteFailed = await getEpayPayment(config, remote.id);
      assert.ok(remoteFailed.status === "failed" || remoteFailed.status === "cancelled", "sandbox devolveu falha");
      admin.asServiceRole();
      const settled = await settleEpayPayment(remoteFailed, { config, admin: admin.asSupabase() });
      assert.deepEqual(settled, {
        result: "rejected",
        paymentId: String(local.id),
        reason: describeEpayFailure(remoteFailed),
      });
      const rejected = await readPayment(db, String(local.id));
      assert.equal(rejected.status, "rejected");
      assert.equal(rejected.reconciliation_required, false);
      assert.equal((await readSubscription(db, business.businessId)).status, "pending");
      const already = await settleEpayPayment(remoteFailed, { config, admin: admin.asSupabase() });
      assert.equal(already.result, "already");
      // Pedido de substituição é permitido.
      const replacement = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
      assert.equal(replacement.status, "pending");
      rows.push({
        scenario: "falha (…0000002)",
        plan: String(plan.name),
        cycle: "monthly",
        expected: 99,
        remote_amount: remoteFailed.amount,
        remote_status: remoteFailed.status,
        remote_id: remoteFailed.id,
        local_status: rejected.status,
        settlement: settled.result,
      });
      console.log(
        `[falha] …0000002: estado=${String(finalState?.status)} failure_code=${String(remoteFailed.failure_code)} → rejected; substituição criada`
      );
    }

    // Cancelamento real no sandbox (número …0000004): rejected, sem activar.
    {
      const business = await createBusiness(db, "Sandbox cancelado");
      const plan = await getPlan(db, "basico");
      const payment = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
      await claimEpay(db, String(payment.id), null);
      const local = await readPayment(db, String(payment.id));
      const { remote } = await createRemoteForLocal(config, admin, local, String(plan.name), "monthly", "basico");
      await chargeSandbox(config, remote.id, CANCELLED_PHONE);
      const finalState = await waitForFinalState(config, remote.id);
      const remoteCancelled = await getEpayPayment(config, remote.id);
      assert.ok(
        remoteCancelled.status === "failed" || remoteCancelled.status === "cancelled",
        "sandbox devolveu cancelamento/falha"
      );
      admin.asServiceRole();
      const settled = await settleEpayPayment(remoteCancelled, { config, admin: admin.asSupabase() });
      assert.deepEqual(settled, {
        result: "rejected",
        paymentId: String(local.id),
        reason: describeEpayFailure(remoteCancelled),
      });
      const rejected = await readPayment(db, String(local.id));
      assert.equal(rejected.status, "rejected");
      assert.equal((await readSubscription(db, business.businessId)).status, "pending");
      rows.push({
        scenario: "cancelado (…0000004)",
        plan: String(plan.name),
        cycle: "monthly",
        expected: 99,
        remote_amount: remoteCancelled.amount,
        remote_status: remoteCancelled.status,
        remote_id: remoteCancelled.id,
        local_status: rejected.status,
        settlement: settled.result,
      });
      console.log(
        `[cancelado] …0000004: estado=${String(finalState?.status)} failure_code=${String(remoteCancelled.failure_code)} → rejected`
      );
    }

    // Timeout / pendente real no sandbox (número …0000001). Pode continuar
    // pendente durante o tempo de espera do PIN: nesse caso o pedido local
    // tem de permanecer pendente (nunca rejeitar sem confirmação remota).
    {
      const business = await createBusiness(db, "Sandbox timeout");
      const plan = await getPlan(db, "profissional");
      const payment = await createPaymentViaRpc(db, admin, business, "profissional", "monthly");
      await claimEpay(db, String(payment.id), null);
      const local = await readPayment(db, String(payment.id));
      const { remote } = await createRemoteForLocal(config, admin, local, String(plan.name), "monthly", "profissional");
      await chargeSandbox(config, remote.id, TIMEOUT_PHONE);
      const finalState = await waitForFinalState(config, remote.id, 14_000, 2_000);
      const remoteNow = await getEpayPayment(config, remote.id);
      admin.asServiceRole();
      const settled = await settleEpayPayment(remoteNow, { config, admin: admin.asSupabase() });
      const current = await readPayment(db, String(local.id));
      let observed: string;
      if (remoteNow.status === "pending") {
        assert.deepEqual(settled, { result: "pending", paymentId: String(local.id) });
        assert.equal(current.status, "pending");
        observed = "pending (aguarda confirmação do PIN no sandbox)";
      } else {
        assert.equal(settled.result, "rejected");
        assert.equal(current.status, "rejected");
        assert.equal((await readSubscription(db, business.businessId)).status, "pending");
        observed = `${remoteNow.status} → rejected`;
      }
      rows.push({
        scenario: "timeout/pendente (…0000001)",
        plan: String(plan.name),
        cycle: "monthly",
        expected: 159,
        remote_amount: remoteNow.amount,
        remote_status: remoteNow.status,
        remote_id: remoteNow.id,
        local_status: current.status,
        settlement: settled.result,
      });
      console.log(
        `[timeout/pendente] …0000001: estado observado=${String(finalState?.status ?? "sem resposta")} · status remoto=${remoteNow.status} → ${observed}`
      );
    }

    // Sanidade final: a base de teste tem exactamente os 6 planos pagos + 1 renovação confirmados.
    const confirmedRows = await queryRows<{ amount: string; billing_cycle: string }>(
      db,
      "select amount, billing_cycle from public.subscription_payments where status = 'confirmed' order by created_at"
    );
    assert.equal(confirmedRows.length, 7);
    const confirmedAmounts = confirmedRows.map((r) => Number(r.amount));
    assert.deepEqual(confirmedAmounts.slice().sort((a, b) => a - b), [99, 159, 250, 990, 1590, 2500, 2500]);

    console.log("\nResumo (sem segredos):");
    console.log(JSON.stringify(rows, null, 2));
    console.log("\nSandbox ePay: todos os cenários verificados com sucesso.");
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(`Sandbox ePay: FALHOU — ${safeError(error)}`);
  process.exitCode = 1;
});
