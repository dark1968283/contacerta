import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Núcleo da integração ePay (sem dependências do Next/Supabase).
 * Documentação oficial: https://painel.epay.co.mz/docs/api
 *
 * Variáveis de ambiente:
 *   EPAY_API_URL          opcional (por omissão https://checkout.epay.co.mz/api/v1)
 *   EPAY_SECRET_KEY       obrigatória (sk_test_… ou sk_live_…)
 *   EPAY_WEBHOOK_SECRET   segredo whsec_… do webhook da loja (opcional para o
 *                         checkout; necessária para validar webhooks da loja)
 *   EPAY_HTTP_TIMEOUT_MS  opcional (por omissão 10000)
 */

export const EPAY_DEFAULT_API_URL = "https://checkout.epay.co.mz/api/v1";
export const EPAY_DEFAULT_TIMEOUT_MS = 10_000;
export const EPAY_WEBHOOK_TOLERANCE_SECONDS = 300;

export type EpayPaymentStatus = "pending" | "paid" | "failed" | "cancelled";

export type EpayPayment = {
  id: string;
  status: EpayPaymentStatus | string;
  amount: string;
  fee: string | null;
  net_amount: string | null;
  currency: string;
  description: string;
  external_reference: string;
  payment_type: string | null;
  payment_url: string;
  created_at: string | null;
  paid_at: string | null;
  origin: string | null;
  livemode: boolean;
  product_url: string | null;
  merchant_name: string | null;
  metadata: Record<string, unknown>;
  failure_code: string | null;
  failure_cause: string | null;
  failure_message: string | null;
};

export type EpayRuntimeConfig = {
  apiUrl: string;
  secretKey: string;
  webhookSecret: string | null;
  expectedLivemode: boolean;
  timeoutMs: number;
};

export type FetchLike = typeof fetch;

export type EpayApiErrorOptions = {
  code?: string | null;
  errors?: unknown;
  retryable?: boolean;
};

export class EpayApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly errors: unknown;
  readonly retryable: boolean;

  constructor(status: number, message: string, options: EpayApiErrorOptions = {}) {
    super(message);
    this.name = "EpayApiError";
    this.status = status;
    this.code = options.code ?? null;
    this.errors = options.errors ?? null;
    this.retryable = options.retryable ?? (status === 429 || status >= 500);
  }
}

export class EpayNetworkError extends Error {
  readonly retryable = true;
  readonly timedOut: boolean;

  constructor(message: string, options: { timedOut?: boolean; cause?: unknown } = {}) {
    super(message);
    this.name = "EpayNetworkError";
    this.timedOut = Boolean(options.timedOut);
    if (options.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export class EpayProtocolError extends Error {
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = "EpayProtocolError";
  }
}

function firstNonEmpty(...values: Array<string | undefined | null>): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/** Devolve true para sk_live_…, false para sk_test_…, null para prefixos desconhecidos. */
export function expectedLivemodeForKey(secretKey: string): boolean | null {
  const key = secretKey.trim();
  if (key.startsWith("sk_live_")) return true;
  if (key.startsWith("sk_test_")) return false;
  return null;
}

function isSafeApiUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function parseTimeout(value: string | undefined): number {
  if (!value) return EPAY_DEFAULT_TIMEOUT_MS;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return EPAY_DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(parsed, 1_000), 60_000);
}

export function readEpayConfig(env: Record<string, string | undefined> = process.env): EpayRuntimeConfig | null {
  const secretKey = (env.EPAY_SECRET_KEY ?? "").trim();
  if (!secretKey) return null;

  const expectedLivemode = expectedLivemodeForKey(secretKey);
  if (expectedLivemode === null) return null;

  const rawApiUrl = (env.EPAY_API_URL ?? "").trim() || EPAY_DEFAULT_API_URL;
  const apiUrl = rawApiUrl.replace(/\/+$/, "");
  if (!isSafeApiUrl(apiUrl)) return null;

  const webhookSecret = (env.EPAY_WEBHOOK_SECRET ?? "").trim() || null;

  return {
    apiUrl,
    secretKey,
    webhookSecret,
    expectedLivemode,
    timeoutMs: parseTimeout(env.EPAY_HTTP_TIMEOUT_MS),
  };
}

export function epayConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return readEpayConfig(env) !== null;
}

