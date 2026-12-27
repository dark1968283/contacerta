import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  EPAY_DEFAULT_API_URL,
  EpayApiError,
  EpayNetworkError,
  EpayProtocolError,
  amountToCents,
  buildEpayCheckoutUrls,
  buildEpayCreatePayload,
  buildPlanPaymentDescription,
  centsToAmount,
  createEpayPayment,
  describeEpayFailure,
  expectedLivemodeForKey,
  extractEpayNotification,
  getEpayPayment,
  isPublicHttpsUrl,
  isSafeEpayCheckoutUrl,
  isValidEpayPaymentId,
  listEpayPaymentsByReference,
  parseEpayPayment,
  pickEpayPaymentForLocal,
  readEpayConfig,
  resolveEpayReferenceSearch,
  searchEpayPaymentsByReference,
  validateEpayPaymentForLocal,
  verifyEpayCallbackSignature,
  verifyEpayStoreSignature,
  verifyEpayWebhookSignature,
  type CreateEpayPaymentInput,
  type EpayPayment,
  type EpayRuntimeConfig,
} from "../../src/lib/epay-core";
import {
  getPaymentProviderConfigs,
  getPrimaryCheckoutProvider,
} from "../../src/lib/payments/providers";

const CONFIG: EpayRuntimeConfig = {
  apiUrl: "https://epay.test/api/v1",
  secretKey: "sk_test_segredo_de_teste",
  webhookSecret: "whsec_segredo_webhook_teste",
  expectedLivemode: false,
  timeoutMs: 2_000,
};

function remoteRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "pay_01TEST",
    status: "pending",
    amount: "159.00",
    fee: null,
    net_amount: null,
    currency: "MZN",
    description: "ContaCerta Profissional · Mensalidade",
    external_reference: "CC-20261227-ABC123",
    payment_type: null,
    payment_url: "https://checkout.epay.co.mz/p/pay_01TEST",
    created_at: "2026-12-27T10:00:00+02:00",
    paid_at: null,
    origin: "api",
    livemode: false,
    product_url: null,
    merchant_name: null,
    metadata: { payment_id: "local-payment-1" },
    failure_code: null,
    failure_cause: null,
    failure_message: null,
    ...overrides,
  };
}

function remotePayment(overrides: Partial<EpayPayment> = {}): EpayPayment {
  return parseEpayPayment(remoteRaw(overrides as Record<string, unknown>));
}

function input(overrides: Partial<CreateEpayPaymentInput> = {}): CreateEpayPaymentInput {
  return {
    amount: 159,
    reference: "CC-20261227-ABC123",
    description: "ContaCerta Profissional · Mensalidade",
    returnUrl: "https://contacerta.mz/dashboard/pagamentos?epay=local-1",
    cancelUrl: "https://contacerta.mz/dashboard/pagamentos?epay=local-1&cancelado=1",
    callbackUrl: "https://contacerta.mz/api/webhooks/epay",
    idempotencyKey: "6f1c1a9e-6a1e-4d5e-9d0e-111111111111",
    metadata: { payment_id: "local-1", plan_slug: "profissional", billing_cycle: "monthly" },
    ...overrides,
  };
}

test("configuração ePay: chaves, ambiente, URL e timeout", () => {
  assert.equal(readEpayConfig({}), null);
  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "pk_test_123" }), null);
  assert.equal(expectedLivemodeForKey("sk_test_abc"), false);
  assert.equal(expectedLivemodeForKey("sk_live_abc"), true);
  assert.equal(expectedLivemodeForKey("outra"), null);

  const testConfig = readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc" });
  assert.ok(testConfig);
  assert.equal(testConfig.apiUrl, EPAY_DEFAULT_API_URL);
  assert.equal(testConfig.expectedLivemode, false);
  assert.equal(testConfig.timeoutMs, 10_000);
  assert.equal(testConfig.webhookSecret, null);

  const liveConfig = readEpayConfig({
    EPAY_SECRET_KEY: "sk_live_abc",
    EPAY_API_URL: "https://api.exemplo.mz/v1///",
    EPAY_WEBHOOK_SECRET: "whsec_abc",
    EPAY_HTTP_TIMEOUT_MS: "50",
  });
  assert.ok(liveConfig);
  assert.equal(liveConfig.apiUrl, "https://api.exemplo.mz/v1");
  assert.equal(liveConfig.expectedLivemode, true);
  assert.equal(liveConfig.webhookSecret, "whsec_abc");
  assert.equal(liveConfig.timeoutMs, 1_000);

  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc", EPAY_HTTP_TIMEOUT_MS: "999999" })?.timeoutMs, 60_000);
  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc", EPAY_HTTP_TIMEOUT_MS: "abc" })?.timeoutMs, 10_000);
  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc", EPAY_API_URL: "http://epay.exemplo.mz/v1" }), null);
  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc", EPAY_API_URL: "javascript:alert(1)" }), null);
  assert.equal(readEpayConfig({ EPAY_SECRET_KEY: "sk_test_abc", EPAY_API_URL: "http://localhost:4010/api/v1" })?.apiUrl, "http://localhost:4010/api/v1");
});

