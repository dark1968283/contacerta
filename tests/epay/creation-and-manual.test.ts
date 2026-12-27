import test from "node:test";
import assert from "node:assert/strict";
import { saveEpayRemotePayment } from "../../src/lib/epay-checkout";
import {
  FakeAdmin,
  claimEpay,
  createBusiness,
  createPaymentViaRpc,
  getPlan,
  queryRows,
  readPayment,
  readSubscription,
  remoteForLocal,
  setupDb,
} from "./helpers";

function amount(value: unknown): number {
  return Number(value);
}

test("criação ePay atómica: RPC insere provider=epay na mesma transacção e mantém as permissões de admin de negócio", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio RPC ePay atómica");
    const plan = await getPlan(db, "profissional");

    admin.asUser(business.employeeUserId);
    const employee = await admin.rpc("create_epay_subscription_payment", {
      p_plan_id: plan.id,
      p_billing_cycle: "monthly",
    });
    assert.equal(employee.data, null);
    assert.deepEqual(employee.error, { message: "admin_required" });
    assert.deepEqual(await queryRows(db, "select id from public.subscription_payments"), []);

    // O pedido é criado já com provider='epay'; não existe update de claim
    // nem janela entre insert e atribuição do fornecedor.
    admin.asUser(business.adminUserId);
    const created = await admin.rpc("create_epay_subscription_payment", {
      p_plan_id: plan.id,
      p_billing_cycle: "monthly",
    });
    assert.equal(created.error, null);
    const payment = created.data as Record<string, unknown>;
    assert.ok(payment.id);
    assert.equal(amount(payment.amount), 159);
    assert.equal(payment.currency, "MZN");
    assert.equal(payment.provider, "epay");
    assert.equal(payment.provider_payment_id, null);
    assert.equal(payment.provider_checkout_url, null);
    assert.equal(payment.status, "pending");
    assert.equal(payment.payment_method, "other");
    assert.equal(payment.notes, "Pagamento automático EPay");

    const stored = await readPayment(db, String(payment.id));
    assert.equal(stored.provider, "epay");
    assert.equal(amount(stored.amount), 159);
    const audit = await queryRows<{ action: string; details: Record<string, unknown> }>(
      db,
      "select action, details from public.subscription_audit_logs where business_id = $1 order by created_at",
      [business.businessId]
    );
    assert.equal(audit.at(-1)?.action, "payment_created");
    assert.equal(audit.at(-1)?.details.provider, "epay");

    const second = await admin.rpc("create_epay_subscription_payment", {
      p_plan_id: plan.id,
      p_billing_cycle: "monthly",
    });
    assert.equal(second.data, null);
    assert.deepEqual(second.error, { message: "payment_already_pending" });

    // Os seis preços são calculados pela mesma RPC atómica, todos já
    // reivindicados como ePay (não só o cenário Profissional mensal).
    const priceCases = [
      ["basico", "monthly", 99],
      ["basico", "yearly", 990],
      ["profissional", "yearly", 1590],
      ["empresarial", "monthly", 250],
      ["empresarial", "yearly", 2500],
    ] as const;
    for (const [slug, billingCycle, expected] of priceCases) {
      const caseBusiness = await createBusiness(db, `RPC ePay ${slug}/${billingCycle}`);
      const casePlan = await getPlan(db, slug);
      admin.asUser(caseBusiness.adminUserId);
      const caseResult = await admin.rpc("create_epay_subscription_payment", {
        p_plan_id: casePlan.id,
        p_billing_cycle: billingCycle,
      });
      assert.equal(caseResult.error, null, `${slug}/${billingCycle}`);
      const row = caseResult.data as Record<string, unknown>;
      assert.equal(amount(row.amount), expected, `${slug}/${billingCycle}`);
      assert.equal(row.currency, "MZN");
      assert.equal(row.provider, "epay");
      assert.equal(row.status, "pending");
    }

    // A RPC manual/legada continua a criar provider NULL e mantém a assinatura
    // sem permissão especial para service_role ou utilizador sem negócio.
    const otherBusiness = await createBusiness(db, "Negócio manual legado");
    const basic = await getPlan(db, "basico");
    admin.asUser(otherBusiness.adminUserId);
    const legacyManual = await admin.rpc("create_subscription_payment", {
      p_plan_id: basic.id,
      p_billing_cycle: "yearly",
      p_payment_method: "bank_transfer",
      p_notes: "Fluxo manual legado",
    });
    assert.equal(legacyManual.error, null);
    const oldStyle = legacyManual.data as Record<string, unknown>;
    assert.equal(amount(oldStyle.amount), 990);
    assert.equal(oldStyle.provider, null);
    assert.equal(oldStyle.payment_method, "bank_transfer");
  } finally {
    await db.close();
  }
});

