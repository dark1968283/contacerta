import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { settleEpayPayment } from "../../src/lib/epay";
import {
  EXPECTED_PRICES,
  FIXED,
  MIGRATION_0026_SQL,
  PRE_MIGRATION_PLANS,
  TEST_CONFIG,
  FakeAdmin,
  claimEpay,
  createBaseDb,
  createBusiness,
  createPaymentViaRpc,
  getPlan,
  queryRows,
  readAuditLogs,
  readPayment,
  readSubscription,
  remoteForLocal,
  setupDb,
  setupPreMigrationDb,
  type BusinessFixture,
} from "./helpers";

function num(value: unknown): number {
  return Number(value);
}

async function applyMigration(db: PGlite): Promise<void> {
  await db.exec(MIGRATION_0026_SQL);
}

async function planCount(db: PGlite): Promise<number> {
  const rows = await queryRows<{ n: number }>(db, "select count(*)::int as n from public.plans");
  return Number(rows[0]?.n ?? -1);
}

async function insertPendingSubscription(
  db: PGlite,
  businessId: string,
  planId: string,
  cycle: "monthly" | "yearly" = "monthly"
): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `insert into public.subscriptions (business_id, plan_id, billing_cycle, status, auto_renew)
     values ($1, $2, $3, 'pending', false) returning id`,
    [businessId, planId, cycle]
  );
  return String(rows[0]?.id);
}

async function insertPaymentRow(
  db: PGlite,
  input: {
    businessId: string;
    subscriptionId: string;
    planId: string;
    amount: number;
    cycle?: "monthly" | "yearly";
    status?: string;
    reference?: string;
    provider?: string | null;
    providerPaymentId?: string | null;
    providerCheckoutUrl?: string | null;
    providerStatus?: string | null;
    paymentMethod?: string;
    notes?: string | null;
    createdAtSql?: string;
  }
): Promise<string> {
  const id = randomUUID();
  const columns = [
    "id",
    "business_id",
    "subscription_id",
    "plan_id",
    "amount",
    "currency",
    "billing_cycle",
    "payment_method",
    "status",
    "reference",
    "provider",
    "provider_payment_id",
    "provider_checkout_url",
  ];
  const params: unknown[] = [
    id,
    input.businessId,
    input.subscriptionId,
    input.planId,
    input.amount,
    input.cycle ?? "monthly",
    input.paymentMethod ?? "other",
    input.status ?? "pending",
    input.reference ?? `CC-LEGADO-${randomUUID().slice(0, 8).toUpperCase()}`,
    input.provider ?? null,
    input.providerPaymentId ?? null,
    input.providerCheckoutUrl ?? null,
  ];
  // currency é sempre MZN; amount leva cast numérico explícito.
  const placeholders = ["$1", "$2", "$3", "$4", "$5::numeric", "'MZN'", "$6", "$7", "$8", "$9", "$10", "$11", "$12"];

  // provider_status só existe depois da 0026; permite inserir linhas legadas
  // antes de a migração ser aplicada.
  if (input.providerStatus !== undefined) {
    columns.push("provider_status");
    params.push(input.providerStatus);
    placeholders.push(`$${params.length}`);
  }
  columns.push("notes");
  params.push(input.notes ?? null);
  placeholders.push(`$${params.length}`);

  const createdAt = input.createdAtSql ?? "now()";
  await db.query(
    `insert into public.subscription_payments (${columns.join(", ")}, created_at)
     values (${placeholders.join(", ")}, ${createdAt})`,
    params as never[]
  );
  return id;
}

/** Pagamento legado (antes da 0026) inserido tal como existia em produção. */
async function insertLegacyProfissional249(
  db: PGlite,
  business: BusinessFixture,
  cycle: "monthly" | "yearly"
): Promise<{ paymentId: string; subscriptionId: string; reference: string; remoteId: string; amount: number }> {
  const plan = await getPlan(db, "profissional");
  const amount = num(cycle === "monthly" ? plan.monthly_price : plan.yearly_price);
  assert.equal(amount, cycle === "monthly" ? 249 : 2490, "preço antigo do Profissional antes da 0026");
  const subscriptionId = await insertPendingSubscription(db, business.businessId, String(plan.id), cycle);
  const reference = `CC-20261226-${randomUUID().slice(0, 6).toUpperCase()}`;
  const remoteId = `pay_OLD_${cycle.toUpperCase()}_249`;
  const paymentId = await insertPaymentRow(db, {
    businessId: business.businessId,
    subscriptionId,
    planId: String(plan.id),
    amount,
    cycle,
    status: "pending",
    reference,
    provider: "epay",
    providerPaymentId: remoteId,
    providerCheckoutUrl: `https://checkout.epay.co.mz/p/${remoteId}`,
    paymentMethod: "mpesa",
    notes: "Pagamento automático EPay",
  });
  return { paymentId, subscriptionId, reference, remoteId, amount };
}