test("fornecedores: ePay é o principal; manual é só admin; RIHA fica reservado", () => {
  assert.equal(getPrimaryCheckoutProvider({}), null);

  const providers = getPaymentProviderConfigs({ EPAY_SECRET_KEY: "sk_test_abc" });
  assert.deepEqual(
    providers.map((p) => [p.id, p.priority, p.implemented, p.configured, p.adminOnly]),
    [
      ["epay", 1, true, true, false],
      ["riha", 2, false, false, false],
      ["manual", 3, true, true, true],
    ]
  );
  assert.equal(getPrimaryCheckoutProvider({ EPAY_SECRET_KEY: "sk_test_abc" }), "epay");
  // Só com chave inválida (não sk_) não há gateway principal.
  assert.equal(getPrimaryCheckoutProvider({ EPAY_SECRET_KEY: "invalida" }), null);
});

test("valores em MZN: cêntimos exactos sem erros de vírgula flutuante", () => {
  assert.equal(amountToCents("159.00"), 15_900);
  assert.equal(amountToCents("159"), 15_900);
  assert.equal(amountToCents("159.5"), 15_950);
  assert.equal(amountToCents("99.10"), 9_910);
  assert.equal(amountToCents(159), 15_900);
  assert.equal(amountToCents(19.99), 1_999);
  assert.equal(amountToCents("0.01"), 1);
  assert.equal(amountToCents(0), 0);
  assert.equal(amountToCents("159.999"), null);
  assert.equal(amountToCents("-1"), null);
  assert.equal(amountToCents("1,50"), null);
  assert.equal(amountToCents(""), null);
  assert.equal(amountToCents(Number.NaN), null);
  assert.equal(amountToCents(null), null);
  assert.equal(centsToAmount(15_900), 159);
  assert.equal(centsToAmount(1_590), 15.9);
});

test("payload ePay: seis preços pagos, descrição real do plano, sem produtos/logo inventados", () => {
  const prices: Array<{ name: string; cycle: "monthly" | "yearly"; amount: number; period: string }> = [
    { name: "Básico", cycle: "monthly", amount: 99, period: "Mensalidade" },
    { name: "Básico", cycle: "yearly", amount: 990, period: "Anuidade" },
    { name: "Profissional", cycle: "monthly", amount: 159, period: "Mensalidade" },
    { name: "Profissional", cycle: "yearly", amount: 1590, period: "Anuidade" },
    { name: "Empresarial", cycle: "monthly", amount: 250, period: "Mensalidade" },
    { name: "Empresarial", cycle: "yearly", amount: 2500, period: "Anuidade" },
  ];

  for (const price of prices) {
    const description = buildPlanPaymentDescription(price.name, price.cycle);
    assert.equal(description, `ContaCerta ${price.name} · ${price.period}`);
    const payload = buildEpayCreatePayload(
      input({ amount: price.amount, description, reference: `CC-TESTE-${price.amount}` })
    );
    assert.equal(payload.amount, price.amount);
    assert.equal(typeof payload.amount, "number");
    assert.equal(payload.currency, "MZN");
    assert.equal(payload.description, description);
    assert.equal(payload.external_reference, `CC-TESTE-${price.amount}`);
    assert.equal(payload.return_url, "https://contacerta.mz/dashboard/pagamentos?epay=local-1");
    assert.equal(payload.cancel_url, "https://contacerta.mz/dashboard/pagamentos?epay=local-1&cancelado=1");
    assert.equal(payload.callback_url, "https://contacerta.mz/api/webhooks/epay");
    assert.deepEqual(payload.metadata, {
      payment_id: "local-1",
      plan_slug: "profissional",
      billing_cycle: "monthly",
    });

    // A API documentada não tem campo de logótipo da loja; não inventamos
    // produtos, imagens nem product_reference no painel da ePay.
    const keys = Object.keys(payload);
    for (const forbidden of ["image_url", "product_url", "product_reference", "logo", "logo_url"]) {
      assert.equal(keys.includes(forbidden), false, `campo inesperado: ${forbidden}`);
    }
    assert.equal(JSON.stringify(payload).includes("img"), false);
  }

  // Valores com casas decimais mantêm o cêntimo.
  const withCents = buildEpayCreatePayload(input({ amount: "99.90" }));
  assert.equal(withCents.amount, 99.9);

  assert.throws(() => buildEpayCreatePayload(input({ amount: 0.5 })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ amount: 0 })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ description: "   " })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ description: "x".repeat(256) })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ reference: "" })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ reference: "x".repeat(256) })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ returnUrl: "ftp://contacerta.mz" })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ callbackUrl: "http://contacerta.mz/api/webhooks/epay" })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ callbackUrl: "https://localhost/api/webhooks/epay" })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ idempotencyKey: "tem espaco" })), EpayProtocolError);
  assert.throws(() => buildEpayCreatePayload(input({ idempotencyKey: "x".repeat(256) })), EpayProtocolError);
});