test("retoma com checkout_url local ausente: GET remoto repõe o link para o mesmo id e nunca troca o id remoto", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio retoma sem URL");
    const localCreated = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
    await claimEpay(db, String(localCreated.id), "pay_RETAKE_EXISTENTE");
    await db.query(
      "update public.subscription_payments set provider_checkout_url = null, provider_status = null where id = $1",
      [localCreated.id]
    );
    const local = await readPayment(db, String(localCreated.id));
    assert.equal(local.provider_payment_id, "pay_RETAKE_EXISTENTE");
    assert.equal(local.provider_checkout_url, null);

    const remote = remoteForLocal(local, {
      id: "pay_RETAKE_EXISTENTE",
      status: "pending",
      payment_url: "https://checkout.epay.co.mz/p/pay_RETAKE_EXISTENTE",
      paid_at: null,
    });
    const saved = await saveEpayRemotePayment(admin.asSupabase(), String(local.id), remote);
    assert.deepEqual(saved, { ok: true });

    const updated = await readPayment(db, String(local.id));
    assert.equal(updated.provider, "epay");
    assert.equal(updated.provider_payment_id, "pay_RETAKE_EXISTENTE");
    assert.equal(updated.provider_checkout_url, remote.payment_url);
    assert.equal(updated.provider_status, "pending");

    // Uma resposta para outro id remoto não pode substituir o pedido já ligado.
    const conflictingRemote = remoteForLocal(local, {
      id: "pay_RETAKE_OUTRO",
      status: "pending",
    });
    const conflict = await saveEpayRemotePayment(admin.asSupabase(), String(local.id), conflictingRemote);
    assert.deepEqual(conflict, { ok: false, error: "provider_payment_id_conflict" });
    assert.equal((await readPayment(db, String(local.id))).provider_payment_id, "pay_RETAKE_EXISTENTE");
  } finally {
    await db.close();
  }
});

test("contingência manual administrativa real: apenas platform admin cria e confirma; preço vem da BD e pedido fica auditável", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio contingência manual");
    const plan = await getPlan(db, "empresarial");

    // A RPC administrativa não aceita um administrador comum do negócio.
    admin.asUser(business.adminUserId);
    const forbidden = await admin.rpc("create_manual_subscription_payment", {
      p_business_id: business.businessId,
      p_plan_id: plan.id,
      p_billing_cycle: "yearly",
      p_payment_method: "mpesa",
      p_notes: "Comprovativo verificado",
    });
    assert.equal(forbidden.data, null);
    assert.deepEqual(forbidden.error, { message: "platform_admin_required" });

    // Administração da plataforma cria pedido manual pendente com evidência.
    admin.asPlatformAdmin();
    const created = await admin.rpc("create_manual_subscription_payment", {
      p_business_id: business.businessId,
      p_plan_id: plan.id,
      p_billing_cycle: "yearly",
      p_payment_method: "bank_transfer",
      p_transaction_id: "TRX-CONTINGENCIA-001",
      p_notes: "Transferência conferida no extracto bancário",
    });
    assert.equal(created.error, null);
    const payment = created.data as Record<string, unknown>;
    assert.equal(amount(payment.amount), 2500);
    assert.equal(payment.currency, "MZN");
    assert.equal(payment.provider, "manual");
    assert.equal(payment.payment_method, "bank_transfer");
    assert.equal(payment.transaction_id, "TRX-CONTINGENCIA-001");
    assert.equal(payment.status, "pending");
    assert.equal(payment.notes, "Transferência conferida no extracto bancário");

    // A mesma página de administração já usa confirm_subscription_payment;
    // a RPC autoriza platform admin e activa uma única vez.
    const confirmed = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: payment.id,
      p_confirm: true,
      p_notes: "Contingência verificada pela equipa",
    });
    assert.equal(confirmed.error, null);
    const stored = await readPayment(db, String(payment.id));
    assert.equal(stored.status, "confirmed");
    assert.equal(stored.provider, "manual");
    assert.equal(amount(stored.amount), 2500);
    const subscription = await readSubscription(db, business.businessId);
    assert.equal(subscription.status, "active");
    assert.equal(subscription.plan_id, plan.id);
    assert.equal(subscription.billing_cycle, "yearly");

    const audit = await queryRows<{ action: string; details: Record<string, unknown> }>(
      db,
      "select action, details from public.subscription_audit_logs where business_id = $1 order by created_at",
      [business.businessId]
    );
    assert.ok(audit.some((entry) => entry.action === "payment_created" && entry.details.provider === "manual"));
    assert.ok(audit.some((entry) => entry.action === "payment_confirmed" && entry.details.provider === "manual"));

    // Sem documento (nota ou referência) não é possível criar na UI/action;
    // a RPC continua a permitir uso operacional via integração controlada,
    // mas o preço e as permissões mantêm-se no servidor.
    const secondBusiness = await createBusiness(db, "Negócio sem pendência");
    const badPlan = await getPlan(db, "basico");
    const invalidCycle = await admin.rpc("create_manual_subscription_payment", {
      p_business_id: secondBusiness.businessId,
      p_plan_id: badPlan.id,
      p_billing_cycle: "weekly",
      p_payment_method: "cash",
    });
    assert.equal(invalidCycle.data, null);
    assert.deepEqual(invalidCycle.error, { message: "Pedido de pagamento inválido" });
  } finally {
    await db.close();
  }
});