test("0026 actualiza os preços dos 4 planos e preserva benefícios, limites, descrição, tolerância e planos existentes", async () => {
  const db = await setupDb();
  try {
    for (const seed of PRE_MIGRATION_PLANS) {
      const plan = await getPlan(db, seed.slug);
      const expected = EXPECTED_PRICES[seed.slug];
      assert.ok(expected, `preço esperado definido para ${seed.slug}`);
      assert.equal(num(plan.monthly_price), expected.monthly, `${seed.slug} mensal`);
      assert.equal(num(plan.yearly_price), expected.yearly, `${seed.slug} anual`);
    }

    for (const seed of PRE_MIGRATION_PLANS) {
      const plan = await getPlan(db, seed.slug);
      // Nada disto pode ser reescrito pela migração.
      assert.deepEqual(plan.features, seed.features, `features preservadas: ${seed.slug}`);
      assert.deepEqual(plan.limits, seed.limits, `limits preservados: ${seed.slug}`);
      assert.equal(plan.description, seed.description, `descrição preservada: ${seed.slug}`);
      assert.equal(plan.name, seed.name, `nome preservado: ${seed.slug}`);
      assert.equal(plan.grace_period_days, seed.grace_period_days, `tolerância preservada: ${seed.slug}`);
    }

    for (const [slug, order] of [
      ["gratis", 1],
      ["basico", 2],
      ["profissional", 3],
      ["empresarial", 4],
    ] as const) {
      const plan = await getPlan(db, slug);
      assert.equal(plan.currency, "MZN");
      assert.equal(plan.active, true);
      assert.equal(plan.display_order, order);
    }

    // Plano de teste interno não é tocado.
    const trial = await getPlan(db, "trial-18-dias");
    assert.equal(trial.active, false);
    assert.equal(trial.display_order, 99);
    assert.equal(num(trial.monthly_price), 0);
    assert.deepEqual(trial.features, ["MARCADOR-PROPRIO-TRIAL"]);
    assert.equal(await planCount(db), 5);

    // Anual = 10 mensalidades (2 meses grátis) nos três planos pagos.
    for (const slug of ["basico", "profissional", "empresarial"] as const) {
      const plan = await getPlan(db, slug);
      assert.equal(num(plan.yearly_price), num(plan.monthly_price) * 10, `${slug}: anual = 10 × mensal`);
    }
  } finally {
    await db.close();
  }
});

test("0026 é idempotente: segunda execução não falha, não repõe benefícios editados e não mexe em pagamentos", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio Idempotência");
    const legacyPlan = await getPlan(db, "profissional");
    const legacySub = await insertPendingSubscription(db, business.businessId, String(legacyPlan.id), "monthly");
    const legacyRemoteId = "pay_OLD_IDEMPOTENTE";
    const legacyPaymentId = await insertPaymentRow(db, {
      businessId: business.businessId,
      subscriptionId: legacySub,
      planId: String(legacyPlan.id),
      amount: 249,
      cycle: "monthly",
      status: "pending",
      reference: "CC-LEGADO-IDEMPOTENTE",
      provider: "epay",
      providerPaymentId: legacyRemoteId,
      providerCheckoutUrl: "https://checkout.epay.co.mz/p/pay_OLD_IDEMPOTENTE",
      paymentMethod: "mpesa",
      notes: "Pagamento antigo 249 MT",
    });

    // A equipa edita os benefícios do Profissional depois da 0026.
    await db.query(
      "update public.plans set features = $1::jsonb, description = $2 where slug = 'profissional'",
      [JSON.stringify(["BENEFÍCIO EDITADO PELA EQUIPA"]), "Descrição editada depois da migração"]
    );

    const before = await planCount(db);
    await applyMigration(db);
    await applyMigration(db);

    assert.equal(await planCount(db), before);
    const prof = await getPlan(db, "profissional");
    assert.equal(num(prof.monthly_price), 159);
    assert.equal(num(prof.yearly_price), 1590);
    assert.deepEqual(prof.features, ["BENEFÍCIO EDITADO PELA EQUIPA"]);
    assert.equal(prof.description, "Descrição editada depois da migração");

    // O pagamento antigo (249 MT) e o seu fornecedor ficam exactamente iguais.
    const payment = await readPayment(db, legacyPaymentId);
    assert.equal(num(payment.amount), 249);
    assert.equal(payment.provider, "epay");
    assert.equal(payment.provider_payment_id, legacyRemoteId);
    assert.equal(payment.status, "pending");
    assert.equal(payment.reconciliation_required, false);

    // Os restantes planos mantêm os benefícios originais intactos.
    const basico = await getPlan(db, "basico");
    assert.deepEqual(basico.features, PRE_MIGRATION_PLANS[1].features);
    assert.equal(admin.rpcCalls.length, 0);
  } finally {
    await db.close();
  }
});