test("URLs de retorno e callback: só callback público HTTPS; localhost não recebe callback", () => {
  const localId = "6f1c1a9e-6a1e-4d5e-9d0e-111111111111";
  const publicUrls = buildEpayCheckoutUrls("https://contacerta.mz/", localId);
  assert.equal(publicUrls.returnUrl, `https://contacerta.mz/dashboard/pagamentos?epay=${localId}`);
  assert.equal(publicUrls.cancelUrl, `https://contacerta.mz/dashboard/pagamentos?epay=${localId}&cancelado=1`);
  assert.equal(publicUrls.callbackUrl, "https://contacerta.mz/api/webhooks/epay");

  const preview = buildEpayCheckoutUrls("https://contacerta-git-epay.vercel.app", localId);
  assert.equal(preview.callbackUrl, "https://contacerta-git-epay.vercel.app/api/webhooks/epay");

  const local = buildEpayCheckoutUrls("http://localhost:3000", localId);
  assert.equal(local.callbackUrl, null);
  assert.equal(local.returnUrl, `http://localhost:3000/dashboard/pagamentos?epay=${localId}`);

  assert.equal(buildEpayCheckoutUrls("https://192.168.1.10", localId).callbackUrl, null);
  assert.throws(() => buildEpayCheckoutUrls("nao-e-url", localId), EpayProtocolError);

  assert.equal(isPublicHttpsUrl("https://checkout.epay.co.mz/p/abc"), true);
  assert.equal(isPublicHttpsUrl("http://checkout.epay.co.mz/p/abc"), false);
  assert.equal(isPublicHttpsUrl("https://127.0.0.1/p/abc"), false);
  assert.equal(isValidEpayPaymentId("01j9x7a2c3d4e5f6g7h8j9k0"), true);
  assert.equal(isValidEpayPaymentId("../../etc/passwd"), false);
});

test("assinatura do aviso por pagamento: HMAC-SHA256(corpo bruto, sk_…)", () => {
  const raw = JSON.stringify({ id: "pay_01TEST", status: "paid" });
  const good = createHmac("sha256", CONFIG.secretKey).update(raw, "utf8").digest("hex");
  assert.equal(verifyEpayCallbackSignature(raw, good, CONFIG.secretKey), true);
  assert.equal(verifyEpayCallbackSignature(raw, good.toUpperCase(), CONFIG.secretKey), true);
  assert.equal(verifyEpayCallbackSignature(raw, `${good}0`, CONFIG.secretKey), false);
  assert.equal(verifyEpayCallbackSignature(`${raw} `, good, CONFIG.secretKey), false);
  assert.equal(verifyEpayCallbackSignature(raw, good, "sk_test_outra"), false);
  assert.equal(verifyEpayCallbackSignature(raw, null, CONFIG.secretKey), false);
  assert.equal(verifyEpayCallbackSignature(raw, "nao-hex", CONFIG.secretKey), false);
  assert.equal(verifyEpayCallbackSignature(raw, "", CONFIG.secretKey), false);
});