/** Converte "159.00", "159" ou 159 para cêntimos (inteiro), sem erros de vírgula flutuante. */
export function amountToCents(value: string | number | null | undefined): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return Math.round(value * 100);
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [integerPart = "0", fractionPart = ""] = trimmed.split(".");
  const cents = Number(integerPart) * 100 + Number((fractionPart + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

export function centsToAmount(cents: number): number {
  return cents / 100;
}

export function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const match = /^172\.(\d{1,3})\./.exec(host);
  if (match) {
    const second = Number(match[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function isPublicHttpsUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !isPrivateHostname(url.hostname);
  } catch {
    return false;
  }
}

/** Só permite abrir links do checkout alojado oficial da ePay. */
export function isSafeEpayCheckoutUrl(value: unknown): value is string {
  if (!isPublicHttpsUrl(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.hostname.toLowerCase() === "checkout.epay.co.mz" &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443")
    );
  } catch {
    return false;
  }
}

export function buildEpayCheckoutUrls(
  siteUrl: string,
  localPaymentId: string
): { returnUrl: string; cancelUrl: string; callbackUrl: string | null } {
  if (!isValidHttpUrl(siteUrl)) {
    throw new EpayProtocolError("site_url_invalid");
  }
  const base = siteUrl.replace(/\/+$/, "");
  const returnUrl = `${base}/dashboard/pagamentos?epay=${encodeURIComponent(localPaymentId)}`;
  const cancelUrl = `${returnUrl}&cancelado=1`;
  const callbackUrl = isPublicHttpsUrl(base) ? `${base}/api/webhooks/epay` : null;
  return { returnUrl, cancelUrl, callbackUrl };
}

export function buildPlanPaymentDescription(planName: string, cycle: "monthly" | "yearly"): string {
  const safeName = planName.trim() || "Plano";
  const period = cycle === "monthly" ? "Mensalidade" : "Anuidade";
  return `ContaCerta ${safeName} · ${period}`.slice(0, 255);
}

export type CreateEpayPaymentInput = {
  /** Valor em meticais (unidade principal), nunca em cêntimos. */
  amount: number | string;
  reference: string;
  description: string;
  returnUrl: string;
  cancelUrl: string;
  callbackUrl?: string | null;
  idempotencyKey: string;
  metadata?: Record<string, string | number>;
  customerName?: string | null;
  customerEmail?: string | null;
};

export type EpayCreatePaymentPayload = {
  amount: number;
  currency: "MZN";
  description: string;
  external_reference: string;
  return_url: string;
  cancel_url: string;
  callback_url?: string;
  metadata?: Record<string, string>;
  customer_name?: string;
  customer_email?: string;
};

export function buildEpayCreatePayload(input: CreateEpayPaymentInput): EpayCreatePaymentPayload {
  const amountCents = amountToCents(input.amount);
  if (amountCents === null || amountCents < 100) {
    throw new EpayProtocolError("invalid_amount");
  }

  const description = input.description.trim();
  if (!description || description.length > 255) {
    throw new EpayProtocolError("invalid_description");
  }

  const reference = input.reference.trim();
  if (!reference || reference.length > 255) {
    throw new EpayProtocolError("invalid_external_reference");
  }

  if (!isValidHttpUrl(input.returnUrl) || !isValidHttpUrl(input.cancelUrl)) {
    throw new EpayProtocolError("invalid_return_url");
  }

  if (input.callbackUrl && !isPublicHttpsUrl(input.callbackUrl)) {
    throw new EpayProtocolError("invalid_callback_url");
  }

  if (!/^\S{1,255}$/.test(input.idempotencyKey)) {
    throw new EpayProtocolError("invalid_idempotency_key");
  }

  const payload: EpayCreatePaymentPayload = {
    amount: centsToAmount(amountCents),
    currency: "MZN",
    description,
    external_reference: reference,
    return_url: input.returnUrl,
    cancel_url: input.cancelUrl,
  };

  if (input.callbackUrl) payload.callback_url = input.callbackUrl;

  if (input.metadata) {
    const metadata: Record<string, string> = {};
    const entries = Object.entries(input.metadata).slice(0, 20);
    for (const [key, value] of entries) {
      if (!key || key.length > 40) throw new EpayProtocolError("invalid_metadata_key");
      const text = String(value);
      if (text.length > 500) throw new EpayProtocolError("invalid_metadata_value");
      metadata[key] = text;
    }
    if (Object.keys(metadata).length > 0) payload.metadata = metadata;
  }

  const customerName = input.customerName?.trim();
  if (customerName) payload.customer_name = customerName.slice(0, 255);

  const customerEmail = input.customerEmail?.trim();
  if (customerEmail) payload.customer_email = customerEmail.slice(0, 255);

  return payload;
}

function normalizeRemoteAmount(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(2);
  if (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())) {
    const cents = amountToCents(value);
    return cents === null ? null : (cents / 100).toFixed(2);
  }
  return null;
}

export function parseEpayPayment(raw: unknown): EpayPayment {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new EpayProtocolError("invalid_payment_object");
  }
  const value = raw as Record<string, unknown>;

  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!id) throw new EpayProtocolError("missing_payment_id");

  const status = typeof value.status === "string" ? value.status.trim().toLowerCase() : "";
  if (!status) throw new EpayProtocolError("missing_payment_status");

  const amount = normalizeRemoteAmount(value.amount);
  if (amount === null) throw new EpayProtocolError("invalid_payment_amount");

  const currency = typeof value.currency === "string" ? value.currency.trim().toUpperCase() : "";
  if (!currency) throw new EpayProtocolError("missing_payment_currency");

  const externalReference =
    typeof value.external_reference === "string" ? value.external_reference.trim() : "";
  if (!externalReference) throw new EpayProtocolError("missing_external_reference");

  const paymentUrl = typeof value.payment_url === "string" ? value.payment_url.trim() : "";
  if (!isSafeEpayCheckoutUrl(paymentUrl)) throw new EpayProtocolError("invalid_payment_url");

  if (typeof value.livemode !== "boolean") {
    throw new EpayProtocolError("missing_livemode");
  }

  const optionalString = (key: string): string | null =>
    typeof value[key] === "string" ? (value[key] as string) : null;

  const metadata =
    value.metadata && typeof value.metadata === "object" && !Array.isArray(value.metadata)
      ? (value.metadata as Record<string, unknown>)
      : {};

  return {
    id,
    status,
    amount,
    fee: optionalString("fee"),
    net_amount: optionalString("net_amount"),
    currency,
    description: typeof value.description === "string" ? value.description : "",
    external_reference: externalReference,
    payment_type: optionalString("payment_type"),
    payment_url: paymentUrl,
    created_at: optionalString("created_at"),
    paid_at: optionalString("paid_at"),
    origin: optionalString("origin"),
    livemode: value.livemode,
    product_url: optionalString("product_url"),
    merchant_name: optionalString("merchant_name"),
    metadata,
    failure_code: optionalString("failure_code"),
    failure_cause: optionalString("failure_cause"),
    failure_message: optionalString("failure_message"),
  };
}