test("0026 numa base sem planos comerciais cria os 4 planos e acrescenta as colunas em falta (sem 0023)", async () => {
  const db = await createBaseDb();
  try {
    // Base sem colunas da 0023 e com apenas um plano de teste pré-existente.
    await db.query(
      `insert into public.plans (name, slug, description, monthly_price, yearly_price, currency, active, display_order, limits, features, grace_period_days)
       values ('Teste interno', 'trial-18-dias', 'intocável', 0, 0, 'MZN', false, 99, '{"users":1}'::jsonb, '["MANTER"]'::jsonb, 0)`
    );
    await applyMigration(db);

    assert.equal(await planCount(db), 5);
    const trial = await getPlan(db, "trial-18-dias");
    assert.equal(trial.description, "intocável");
    assert.deepEqual(trial.features, ["MANTER"]);

    for (const [slug, order] of [
      ["gratis", 1],
      ["basico", 2],
      ["profissional", 3],
      ["empresarial", 4],
    ] as const) {
      const plan = await getPlan(db, slug);
      const expected = EXPECTED_PRICES[slug]!;
      assert.equal(num(plan.monthly_price), expected.monthly);
      assert.equal(num(plan.yearly_price), expected.yearly);
      assert.equal(plan.currency, "MZN");
      assert.equal(plan.active, true);
      assert.equal(plan.display_order, order);
      assert.ok(Array.isArray(plan.features) && (plan.features as unknown[]).length >= 3, `${slug} tem benefícios`);
      assert.ok(plan.limits && typeof plan.limits === "object", `${slug} tem limites`);
      assert.ok(typeof plan.description === "string" && plan.description.length > 0);
    }

    const columns = await queryRows<{ column_name: string }>(
      db,
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'subscription_payments'"
    );
    const names = new Set(columns.map((c) => c.column_name));
    for (const column of [
      "provider",
      "provider_payment_id",
      "provider_checkout_url",
      "provider_status",
      "provider_livemode",
      "provider_paid_at",
      "reconciliation_required",
      "reconciliation_reason",
      "reconciliation_flagged_at",
    ]) {
      assert.ok(names.has(column), `coluna ${column} criada pela 0026`);
    }

    const indexes = await queryRows<{ indexname: string }>(
      db,
      "select indexname from pg_indexes where schemaname = 'public' and tablename = 'subscription_payments'"
    );
    assert.ok(
      indexes.some((i) => i.indexname === "subscription_payments_provider_payment_id_key"),
      "índice único parcial (provider, provider_payment_id) criado"
    );
  } finally {
    await db.close();
  }
});