test("assinatura do webhook da loja: t=…,v1=… com tolerância de 300 s", () => {
  const raw = JSON.stringify({ id: "evt_1", event: "payment.paid", data: { id: "pay_01TEST" } });
  const t = 1_800_000_000;
  const sign = (timestamp: number, secret: string) =>
    createHmac("sha256", secret).update(`${timestamp}.${raw}`, "utf8").digest("hex");
  const good = sign(t, CONFIG.webhookSecret!);

  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t + 10 }), true);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${"0".repeat(64)},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t }), true);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t + 300 }), true);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t + 301 }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t - 301 }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t - 300 }), true);
  assert.equal(verifyEpayStoreSignature(`${raw}!`, `t=${t},v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, "whsec_outro", { nowSeconds: t }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t},v1=${good}`, null, { nowSeconds: t }), false);
  assert.equal(verifyEpayStoreSignature(raw, `v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=abc,v1=${good}`, CONFIG.webhookSecret, { nowSeconds: t }), false);
  assert.equal(verifyEpayStoreSignature(raw, `t=${t}`, CONFIG.webhookSecret, { nowSeconds: t }), false);
});

test("verifyEpayWebhookSignature escolhe o modo e não aceita assinatura inválida", () => {
  const raw = JSON.stringify({ id: "pay_01TEST" });
  const t = 1_800_000_000;
  const store = officeHmac(CONFIG.webhookSecret!, `${t}.${raw}`);
  const callback = officeHmac(CONFIG.secretKey, raw);

  assert.equal(
    verifyEpayWebhookSignature(raw, { storeSignature: `t=${t},v1=${store}` }, CONFIG, { nowSeconds: t }),
    "store"
  );
  assert.equal(
    verifyEpayWebhookSignature(raw, { callbackSignature: callback }, CONFIG),
    "callback"
  );
  assert.equal(
    verifyEpayWebhookSignature(
      raw,
      { storeSignature: `t=${t},v1=${"0".repeat(64)}`, callbackSignature: callback },
      CONFIG,
      { nowSeconds: t }
    ),
    null
  );
  assert.equal(verifyEpayWebhookSignature(raw, {}, CONFIG), null);
});

function officeHmac(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data, "utf8").digest("hex");
}

test("parse e validação do pagamento remoto contra o pedido local", () => {
  const payment = remotePayment({ status: "paid", paid_at: "2026-12-27T10:00:05+02:00", fee: "15.90", net_amount: "143.10" });
  assert.equal(payment.amount, "159.00");
  assert.equal(payment.currency, "MZN");
  assert.equal(payment.livemode, false);
  assert.equal(payment.status, "paid");

  const local = { id: "local-payment-1", amount: 159, currency: "MZN", reference: "CC-20261227-ABC123" };
  assert.deepEqual(validateEpayPaymentForLocal(payment, local, false), { ok: true });

  // O valor local pode vir como texto da BD.
  assert.deepEqual(validateEpayPaymentForLocal(payment, { ...local, amount: "159.00" }, false), { ok: true });

  // Divergências bloqueiam a confirmação com motivo estável.
  const cases: Array<[Partial<EpayPayment> | Record<string, unknown>, Parameters<typeof validateEpayPaymentForLocal>[1], boolean, string]> = [
    [{ amount: "249.00" }, local, false, "amount_mismatch"],
    [{ amount: "158.99" }, local, false, "amount_mismatch"],
    [{ currency: "USD" }, local, false, "currency_mismatch"],
    [{ external_reference: "CC-OUTRA" }, local, false, "reference_mismatch"],
    [{ livemode: true }, local, false, "livemode_mismatch"],
    [{ metadata: { payment_id: "outro" } }, local, false, "metadata_mismatch"],
    [{}, { ...local, currency: "USD" }, false, "currency_mismatch"],
  ];
  for (const [remoteOverrides, localOverride, expectedLivemode, reason] of cases) {
    const remote = remotePayment(remoteOverrides as Partial<EpayPayment>);
    const result = validateEpayPaymentForLocal(remote, localOverride, expectedLivemode);
    assert.deepEqual(result, { ok: false, reason });
  }

  // Sem metadata.payment_id não invalida (a referência externa já foi conferida).
  const withoutMetadata = remotePayment({ metadata: {} });
  assert.deepEqual(validateEpayPaymentForLocal(withoutMetadata, local, false), { ok: true });

  // Payloads inválidos são rejeitados na leitura.
  assert.throws(() => parseEpayPayment(null), EpayProtocolError);
  assert.throws(() => parseEpayPayment([]), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ id: "" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ status: "" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ amount: "abc" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ amount: "159.999" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ currency: "" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ external_reference: "" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ payment_url: "http://checkout.epay.co.mz/p/x" })), EpayProtocolError);
  assert.throws(() => parseEpayPayment(remoteRaw({ livemode: "false" })), EpayProtocolError);
});