type RequestOptions = {
  fetchImpl?: FetchLike;
  idempotencyKey?: string;
};

async function requestJson(
  config: EpayRuntimeConfig,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; idempotencyKey?: string } = {},
  fetchImpl: FetchLike = fetch
): Promise<{ data: unknown; status: number; replayed: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.secretKey}`,
    Accept: "application/json",
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  let response: Response;
  let text: string;
  try {
    response = await fetchImpl(`${config.apiUrl}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: controller.signal,
    });
    text = await response.text();
  } catch (error) {
    const err = error as { name?: string; message?: string };
    const timedOut = controller.signal.aborted || err?.name === "AbortError";
    throw new EpayNetworkError(timedOut ? "epay_timeout" : "epay_network_error", {
      timedOut,
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }

  let parsed: unknown = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (response.ok) throw new EpayProtocolError("invalid_epay_json");
    }
  }

  if (!response.ok) {
    const body =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    const code = firstNonEmpty(
      typeof body.error === "string" ? body.error : null,
      typeof body.code === "string" ? body.code : null
    );
    const message =
      firstNonEmpty(typeof body.message === "string" ? body.message : null) ??
      `EPay respondeu ${response.status}`;
    const retryable =
      response.status === 429 ||
      response.status >= 500 ||
      (response.status === 409 && code === "idempotency_key_in_progress");
    throw new EpayApiError(response.status, message, {
      code,
      errors: body.errors,
      retryable,
    });
  }

  return {
    data: parsed,
    status: response.status,
    replayed: response.headers.get("idempotent-replayed")?.toLowerCase() === "true",
  };
}