test("0026 não altera pagamentos, fornecedores nem histórico existentes; pendente antigo continua a bloquear novo pedido", async () => {
  const db = await setupPreMigrationDb();
  try {
    const oldPrices = await getPlan(db, "profissional");
    assert.equal(num(oldPrices.monthly_price), 249);
    const oldEmp = await getPlan(db, "empresarial");
    assert.equal(num(oldEmp.monthly_price), 499);

    // Negócio 1: pagamento pendente antigo (PaySuite) de 249 MT.
    const b1 = await createBusiness(db, "Negócio Legado Pendente");
    const profPlan = await getPlan(db, "profissional");
    const oldSub = await insertPendingSubscription(db, b1.businessId, String(profPlan.id), "monthly");
    const oldPaymentId = await insertPaymentRow(db, {
      businessId: b1.businessId,
      subscriptionId: oldSub,
      planId: String(profPlan.id),
      amount: 249,
      cycle: "monthly",
      status: "pending",
      reference: "CC-LEGADO-249-MANUAL",
      provider: "paysuite",
      providerPaymentId: "ps_legado_001",
      providerCheckoutUrl: "https://pay.paysuite.example/checkout/ps_legado_001",
      paymentMethod: "mpesa",
    });

    // Negócio 2: pagamento já confirmado no histórico (249 MT, manual).
    const b2 = await createBusiness(db, "Negócio Legado Confirmado");
    const oldSub2 = await insertPendingSubscription(db, b2.businessId, String(profPlan.id), "yearly");
    const historicalPaymentId = await insertPaymentRow(db, {
      businessId: b2.businessId,
      subscriptionId: oldSub2,
      planId: String(profPlan.id),
      amount: 2490,
      cycle: "yearly",
      status: "confirmed",
      reference: "CC-LEGADO-2490-HIST",
      provider: "paysuite",
      providerPaymentId: "ps_legado_002",
      paymentMethod: "bank_transfer",
      notes: "Histórico confirmado antes da migração",
    });
    await db.query(
      `update public.subscriptions
          set status = 'active', start_date = now() - interval '20 days',
              current_period_start = now() - interval '20 days',
              current_period_end = now() + interval '345 days'
        where id = $1`,
      [oldSub2]
    );
    const subBefore = await readSubscription(db, b2.businessId);
    const originalPaymentColumns = `id, business_id, subscription_id, plan_id, amount, currency, billing_cycle,
      payment_method, status, reference, transaction_id, notes, paid_at, confirmed_at, confirmed_by,
      created_at, updated_at, provider, provider_payment_id, provider_checkout_url`;
    const paymentsBefore = await queryRows(
      db,
      `select ${originalPaymentColumns} from public.subscription_payments order by created_at`
    );
    const auditsBefore = await queryRows(db, "select * from public.subscription_audit_logs order by created_at");

    await applyMigration(db);

    // Preços mudam para novos pedidos.
    assert.equal(num((await getPlan(db, "profissional")).monthly_price), 159);
    assert.equal(num((await getPlan(db, "empresarial")).monthly_price), 250);

    // Pagamentos e histórico intocados (valor, plano, fornecedor, id remoto, notas).
    const oldPayment = await readPayment(db, oldPaymentId);
    assert.equal(num(oldPayment.amount), 249);
    assert.equal(oldPayment.provider, "paysuite");
    assert.equal(oldPayment.provider_payment_id, "ps_legado_001");
    assert.equal(oldPayment.provider_checkout_url, "https://pay.paysuite.example/checkout/ps_legado_001");
    assert.equal(oldPayment.status, "pending");
    assert.equal(oldPayment.plan_id, profPlan.id);

    const historical = await readPayment(db, historicalPaymentId);
    assert.equal(num(historical.amount), 2490);
    assert.equal(historical.status, "confirmed");
    assert.equal(historical.provider, "paysuite");
    assert.equal(historical.provider_payment_id, "ps_legado_002");
    assert.deepEqual(await readSubscription(db, b2.businessId), subBefore);
    assert.deepEqual(
      await queryRows(
        db,
        `select ${originalPaymentColumns} from public.subscription_payments order by created_at`
      ),
      paymentsBefore
    );
    // As colunas novas entram com valores neutros para o histórico antigo.
    for (const legacyRow of [oldPayment, historical]) {
      assert.equal(legacyRow.provider_status, null);
      assert.equal(legacyRow.provider_livemode, null);
      assert.equal(legacyRow.provider_paid_at, null);
      assert.equal(legacyRow.reconciliation_required, false);
      assert.equal(legacyRow.reconciliation_reason, null);
      assert.equal(legacyRow.reconciliation_flagged_at, null);
    }
    assert.deepEqual(
      await queryRows(db, "select * from public.subscription_audit_logs order by created_at"),
      auditsBefore
    );

    // O pendente antigo continua a bloquear novos pedidos: não é cancelado sozinho.
    const admin = new FakeAdmin(db);
    admin.asUser(b1.adminUserId);
    const blocked = await admin.rpc("create_subscription_payment", {
      p_plan_id: profPlan.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.equal(blocked.data, null);
    assert.match(blocked.error?.message ?? "", /payment_already_pending/);
    const stillOld = await readPayment(db, oldPaymentId);
    assert.equal(stillOld.status, "pending");
    assert.equal(stillOld.provider, "paysuite");

    // Quando o antigo é encerrado (como hoje, por decisão manual), o novo pedido
    // já é criado ao preço novo e o histórico mantém 249/2490.
    admin.asPlatformAdmin();
    const rejected = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: oldPaymentId,
      p_confirm: false,
      p_notes: "Encerrado manualmente para dar lugar ao novo pedido",
    });
    assert.equal(rejected.error, null);
    const rejectedRow = await readPayment(db, oldPaymentId);
    assert.equal(rejectedRow.status, "rejected");
    assert.equal(num(rejectedRow.amount), 249);
    assert.equal(rejectedRow.provider, "paysuite");
    assert.equal(rejectedRow.provider_payment_id, "ps_legado_001");

    const newPayment = await createPaymentViaRpc(db, admin, b1, "profissional", "monthly");
    assert.equal(num(newPayment.amount), 159);
    assert.equal(newPayment.status, "pending");
    assert.equal(newPayment.provider, null);
    assert.equal(num((await readPayment(db, historicalPaymentId)).amount), 2490);
  } finally {
    await db.close();
  }
});