test("pickEpayPaymentForLocal prefere pago, depois pendente, e ignora divergentes", () => {
  const local = { id: "local-payment-1", amount: 159, currency: "MZN", reference: "CC-20261227-ABC123" };
  const failed = remotePayment({ id: "pay_failed", status: "failed" });
  const pending = remotePayment({ id: "pay_pending", status: "pending" });
  const paid = remotePayment({ id: "pay_paid", status: "paid" });
  const wrongAmount = remotePayment({ id: "pay_wrong", status: "paid", amount: "249.00" });
  assert.equal(pickEpayPaymentForLocal([failed, wrongAmount, pending, paid], local, false)?.id, "pay_paid");
  assert.equal(pickEpayPaymentForLocal([failed, pending], local, false)?.id, "pay_pending");
  assert.equal(pickEpayPaymentForLocal([wrongAmount], local, false), null);
  assert.equal(pickEpayPaymentForLocal([], local, false), null);
});

test("retoma após a janela de 24 h: só uma busca completa e vazia prova ausência; resultados ambíguos nunca autorizam POST", () => {
  const local = {
    id: "local-payment-1",
    amount: 159,
    currency: "MZN",
    reference: "CC-20261227-ABC123",
  };
  const payment = remotePayment({ status: "pending" });

  // Isto é a única resolução que permite retomar com POST/mesma chave,
  // inclusive depois das 24 h de cache de idempotência.
  assert.deepEqual(
    resolveEpayReferenceSearch(
      { payments: [], hasMore: false, invalidItems: 0 },
      local.reference,
      local,
      false
    ),
    { kind: "absent" }
  );

  for (const incomplete of [
    { payments: [], hasMore: true, invalidItems: 0 },
    { payments: [], hasMore: null, invalidItems: 0 },
    { payments: [], hasMore: false, invalidItems: 1 },
  ]) {
    assert.deepEqual(
      resolveEpayReferenceSearch(incomplete, local.reference, local, false),
      { kind: "ambiguous", reason: "reference_search_incomplete" }
    );
  }

  assert.deepEqual(
    resolveEpayReferenceSearch(
      { payments: [payment, payment], hasMore: false, invalidItems: 0 },
      local.reference,
      local,
      false
    ),
    { kind: "ambiguous", reason: "reference_search_ambiguous" }
  );
  assert.deepEqual(
    resolveEpayReferenceSearch(
      { payments: [remotePayment({ external_reference: "CC-OTHER" })], hasMore: false, invalidItems: 0 },
      local.reference,
      local,
      false
    ),
    { kind: "ambiguous", reason: "reference_search_ambiguous" }
  );
  assert.deepEqual(
    resolveEpayReferenceSearch(
      { payments: [remotePayment({ amount: "249.00" })], hasMore: false, invalidItems: 0 },
      local.reference,
      local,
      false
    ),
    { kind: "invalid", reason: "amount_mismatch" }
  );
  assert.deepEqual(
    resolveEpayReferenceSearch(
      { payments: [payment], hasMore: false, invalidItems: 0 },
      local.reference,
      local,
      false
    ),
    { kind: "found", payment }
  );
});

test("link do checkout só abre HTTPS no domínio oficial da ePay", () => {
  assert.equal(isSafeEpayCheckoutUrl("https://checkout.epay.co.mz/p/pay_01TEST"), true);
  assert.equal(isSafeEpayCheckoutUrl("https://checkout.epay.co.mz:443/p/pay_01TEST"), true);
  assert.equal(isSafeEpayCheckoutUrl("http://checkout.epay.co.mz/p/pay_01TEST"), false);
  assert.equal(isSafeEpayCheckoutUrl("https://checkout.evil.example/p/pay_01TEST"), false);
  assert.equal(isSafeEpayCheckoutUrl("https://checkout.epay.co.mz.evil.example/p/pay_01TEST"), false);
  assert.equal(isSafeEpayCheckoutUrl("https://user@checkout.epay.co.mz/p/pay_01TEST"), false);
  assert.equal(isSafeEpayCheckoutUrl("https://checkout.epay.co.mz:8443/p/pay_01TEST"), false);
});