export async function createEpayPayment(
  config: EpayRuntimeConfig,
  input: CreateEpayPaymentInput,
  options: RequestOptions = {}
): Promise<{ payment: EpayPayment; replayed: boolean }> {
  const payload = buildEpayCreatePayload(input);
  const { data, replayed } = await requestJson(
    config,
    "/payments",
    { method: "POST", body: payload, idempotencyKey: input.idempotencyKey },
    options.fetchImpl
  );
  return { payment: parseEpayPayment(data), replayed };
}

export function isValidEpayPaymentId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export async function getEpayPayment(
  config: EpayRuntimeConfig,
  paymentId: string,
  options: { fetchImpl?: FetchLike } = {}
): Promise<EpayPayment> {
  if (!isValidEpayPaymentId(paymentId)) throw new EpayProtocolError("invalid_payment_id");
  const { data } = await requestJson(
    config,
    `/payments/${encodeURIComponent(paymentId)}`,
    {},
    options.fetchImpl
  );
  return parseEpayPayment(data);
}

export type EpayPaymentReferenceSearch = {
  payments: EpayPayment[];
  hasMore: boolean | null;
  invalidItems: number;
};

/**
 * Busca por referência e preserva os sinais necessários para provar ausência.
 * Uma listagem truncada/malformada nunca deve autorizar um novo POST.
 */
export async function searchEpayPaymentsByReference(
  config: EpayRuntimeConfig,
  reference: string,
  options: { fetchImpl?: FetchLike; limit?: number } = {}
): Promise<EpayPaymentReferenceSearch> {
  if (!reference.trim()) throw new EpayProtocolError("invalid_external_reference");
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);
  const query = new URLSearchParams({ external_reference: reference, limit: String(limit) });
  const { data } = await requestJson(config, `/payments?${query.toString()}`, {}, options.fetchImpl);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new EpayProtocolError("invalid_payment_list");
  }
  const body = data as Record<string, unknown>;
  const list = body.data;
  if (!Array.isArray(list)) throw new EpayProtocolError("invalid_payment_list");
  const payments: EpayPayment[] = [];
  let invalidItems = 0;
  for (const item of list) {
    try {
      payments.push(parseEpayPayment(item));
    } catch {
      invalidItems += 1;
    }
  }
  return {
    payments,
    hasMore: typeof body.has_more === "boolean" ? body.has_more : null,
    invalidItems,
  };
}

export async function listEpayPaymentsByReference(
  config: EpayRuntimeConfig,
  reference: string,
  options: { fetchImpl?: FetchLike; limit?: number } = {}
): Promise<EpayPayment[]> {
  const result = await searchEpayPaymentsByReference(config, reference, options);
  return result.payments;
}

export type EpayValidationResult = { ok: true } | { ok: false; reason: string };

export type LocalPaymentForValidation = {
  id: string;
  amount: number | string;
  currency: string;
  reference: string;
};

/**
 * Confere que o pagamento remoto pertence mesmo a este pedido local:
 * id, ambiente (livemode), moeda MZN, valor exacto ao cêntimo, referência
 * externa e, quando presente, metadata.payment_id.
 */