test("Profissional 249 MT iniciado antes da 0026 e Profissional 159 MT depois: cada um confirma pelo valor gravado localmente", async () => {
  const db = await setupPreMigrationDb();
  try {
    const business = await createBusiness(db, "Negócio Profissional 249→159");
    const legacy = await insertLegacyProfissional249(db, business, "monthly");
    assert.equal(legacy.amount, 249);

    await applyMigration(db);

    // O valor gravado no pedido antigo continua 249 MT; o plano já está a 159 MT.
    const oldLocal = await readPayment(db, legacy.paymentId);
    assert.equal(num(oldLocal.amount), 249);
    assert.equal(num((await getPlan(db, "profissional")).monthly_price), 159);

    // 1) Antes de o antigo ser pago, não é possível criar outro pedido.
    const admin = new FakeAdmin(db);
    admin.asUser(business.adminUserId);
    const profPlan = await getPlan(db, "profissional");
    const blocked = await admin.rpc("create_subscription_payment", {
      p_plan_id: profPlan.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.match(blocked.error?.message ?? "", /payment_already_pending/);

    // A liquidação usa sempre o cliente de serviço (service_role).
    admin.asServiceRole();

    // 2) Se a ePay reportar 159 MT (preço novo) para o pedido antigo de 249 MT,
    //    a liquidação recusa e marca para reconciliação.
    const wrongOldRemote = remoteForLocal(oldLocal, { id: legacy.remoteId, status: "paid", amount: "159.00" });
    const wrongOld = await settleEpayPayment(wrongOldRemote, {
      config: TEST_CONFIG,
      admin: admin.asSupabase(),
    });
    assert.deepEqual(wrongOld, {
      result: "invalid",
      paymentId: legacy.paymentId,
      reason: "invalid_payment:amount_mismatch",
    });
    assert.equal((await readPayment(db, legacy.paymentId)).status, "pending");
    assert.equal((await readPayment(db, legacy.paymentId)).reconciliation_required, true);

    // 3) A ePay reporta 249 MT para o pedido antigo: confirma pelo valor guardado.
    const oldRemote = remoteForLocal(oldLocal, { id: legacy.remoteId, status: "paid", amount: "249.00" });
    const oldSettled = await settleEpayPayment(oldRemote, {
      config: TEST_CONFIG,
      admin: admin.asSupabase(),
    });
    assert.deepEqual(oldSettled, { result: "confirmed", paymentId: legacy.paymentId });
    const oldConfirmed = await readPayment(db, legacy.paymentId);
    assert.equal(oldConfirmed.status, "confirmed");
    assert.equal(num(oldConfirmed.amount), 249);
    assert.equal(oldConfirmed.provider, "epay");
    assert.equal(oldConfirmed.reconciliation_required, false);
    const subAfterOld = await readSubscription(db, business.businessId);
    assert.equal(subAfterOld.status, "active");
    const oldPeriodEnd = subAfterOld.current_period_end as Date;
    const expectedOldEnd = await queryRows<{ expected: Date }>(
      db,
      "select ($1::timestamptz + interval '1 month') as expected",
      [(subAfterOld.current_period_start as Date).toISOString()]
    );
    assert.equal(oldPeriodEnd.getTime(), (expectedOldEnd[0]!.expected as Date).getTime());

    // 4) Agora sim, novo pedido depois da migração: 159 MT gravados pela RPC.
    admin.asServiceRole();
    const newPayment = await createPaymentViaRpc(db, admin, business, "profissional", "monthly");
    assert.equal(num(newPayment.amount), 159);
    assert.notEqual(newPayment.id, legacy.paymentId);
    await claimEpay(db, String(newPayment.id), "pay_NEW_159");
    const newLocal = await readPayment(db, String(newPayment.id));
    assert.equal(num(newLocal.amount), 159);

    // O pedido novo de 159 MT recusa um aviso remoto de 249 MT (valor antigo).
    const wrongNewRemote = remoteForLocal(newLocal, {
      id: "pay_NEW_159",
      status: "paid",
      amount: "249.00",
    });
    const wrongNew = await settleEpayPayment(wrongNewRemote, {
      config: TEST_CONFIG,
      admin: admin.asSupabase(),
    });
    assert.deepEqual(wrongNew, {
      result: "invalid",
      paymentId: String(newPayment.id),
      reason: "invalid_payment:amount_mismatch",
    });
    assert.equal((await readPayment(db, String(newPayment.id))).status, "pending");

    // Aviso de 159 MT: confirma e renova a partir do fim do período do antigo.
    const newRemote = remoteForLocal(newLocal, { id: "pay_NEW_159", status: "paid", amount: "159.00" });
    const newSettled = await settleEpayPayment(newRemote, {
      config: TEST_CONFIG,
      admin: admin.asSupabase(),
    });
    assert.deepEqual(newSettled, { result: "confirmed", paymentId: String(newPayment.id) });

    const finalSub = await readSubscription(db, business.businessId);
    assert.equal(finalSub.status, "active");
    assert.equal((finalSub.current_period_start as Date).getTime(), oldPeriodEnd.getTime());
    const expectedNewEnd = await queryRows<{ expected: Date }>(
      db,
      "select ($1::timestamptz + interval '1 month') as expected",
      [oldPeriodEnd.toISOString()]
    );
    assert.equal((finalSub.current_period_end as Date).getTime(), (expectedNewEnd[0]!.expected as Date).getTime());

    // Cada pagamento ficou com o seu próprio valor; nada foi reescrito.
    assert.equal(num((await readPayment(db, legacy.paymentId)).amount), 249);
    assert.equal(num((await readPayment(db, String(newPayment.id))).amount), 159);
    const confirmedRows = await queryRows<{ id: string; amount: string }>(
      db,
      "select id, amount from public.subscription_payments where business_id = $1 and status = 'confirmed' order by created_at",
      [business.businessId]
    );
    assert.deepEqual(
      confirmedRows.map((r) => [r.id, num(r.amount)]),
      [
        [legacy.paymentId, 249],
        [String(newPayment.id), 159],
      ]
    );
    const audits = await readAuditLogs(db, business.businessId);
    const confirmedAudits = audits.filter((a) => a.action === "payment_confirmed");
    assert.equal(confirmedAudits.length, 2);
    assert.ok(confirmedAudits.every((a) => (a.details as { provider?: string }).provider === "epay"));
  } finally {
    await db.close();
  }
});

test("create_subscription_payment: só admin, sem Grátis/teste, bloqueia pendente, permite Básico e grava os 6 preços MZN", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio Preços");
    const gratis = await getPlan(db, "gratis");
    const trial = await getPlan(db, "trial-18-dias");
    const basico = await getPlan(db, "basico");

    // Empregado não pode iniciar pagamentos.
    admin.asUser(business.employeeUserId);
    const byEmployee = await admin.rpc("create_subscription_payment", {
      p_plan_id: basico.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.deepEqual(byEmployee, { data: null, error: { message: "admin_required" } });

    // Sem sessão / sem negócio.
    admin.asServiceRole();
    const noBusiness = await admin.rpc("create_subscription_payment", {
      p_plan_id: basico.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.equal(noBusiness.data, null);
    assert.match(noBusiness.error?.message ?? "", /Negócio não encontrado/);

    admin.asUser(business.adminUserId);

    // Grátis nunca gera cobrança.
    const freeResult = await admin.rpc("create_subscription_payment", {
      p_plan_id: gratis.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.deepEqual(freeResult, { data: null, error: { message: "plan_not_available_for_purchase" } });

    // Plano de teste inactivo também não.
    const trialResult = await admin.rpc("create_subscription_payment", {
      p_plan_id: trial.id,
      p_billing_cycle: "monthly",
      p_payment_method: "other",
    });
    assert.deepEqual(trialResult, { data: null, error: { message: "Plano indisponível" } });

    // Combinações inválidas.
    const badCycle = await admin.rpc("create_subscription_payment", {
      p_plan_id: basico.id,
      p_billing_cycle: "weekly",
      p_payment_method: "other",
    });
    assert.deepEqual(badCycle, { data: null, error: { message: "Pedido de pagamento inválido" } });
    const badMethod = await admin.rpc("create_subscription_payment", {
      p_plan_id: basico.id,
      p_billing_cycle: "monthly",
      p_payment_method: "crypto",
    });
    assert.deepEqual(badMethod, { data: null, error: { message: "Pedido de pagamento inválido" } });

    const combos: Array<{ slug: string; cycle: "monthly" | "yearly"; amount: number }> = [
      { slug: "basico", cycle: "monthly", amount: 99 },
      { slug: "basico", cycle: "yearly", amount: 990 },
      { slug: "profissional", cycle: "monthly", amount: 159 },
      { slug: "profissional", cycle: "yearly", amount: 1590 },
      { slug: "empresarial", cycle: "monthly", amount: 250 },
      { slug: "empresarial", cycle: "yearly", amount: 2500 },
    ];

    for (const combo of combos) {
      // Novo negócio por combinação para garantir um pedido limpo.
      const b = await createBusiness(db, `Negócio ${combo.slug} ${combo.cycle}`);
      const plan = await getPlan(db, combo.slug);
      admin.asUser(b.adminUserId);
      const res = await admin.rpc("create_subscription_payment", {
        p_plan_id: plan.id,
        p_billing_cycle: combo.cycle,
        p_payment_method: "other",
        p_notes: "Pagamento automático EPay",
      });
      assert.equal(res.error, null, `${combo.slug}/${combo.cycle}`);
      const payment = res.data as Record<string, unknown>;
      assert.equal(num(payment.amount), combo.amount, `${combo.slug}/${combo.cycle}`);
      assert.equal(payment.currency, "MZN");
      assert.equal(payment.billing_cycle, combo.cycle);
      assert.equal(payment.payment_method, "other");
      assert.equal(payment.status, "pending");
      assert.equal(payment.plan_id, plan.id);
      assert.equal(payment.business_id, b.businessId);
      assert.equal(payment.provider, null);
      assert.equal(payment.provider_payment_id, null);
      assert.equal(payment.provider_checkout_url, null);
      assert.equal(payment.reconciliation_required, false);
      assert.match(String(payment.reference), /^CC-\d{8}-[0-9A-F]{6}$/);
      assert.ok(payment.subscription_id);

      // Enquanto este pedido está pendente, outro não pode ser criado.
      const otherPlan = await getPlan(db, combo.slug === "basico" ? "profissional" : "basico");
      const second = await admin.rpc("create_subscription_payment", {
        p_plan_id: otherPlan.id,
        p_billing_cycle: "monthly",
        p_payment_method: "other",
      });
      assert.deepEqual(second, { data: null, error: { message: "payment_already_pending" } });

      const sub = await readSubscription(db, b.businessId);
      assert.equal(sub.status, "pending");
      assert.equal(sub.plan_id, plan.id);
      assert.equal(sub.billing_cycle, combo.cycle);
      assert.equal(sub.auto_renew, false);
    }
  } finally {
    await db.close();
  }
});

test("create_subscription_payment reutiliza a assinatura pendente ao trocar de plano/ciclo depois de um pedido rejeitado", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio Troca de Plano");
    const first = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
    const subFirst = await readSubscription(db, business.businessId);

    admin.asServiceRole();
    const rejected = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: first.id,
      p_confirm: false,
      p_notes: "Cliente desistiu do Básico",
    });
    assert.equal(rejected.error, null);
    assert.equal((await readPayment(db, String(first.id))).status, "rejected");

    const second = await createPaymentViaRpc(db, admin, business, "profissional", "yearly");
    assert.equal(num(second.amount), 1590);
    assert.equal(second.subscription_id, subFirst.id, "mesma assinatura pendente reutilizada");
    const subCount = await queryRows<{ n: number }>(
      db,
      "select count(*)::int as n from public.subscriptions where business_id = $1",
      [business.businessId]
    );
    assert.equal(Number(subCount[0]?.n), 1);

    const sub = await readSubscription(db, business.businessId);
    assert.equal(sub.status, "pending");
    assert.equal(sub.billing_cycle, "yearly");
    assert.equal(sub.plan_id, second.plan_id);

    const audits = await readAuditLogs(db, business.businessId);
    assert.equal(audits.filter((a) => a.action === "subscription_created").length, 1);
    assert.equal(audits.filter((a) => a.action === "payment_created").length, 2);
    assert.equal(audits.filter((a) => a.action === "payment_rejected").length, 1);
  } finally {
    await db.close();
  }
});

test("confirm_subscription_payment: permissões, rejeição, confirmação, renovação acumulada e pedido ultrapassado", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const business = await createBusiness(db, "Negócio Confirmação");

    // 1) Criação e rejeição por platform admin (não por utilizador comum).
    const p1 = await createPaymentViaRpc(db, admin, business, "basico", "monthly");
    assert.equal(num(p1.amount), 99);
    await claimEpay(db, String(p1.id), "pay_AUTH_1");

    admin.asUser(business.adminUserId);
    const forbiddenAdmin = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p1.id,
      p_confirm: true,
    });
    assert.deepEqual(forbiddenAdmin, { data: null, error: { message: "Sem permissão de plataforma" } });

    admin.asUser(business.employeeUserId);
    const forbiddenEmployee = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p1.id,
      p_confirm: false,
    });
    assert.deepEqual(forbiddenEmployee, { data: null, error: { message: "Sem permissão de plataforma" } });
    assert.equal((await readPayment(db, String(p1.id))).status, "pending");

    admin.asPlatformAdmin();
    const rejected = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p1.id,
      p_confirm: false,
      p_notes: "Comprovativo inválido",
    });
    assert.equal(rejected.error, null);
    const p1Rejected = await readPayment(db, String(p1.id));
    assert.equal(p1Rejected.status, "rejected");
    assert.equal(p1Rejected.notes, "Comprovativo inválido");
    assert.equal(p1Rejected.provider, "epay");
    assert.equal(p1Rejected.provider_payment_id, "pay_AUTH_1");
    assert.equal(p1Rejected.confirmed_by, FIXED.platformAdmin);
    assert.equal((await readSubscription(db, business.businessId)).status, "pending");

    // Rejeitar outra vez não é possível (não está pendente).
    admin.asServiceRole();
    const rejectAgain = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p1.id,
      p_confirm: false,
    });
    assert.deepEqual(rejectAgain, { data: null, error: { message: "Pagamento não está pendente" } });

    // 2) Confirmação pelo servidor (service_role) de um plano anual.
    const p2 = await createPaymentViaRpc(db, admin, business, "profissional", "yearly");
    assert.equal(num(p2.amount), 1590);
    await claimEpay(db, String(p2.id), "pay_AUTH_2");
    const confirmed2 = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p2.id,
      p_confirm: true,
      p_notes: "Confirmado automaticamente pela EPay (pay_AUTH_2)",
    });
    assert.equal(confirmed2.error, null);
    const p2Row = await readPayment(db, String(p2.id));
    assert.equal(p2Row.status, "confirmed");
    assert.equal(p2Row.provider, "epay");
    assert.equal(p2Row.provider_payment_id, "pay_AUTH_2");
    assert.ok(p2Row.paid_at instanceof Date);
    assert.ok(p2Row.confirmed_at instanceof Date);

    const sub2 = await readSubscription(db, business.businessId);
    assert.equal(sub2.status, "active");
    assert.equal(sub2.plan_id, p2.plan_id);
    assert.equal(sub2.billing_cycle, "yearly");
    const periodStart2 = sub2.current_period_start as Date;
    const periodEnd2 = sub2.current_period_end as Date;
    assert.ok(periodStart2 instanceof Date && periodEnd2 instanceof Date);
    const expectedEnd2 = await queryRows<{ expected: Date }>(
      db,
      "select ($1::timestamptz + interval '1 year') as expected",
      [periodStart2.toISOString()]
    );
    assert.equal(periodEnd2.getTime(), (expectedEnd2[0]!.expected as Date).getTime());

    // Confirmar de novo o mesmo pagamento não renova.
    const confirmAgain = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p2.id,
      p_confirm: true,
    });
    assert.deepEqual(confirmAgain, { data: null, error: { message: "Pagamento não está pendente" } });
    assert.equal(
      (await readSubscription(db, business.businessId)).current_period_end instanceof Date
        ? ((await readSubscription(db, business.businessId)).current_period_end as Date).getTime()
        : NaN,
      periodEnd2.getTime()
    );

    // 3) Renovação com outro plano/ciclo começa no fim do período actual.
    const p3 = await createPaymentViaRpc(db, admin, business, "empresarial", "monthly");
    assert.equal(num(p3.amount), 250);
    await claimEpay(db, String(p3.id), "pay_AUTH_3");
    const confirmed3 = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: p3.id,
      p_confirm: true,
    });
    assert.equal(confirmed3.error, null);
    const sub3 = await readSubscription(db, business.businessId);
    assert.equal(sub3.status, "active");
    assert.equal(sub3.plan_id, p3.plan_id);
    assert.equal(sub3.billing_cycle, "monthly");
    assert.equal((sub3.current_period_start as Date).getTime(), periodEnd2.getTime());
    const expectedEnd3 = await queryRows<{ expected: Date }>(
      db,
      "select ($1::timestamptz + interval '1 month') as expected",
      [periodEnd2.toISOString()]
    );
    assert.equal((sub3.current_period_end as Date).getTime(), (expectedEnd3[0]!.expected as Date).getTime());

    // 4) Pedido antigo ultrapassado por um mais recente não pode confirmar.
    const b2 = await createBusiness(db, "Negócio Supersede");
    const older = await createPaymentViaRpc(db, admin, b2, "basico", "monthly");
    const newerId = randomUUID();
    await db.query(
      `insert into public.subscription_payments
        (id, business_id, subscription_id, plan_id, amount, currency, billing_cycle, payment_method, status, reference, created_at)
       values ($1, $2, $3, $4, 99, 'MZN', 'monthly', 'other', 'pending', $5, now() + interval '1 millisecond')`,
      [newerId, b2.businessId, older.subscription_id, older.plan_id, `CC-NOVO-${randomUUID().slice(0, 8).toUpperCase()}`]
    );
    admin.asServiceRole();
    const newerConfirm = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: newerId,
      p_confirm: true,
    });
    assert.equal(newerConfirm.error, null);
    const periodEndNewer = (await readSubscription(db, b2.businessId)).current_period_end as Date;

    const olderConfirm = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: older.id,
      p_confirm: true,
    });
    assert.deepEqual(olderConfirm, { data: null, error: { message: "payment_superseded" } });
    assert.equal((await readPayment(db, String(older.id))).status, "pending");
    assert.equal(
      ((await readSubscription(db, b2.businessId)).current_period_end as Date).getTime(),
      periodEndNewer.getTime()
    );

    // O pedido ultrapassado ainda pode ser encerrado manualmente.
    const olderReject = await admin.rpc("confirm_subscription_payment", {
      p_payment_id: older.id,
      p_confirm: false,
      p_notes: "Ultrapassado",
    });
    assert.equal(olderReject.error, null);
    assert.equal((await readPayment(db, String(older.id))).status, "rejected");

    // Auditoria: 2 confirmações no negócio 1 e 1 no negócio 2, com provider.
    const audits1 = (await readAuditLogs(db, business.businessId)).filter(
      (a) => a.action === "payment_confirmed"
    );
    assert.equal(audits1.length, 2);
    assert.ok(audits1.every((a) => (a.details as { provider?: string }).provider === "epay"));
    const audits2 = (await readAuditLogs(db, b2.businessId)).filter((a) => a.action === "payment_confirmed");
    assert.equal(audits2.length, 1);
  } finally {
    await db.close();
  }
});

