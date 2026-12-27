import type { SupabaseClient } from "@supabase/supabase-js";
import type { EpayPayment } from "./epay-core";

/**
 * Persiste/actualiza tracking remoto só no pedido que já pertence a ePay.
 * É idempotente para o mesmo id remoto e recusa substituí-lo por outro.
 */
export async function saveEpayRemotePayment(
  admin: SupabaseClient,
  localPaymentId: string,
  remote: EpayPayment
): Promise<{ ok: boolean; error?: string }> {
  const { data: current, error: readError } = await admin
    .from("subscription_payments")
    .select("provider_payment_id")
    .eq("id", localPaymentId)
    .eq("provider", "epay")
    .maybeSingle<{ provider_payment_id: string | null }>();

  if (readError) return { ok: false, error: readError.message };
  if (!current) return { ok: false, error: "local_epay_payment_not_found" };
  if (current.provider_payment_id && current.provider_payment_id !== remote.id) {
    return { ok: false, error: "provider_payment_id_conflict" };
  }

  const tracking: Record<string, unknown> = {
    provider_payment_id: remote.id,
    provider_checkout_url: remote.payment_url,
    provider_status: String(remote.status ?? "").slice(0, 32),
  };
  if (typeof remote.livemode === "boolean") tracking.provider_livemode = remote.livemode;

  let query = admin
    .from("subscription_payments")
    .update(tracking)
    .eq("id", localPaymentId)
    .eq("provider", "epay");
  query = current.provider_payment_id
    ? query.eq("provider_payment_id", remote.id)
    : query.is("provider_payment_id", null);

  const { data, error } = await query.select("id");
  if (error) return { ok: false, error: error.message };
  if (Array.isArray(data) && data.length === 1) return { ok: true };

  // Webhook/regresso pode ter gravado o mesmo id em paralelo.
  const { data: reread, error: rereadError } = await admin
    .from("subscription_payments")
    .select("provider_payment_id")
    .eq("id", localPaymentId)
    .eq("provider", "epay")
    .maybeSingle<{ provider_payment_id: string | null }>();
  if (rereadError) return { ok: false, error: rereadError.message };
  if (reread?.provider_payment_id === remote.id) return { ok: true };
  return { ok: false, error: "provider_payment_id_conflict" };
}