export function validateEpayPaymentForLocal(
  remote: EpayPayment,
  local: LocalPaymentForValidation,
  expectedLivemode: boolean
): EpayValidationResult {
  if (!isValidEpayPaymentId(remote.id)) return { ok: false, reason: "invalid_remote_id" };

  if (remote.livemode !== expectedLivemode) {
    return { ok: false, reason: "livemode_mismatch" };
  }

  if (local.currency !== "MZN" || remote.currency !== "MZN") {
    return { ok: false, reason: "currency_mismatch" };
  }

  const remoteCents = amountToCents(remote.amount);
  const localCents = amountToCents(local.amount);
  if (remoteCents === null || localCents === null || remoteCents !== localCents) {
    return { ok: false, reason: "amount_mismatch" };
  }

  if (!remote.external_reference || remote.external_reference !== local.reference) {
    return { ok: false, reason: "reference_mismatch" };
  }

  const metadataPaymentId = remote.metadata?.payment_id;
  if (typeof metadataPaymentId === "string" && metadataPaymentId !== local.id) {
    return { ok: false, reason: "metadata_mismatch" };
  }

  return { ok: true };
}

export type EpayReferenceResolution =
  | { kind: "found"; payment: EpayPayment }
  | { kind: "absent" }
  | { kind: "ambiguous"; reason: string }
  | { kind: "invalid"; reason: string };

/**
 * Decide whether a reference lookup proves absence strongly enough to permit
 * a retry of POST /payments after the 24-hour idempotency cache may expire.
 */
export function resolveEpayReferenceSearch(
  search: EpayPaymentReferenceSearch,
  reference: string,
  local: LocalPaymentForValidation,
  expectedLivemode: boolean
): EpayReferenceResolution {
  if (search.hasMore !== false || search.invalidItems > 0) {
    return { kind: "ambiguous", reason: "reference_search_incomplete" };
  }
  if (search.payments.length === 0) return { kind: "absent" };

  const matches = search.payments.filter((payment) => payment.external_reference === reference);
  if (matches.length !== search.payments.length || matches.length > 1) {
    return { kind: "ambiguous", reason: "reference_search_ambiguous" };
  }
  const payment = matches[0];
  if (!payment) return { kind: "ambiguous", reason: "reference_search_ambiguous" };

  const validation = validateEpayPaymentForLocal(payment, local, expectedLivemode);
  if (!validation.ok) return { kind: "invalid", reason: validation.reason };
  return { kind: "found", payment };
}

/**
 * Usado na recuperação de um pagamento cujo pedido HTTP falhou depois de a
 * ePay já ter criado o pagamento. Escolhe o pagamento válido mais relevante.
 */
export function pickEpayPaymentForLocal(
  payments: EpayPayment[],
  local: LocalPaymentForValidation,
  expectedLivemode: boolean
): EpayPayment | null {
  const valid = payments.filter(
    (payment) => validateEpayPaymentForLocal(payment, local, expectedLivemode).ok
  );
  if (valid.length === 0) return null;

  const score = (status: string) => {
    if (status === "paid") return 4;
    if (status === "pending") return 3;
    if (status === "failed") return 2;
    if (status === "cancelled") return 1;
    return 0;
  };
  const createdAt = (payment: EpayPayment) => {
    const ms = payment.created_at ? Date.parse(payment.created_at) : Number.NaN;
    return Number.isFinite(ms) ? ms : 0;
  };

  return [...valid].sort((a, b) => {
    const byStatus = score(b.status) - score(a.status);
    if (byStatus !== 0) return byStatus;
    return createdAt(b) - createdAt(a);
  })[0] ?? null;
}

function constantTimeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex.toLowerCase(), "utf8");
  const received = Buffer.from(receivedHex.trim().toLowerCase(), "utf8");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Aviso por pagamento: X-EducavelPay-Signature = HMAC-SHA256(corpo bruto, sk_…). */
export function verifyEpayCallbackSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secretKey: string
): boolean {
  if (!signatureHeader || !secretKey) return false;
  const received = signatureHeader.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) return false;
  const expected = createHmac("sha256", secretKey).update(rawBody, "utf8").digest("hex");
  return constantTimeHexEqual(expected, received);
}

