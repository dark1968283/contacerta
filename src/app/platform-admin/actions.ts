"use server"; import { revalidatePath } from "next/cache"; import { redirect } from "next/navigation"; import { requirePlatformAdmin } from "@/lib/supabase/platform";
export async function createManualPayment(formData: FormData) {
  const supabase = await requirePlatformAdmin();
  const businessId = String(formData.get("business_id") ?? "").trim();
  const planId = String(formData.get("plan_id") ?? "").trim();
  const billingCycle = String(formData.get("billing_cycle") ?? "");
  const paymentMethod = String(formData.get("payment_method") ?? "");
  const transactionId = String(formData.get("transaction_id") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (
    !businessId ||
    !planId ||
    !["monthly", "yearly"].includes(billingCycle) ||
    transactionId.length > 120 ||
    notes.length > 500 ||
    (!transactionId && !notes)
  ) {
    redirect("/platform-admin?erro=pagamento_manual_invalido");
  }

  const { error } = await supabase.rpc("create_manual_subscription_payment", {
    p_business_id: businessId,
    p_plan_id: planId,
    p_billing_cycle: billingCycle,
    p_payment_method: paymentMethod,
    p_transaction_id: transactionId || undefined,
    p_notes: notes || undefined,
  });

  if (error) {
    const detail = String(error.message || "");
    const code = detail.includes("payment_already_pending")
      ? "pagamento_manual_pendente"
      : detail.includes("plan_not_available_for_purchase")
        ? "pagamento_manual_plano"
        : "pagamento_manual_erro";
    redirect(`/platform-admin?erro=${code}`);
  }

  revalidatePath("/platform-admin");
  redirect("/platform-admin?resultado=pagamento_manual_criado");
}

export async function decidePayment(formData: FormData) {
  const supabase = await requirePlatformAdmin();
  const { error } = await supabase.rpc("confirm_subscription_payment", {
    p_payment_id: String(formData.get("payment_id")),
    p_confirm: String(formData.get("decision")) === "confirm",
    p_notes: String(formData.get("notes") || "") || undefined,
  });

  if (error) {
    const detail = String(error.message || "");
    let code = "pagamento_erro";

    if (detail.includes("payment_superseded")) {
      code = "pagamento_ultrapassado";
    } else if (detail.includes("Pagamento não está pendente")) {
      code = "pagamento_resolvido";
    } else if (detail.includes("subscription_payment_mismatch")) {
      code = "pagamento_invalido";
    }

    redirect(`/platform-admin?erro=${code}`);
  }

  revalidatePath("/platform-admin");
  redirect("/platform-admin?resultado=pagamento_atualizado");
}
export async function savePlan(formData:FormData){const supabase=await requirePlatformAdmin();const id=String(formData.get("id")||"");const values={name:String(formData.get("name")),slug:String(formData.get("slug")),description:String(formData.get("description")||"")||null,monthly_price:Number(formData.get("monthly_price")),yearly_price:Number(formData.get("yearly_price")),display_order:Number(formData.get("display_order")),active:formData.get("active")==="on",features:String(formData.get("features")||"").split(",").map(v=>v.trim()).filter(Boolean),limits:JSON.parse(String(formData.get("limits")||"{}"))};const result=id?await supabase.from("plans").update(values).eq("id",id):await supabase.from("plans").insert(values);if(result.error) throw new Error("NÃ£o foi possÃ­vel guardar o plano.");revalidatePath("/platform-admin");}