test("searchEpayPaymentsByReference preserva has_more e conta itens inválidos para decisão fail-closed", async () => {
  const bodies: unknown[] = [
    { object: "list", data: [], has_more: false },
    { object: "list", data: [remoteRaw()], has_more: true },
    { object: "list", data: [{ id: "malformed" }], has_more: false },
    { object: "list", data: [] },
  ];
  const fetchMock = (async () =>
    new Response(JSON.stringify(bodies.shift()), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;

  assert.deepEqual(
    await searchEpayPaymentsByReference(CONFIG, "CC-REF", { fetchImpl: fetchMock }),
    { payments: [], hasMore: false, invalidItems: 0 }
  );
  assert.deepEqual(
    await searchEpayPaymentsByReference(CONFIG, "CC-REF", { fetchImpl: fetchMock }),
    { payments: [remotePayment()], hasMore: true, invalidItems: 0 }
  );
  assert.deepEqual(
    await searchEpayPaymentsByReference(CONFIG, "CC-REF", { fetchImpl: fetchMock }),
    { payments: [], hasMore: false, invalidItems: 1 }
  );
  assert.deepEqual(
    await searchEpayPaymentsByReference(CONFIG, "CC-REF", { fetchImpl: fetchMock }),
    { payments: [], hasMore: null, invalidItems: 0 }
  );
});

test("descrição de falha usa failure_code e failure_message", () => {
  assert.equal(
    describeEpayFailure(remotePayment({ status: "failed", failure_code: "insufficient_funds", failure_message: "Saldo insuficiente no M-Pesa." })),
    "insufficient_funds: Saldo insuficiente no M-Pesa."
  );
  assert.equal(describeEpayFailure(remotePayment({ status: "failed", failure_code: "customer_cancelled", failure_message: null })), "customer_cancelled");
  assert.equal(describeEpayFailure(remotePayment({ status: "cancelled", failure_code: null, failure_message: null })), "estado remoto cancelled");
});

test("createEpayPayment envia cabeçalhos/JSON oficiais e respeita Idempotent-Replayed", async () => {
  let captured: { url: string; init: RequestInit | undefined } | null = null;
  const fetchMock = (async (url: RequestInfo | URL, init?: RequestInit) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify(remoteRaw()), {
      status: 201,
      headers: { "Content-Type": "application/json", "Idempotent-Replayed": "true" },
    });
  }) as typeof fetch;

  const result = await createEpayPayment(CONFIG, input(), { fetchImpl: fetchMock });
  assert.equal(result.payment.id, "pay_01TEST");
  assert.equal(result.replayed, true);

  assert.ok(captured);
  const { url, init } = captured as { url: string; init: RequestInit };
  assert.equal(url, "https://epay.test/api/v1/payments");
  assert.equal(init.method, "POST");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${CONFIG.secretKey}`);
  assert.equal(headers["Idempotency-Key"], "6f1c1a9e-6a1e-4d5e-9d0e-111111111111");
  assert.equal(headers["Content-Type"], "application/json");
  const body = JSON.parse(String(init.body)) as Record<string, unknown>;
  assert.equal(body.amount, 159);
  assert.equal(body.currency, "MZN");
  assert.equal(body.description, "ContaCerta Profissional · Mensalidade");
  assert.equal(body.external_reference, "CC-20261227-ABC123");
  assert.equal(body.callback_url, "https://contacerta.mz/api/webhooks/epay");
});

test("erros da API ePay: 409 em curso é repetível, chave reutilizada e 422 não", async () => {
  const errorFetch = (status: number, body: unknown): typeof fetch =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

  await assert.rejects(
    () => createEpayPayment(CONFIG, input(), { fetchImpl: errorFetch(409, { error: "idempotency_key_in_progress", message: "em curso" }) }),
    (error: unknown) =>
      error instanceof EpayApiError && error.status === 409 && error.code === "idempotency_key_in_progress" && error.retryable
  );
  await assert.rejects(
    () => createEpayPayment(CONFIG, input(), { fetchImpl: errorFetch(409, { error: "idempotency_key_reused", message: "reutilizada" }) }),
    (error: unknown) =>
      error instanceof EpayApiError && error.status === 409 && error.code === "idempotency_key_reused" && !error.retryable
  );
  await assert.rejects(
    () => createEpayPayment(CONFIG, input(), { fetchImpl: errorFetch(422, { message: "Dados inválidos", errors: { amount: ["obrigatório"] } }) }),
    (error: unknown) => error instanceof EpayApiError && error.status === 422 && !error.retryable
  );
  await assert.rejects(
    () => createEpayPayment(CONFIG, input(), { fetchImpl: errorFetch(503, { message: "suspenso" }) }),
    (error: unknown) => error instanceof EpayApiError && error.status === 503 && error.retryable
  );
  await assert.rejects(
    () => createEpayPayment(CONFIG, input(), { fetchImpl: errorFetch(200, "não é json") }),
    EpayProtocolError
  );
});

test("timeout de rede vira EpayNetworkError temporário (nunca rejeita pagamento)", async () => {
  const hangingFetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("abortado");
        error.name = "AbortError";
        reject(error);
      });
    })) as typeof fetch;

  await assert.rejects(
    () => createEpayPayment({ ...CONFIG, timeoutMs: 20 }, input(), { fetchImpl: hangingFetch }),
    (error: unknown) => error instanceof EpayNetworkError && error.timedOut && error.retryable
  );

  const networkFail = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(
    () => getEpayPayment(CONFIG, "pay_01TEST", { fetchImpl: networkFail }),
    (error: unknown) => error instanceof EpayNetworkError && !error.timedOut && error.retryable
  );
});

test("getEpayPayment e listEpayPaymentsByReference usam os caminhos e query oficiais", async () => {
  const urls: string[] = [];
  const fetchMock = (async (url: RequestInfo | URL) => {
    const text = String(url);
    urls.push(text);
    if (text.includes("?")) {
      return new Response(
        JSON.stringify({
          object: "list",
          data: [remoteRaw({ id: "pay_2", status: "paid" }), remoteRaw({ id: "" })],
          has_more: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify(remoteRaw({ status: "paid" })), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const payment = await getEpayPayment(CONFIG, "pay_01TEST", { fetchImpl: fetchMock });
  assert.equal(payment.status, "paid");

  const list = await listEpayPaymentsByReference(CONFIG, "CC 2026/ABC&x=1", { fetchImpl: fetchMock, limit: 5 });
  assert.equal(list.length, 1);
  assert.equal(list[0]?.id, "pay_2");
  assert.equal(urls[0], "https://epay.test/api/v1/payments/pay_01TEST");
  assert.equal(urls[1], "https://epay.test/api/v1/payments?external_reference=CC+2026%2FABC%26x%3D1&limit=5");

  await assert.rejects(() => getEpayPayment(CONFIG, "../outro", { fetchImpl: fetchMock }), EpayProtocolError);
});

test("extractEpayNotification: só extrai o id a consultar; eventos desconhecidos são ignorados", () => {
  const callback = extractEpayNotification({ id: "pay_01TEST", status: "paid" }, "callback");
  assert.deepEqual(callback, { kind: "payment", paymentId: "pay_01TEST", event: "payment.paid", deliveryId: null });
  assert.equal(extractEpayNotification({ status: "paid" }, "callback"), null);

  const store = extractEpayNotification(
    { id: "evt_1", event: "payment.paid", data: { id: "pay_01TEST" } },
    "store",
    { event: "payment.paid", delivery: "evt_1" }
  );
  assert.deepEqual(store, { kind: "payment", paymentId: "pay_01TEST", event: "payment.paid", deliveryId: "evt_1" });

  const fromBody = extractEpayNotification(
    { id: "evt_2", event: "payment.failed", data: { id: "pay_01TEST" } },
    "store"
  );
  assert.deepEqual(fromBody, { kind: "payment", paymentId: "pay_01TEST", event: "payment.failed", deliveryId: null });

  assert.deepEqual(extractEpayNotification({ event: "refund.approved", data: { id: "x" } }, "store"), {
    kind: "ignored",
    event: "refund.approved",
  });
  assert.equal(extractEpayNotification({ event: "payment.paid", data: {} }, "store"), null);
  assert.equal(extractEpayNotification({ event: "payment.paid", data: { id: "../../x" } }, "store"), null);
  assert.equal(extractEpayNotification("texto", "store"), null);
});
