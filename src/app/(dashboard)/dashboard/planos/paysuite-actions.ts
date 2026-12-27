"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/server";
import { getBusinessContext } from "@/lib/supabase/business";
import {
  getPaysuitePayment,
  paysuiteConfigured,
  settlePaysuitePayment,
} from "@/lib/paysuite";

/**
 * Legado PaySuite: ao voltar de um checkout PaySuite já iniciado antes da
 * migração para a ePay, confirma o estado real sem esperar pelo webhook.
 * Nunca altera o fornecedor do pagamento (filtra provider = 'paysuite').
 */
export async function checkPaysuiteReturn(paymentId: string) {
  if (!paysuiteConfigured()) return null;
  const { businessId } = await getBusinessContext();
  const admin = createAdminClient() as unknown as SupabaseClient;
  const { data: local } = await admin
    .from("subscription_payments")
    .select("id, status, provider_payment_id")
    .eq("id", paymentId)
    .eq("business_id", businessId)
    .eq("provider", "paysuite")
    .maybeSingle<{ id: string; status: string; provider_payment_id: string | null }>();
  if (!local?.provider_payment_id) return null;
  if (local.status !== "pending") return local.status;
  try {
    const remote = await getPaysuitePayment(local.provider_payment_id);
    const settled = await settlePaysuitePayment(remote);
    return settled.result === "confirmed" ? "confirmed" : "pending";
  } catch {
    return "pending";
  }
}