test("índice único parcial: impede id remoto ePay duplicado mas permite ids nulos e fornecedores diferentes", async () => {
  const db = await setupDb();
  try {
    const admin = new FakeAdmin(db);
    const b1 = await createBusiness(db, "Negócio Índice 1");
    const b2 = await createBusiness(db, "Negócio Índice 2");
    const p1 = await createPaymentViaRpc(db, admin, b1, "basico", "monthly");
    const p2 = await createPaymentViaRpc(db, admin, b2, "basico", "monthly");

    await claimEpay(db, String(p1.id), "pay_DUPLICADO");
    // Nulls repetidos são permitidos (vários pedidos ePay ainda sem id remoto).
    await claimEpay(db, String(p2.id), null);
    const b3 = await createBusiness(db, "Negócio Índice 3");
    const p3 = await createPaymentViaRpc(db, admin, b3, "basico", "monthly");
    await claimEpay(db, String(p3.id), null);

    // Mesmo (epay, id remoto) noutro pagamento → violação de unicidade.
    await assert.rejects(
      () => db.query("update public.subscription_payments set provider_payment_id = 'pay_DUPLICADO' where id = $1", [p2.id]),
      (error: unknown) => (error as { code?: string }).code === "23505"
    );

    // O mesmo id remoto com outro fornecedor não colide (índice é por provider).
    await db.query(
      "update public.subscription_payments set provider = 'paysuite', provider_payment_id = 'pay_DUPLICADO' where id = $1",
      [p2.id]
    );
    const p2Row = await readPayment(db, String(p2.id));
    assert.equal(p2Row.provider, "paysuite");
    assert.equal(p2Row.provider_payment_id, "pay_DUPLICADO");
    const p1Row = await readPayment(db, String(p1.id));
    assert.equal(p1Row.provider, "epay");
    assert.equal(p1Row.provider_payment_id, "pay_DUPLICADO");
  } finally {
    await db.close();
  }
});
