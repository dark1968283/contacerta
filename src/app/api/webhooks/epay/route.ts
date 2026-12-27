import { NextResponse, type NextRequest } from "next/server";
import { readEpayConfig } from "@/lib/epay";
import { processEpayWebhook } from "@/lib/epay-webhook";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 256 * 1024;

/**
 * Webhook único da ePay. Aceita os dois modos oficiais:
 *
 * 1. Aviso por pagamento (callback_url): cabeçalho X-EducavelPay-Signature =
 *    HMAC-SHA256(corpo bruto, sk_…); corpo é o objecto do pagamento.
 * 2. Webhook da loja (configurado no painel): cabeçalho
 *    X-Epay-Signature: t=<unix>,v1=<hex> = HMAC-SHA256("t.corpo", whsec_…),
 *    com tolerância de 300 s; eventos payment.paid / payment.failed.
 *
 * Em ambos os casos o corpo é apenas um aviso: o estado real é sempre
 * obtido por GET /v1/payments/{id} com a chave secreta antes de se
 * confirmar ou rejeitar alguma coisa. Respostas 2xx são idempotentes;
 * erros temporários devolvem 5xx para a ePay tentar novamente.
 */
export async function POST(request: NextRequest) {
  const config = readEpayConfig();
  if (!config) {
    return NextResponse.json({ error: "epay_not_configured" }, { status: 503 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  if (!raw || Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const outcome = await processEpayWebhook(
    raw,
    {
      storeSignature: request.headers.get("x-epay-signature"),
      callbackSignature: request.headers.get("x-educavelpay-signature"),
      event: request.headers.get("x-epay-event"),
      delivery: request.headers.get("x-epay-delivery"),
    },
    { config }
  );

  return NextResponse.json(outcome.body, { status: outcome.status });
}