export type EpayStoreSignature = { timestamp: number; signatures: string[] };

export function parseEpayStoreSignature(header: string | null | undefined): EpayStoreSignature | null {
  if (!header) return null;
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const rawPart of header.split(",")) {
    const part = rawPart.trim();
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === "t" && /^\d+$/.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) timestamp = parsed;
    } else if (key === "v1" && /^[0-9a-fA-F]{64}$/.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/** Webhook da loja: X-Epay-Signature: t=<unix>,v1=<hex> = HMAC-SHA256("t.corpo", whsec_…). */
export function verifyEpayStoreSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string | null | undefined,
  options: { nowSeconds?: number; toleranceSeconds?: number } = {}
): boolean {
  if (!webhookSecret) return false;
  const parsed = parseEpayStoreSignature(signatureHeader);
  if (!parsed) return false;

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = options.toleranceSeconds ?? EPAY_WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(now - parsed.timestamp) > tolerance) return false;

  const expected = createHmac("sha256", webhookSecret)
    .update(`${parsed.timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return parsed.signatures.some((signature) => constantTimeHexEqual(expected, signature));
}

export type EpaySignatureMode = "callback" | "store";

export function verifyEpayWebhookSignature(
  rawBody: string,
  headers: {
    storeSignature?: string | null;
    callbackSignature?: string | null;
  },
  config: EpayRuntimeConfig,
  options: { nowSeconds?: number; toleranceSeconds?: number } = {}
): EpaySignatureMode | null {
  const storeSignature = headers.storeSignature?.trim();
  const callbackSignature = headers.callbackSignature?.trim();

  if (storeSignature) {
    return verifyEpayStoreSignature(rawBody, storeSignature, config.webhookSecret, options)
      ? "store"
      : null;
  }
  if (callbackSignature) {
    return verifyEpayCallbackSignature(rawBody, callbackSignature, config.secretKey)
      ? "callback"
      : null;
  }
  return null;
}

export type EpayNotification =
  | {
      kind: "payment";
      paymentId: string;
      event: string;
      deliveryId: string | null;
    }
  | { kind: "ignored"; event: string | null };

/**
 * Extrai apenas o id do pagamento a consultar. O corpo do aviso nunca é
 * usado para decidir valor, estado ou ativação — isso vem sempre do GET.
 */
export function extractEpayNotification(
  payload: unknown,
  mode: EpaySignatureMode,
  headers: { event?: string | null; delivery?: string | null } = {}
): EpayNotification | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = payload as Record<string, unknown>;

  if (mode === "callback") {
    const paymentId = typeof body.id === "string" ? body.id.trim() : "";
    if (!isValidEpayPaymentId(paymentId)) return null;
    const status = typeof body.status === "string" ? body.status.trim().toLowerCase() : "callback";
    return {
      kind: "payment",
      paymentId,
      event: `payment.${status}`,
      deliveryId: null,
    };
  }

  const event = firstNonEmpty(
    typeof headers.event === "string" ? headers.event : null,
    typeof body.event === "string" ? body.event : null
  );
  const deliveryId =
    firstNonEmpty(typeof headers.delivery === "string" ? headers.delivery : null, null) ?? null;

  if (event !== "payment.paid" && event !== "payment.failed") {
    return { kind: "ignored", event };
  }

  const data =
    body.data && typeof body.data === "object" && !Array.isArray(body.data)
      ? (body.data as Record<string, unknown>)
      : null;
  const paymentId = data && typeof data.id === "string" ? data.id.trim() : "";
  if (!isValidEpayPaymentId(paymentId)) return null;

  return { kind: "payment", paymentId, event, deliveryId };
}

export function describeEpayFailure(payment: EpayPayment): string {
  const code = payment.failure_code?.trim();
  const message = payment.failure_message?.trim();
  if (code && message) return `${code}: ${message}`.slice(0, 240);
  if (code) return code;
  if (message) return message.slice(0, 240);
  return `estado remoto ${payment.status}`;
}
